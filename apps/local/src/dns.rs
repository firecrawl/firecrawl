//! System DNS for guarded connections, isolated from Tokio's blocking pool.

use std::io;
use std::net::{SocketAddr, ToSocketAddrs};
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::sync::{mpsc, Arc, LazyLock, Mutex};
use std::time::Duration;

use tokio::sync::{oneshot, Semaphore};
use tokio::time::{self, Instant};

// Leave headroom above typical scrape concurrency for Chrome subresources.
const MAX_ACTIVE_LOOKUPS: usize = 32;
// Bound the burst of callers that may wait for the resolver.
const MAX_LOOKUP_CALLERS: usize = 4 * MAX_ACTIVE_LOOKUPS;
// Include both queueing and resolution in the existing HTTP connect budget.
const LOOKUP_TIMEOUT: Duration = Duration::from_secs(10);

static DNS: LazyLock<SystemDns> =
  LazyLock::new(|| SystemDns::new(MAX_ACTIVE_LOOKUPS, MAX_LOOKUP_CALLERS, LOOKUP_TIMEOUT));

type Job = Box<dyn FnOnce() + Send>;

fn lookup_timed_out() -> io::Error {
  io::Error::new(io::ErrorKind::TimedOut, "system DNS lookup timed out")
}

pub(crate) async fn lookup(host: &str, port: u16) -> io::Result<Vec<SocketAddr>> {
  let host = host.to_owned();
  DNS
    .run(move || {
      (host.as_str(), port)
        .to_socket_addrs()
        .map(Iterator::collect)
    })
    .await
}

struct SystemDns {
  active: Arc<Semaphore>,
  admitted: Semaphore,
  timeout: Duration,
  idle: Arc<Mutex<Vec<mpsc::SyncSender<Job>>>>,
}

impl SystemDns {
  fn new(active: usize, admitted: usize, timeout: Duration) -> Self {
    Self {
      active: Arc::new(Semaphore::new(active)),
      admitted: Semaphore::new(admitted),
      timeout,
      idle: Arc::default(),
    }
  }

  // Only a caller holding an active permit can take or create a worker.
  fn worker(&self) -> io::Result<mpsc::SyncSender<Job>> {
    if let Some(worker) = self.idle.lock().unwrap().pop() {
      return Ok(worker);
    }
    let (send, receive) = mpsc::sync_channel::<Job>(1);
    // Dropping the join handle keeps resolver threads outside runtime shutdown.
    std::thread::Builder::new()
      .name("firecrawl-dns".into())
      .spawn(move || {
        while let Ok(job) = receive.recv() {
          job();
        }
      })?;
    Ok(send)
  }

  async fn run(
    &self,
    resolve: impl FnOnce() -> io::Result<Vec<SocketAddr>> + Send + 'static,
  ) -> io::Result<Vec<SocketAddr>> {
    let _admission = self
      .admitted
      .try_acquire()
      .map_err(|_| io::Error::new(io::ErrorKind::WouldBlock, "system DNS queue is full"))?;
    let deadline = Instant::now() + self.timeout;
    time::timeout_at(deadline, async {
      let permit = self
        .active
        .clone()
        .acquire_owned()
        .await
        .map_err(io::Error::other)?;
      // The slot and timer can become ready together. Do not start an
      // uncancellable lookup after its caller's deadline.
      if Instant::now() >= deadline {
        return Err(lookup_timed_out());
      }
      let (send, recv) = oneshot::channel();
      let worker = self.worker()?;
      let available = worker.clone();
      let idle = Arc::downgrade(&self.idle);
      worker
        .try_send(Box::new(move || {
          let _permit = permit;
          // A caller can expire or disappear while the worker is being scheduled.
          let result = if send.is_closed() || Instant::now() >= deadline {
            Err(lookup_timed_out())
          } else {
            catch_unwind(AssertUnwindSafe(resolve))
              .unwrap_or_else(|_| Err(io::Error::other("system DNS worker panicked")))
          };
          // Publish the worker before releasing capacity or waking the caller.
          if let Some(idle) = idle.upgrade() {
            idle.lock().unwrap().push(available);
          }
          let _ = send.send(result);
        }))
        .map_err(|_| io::Error::other("could not dispatch system DNS lookup"))?;
      recv.await.map_err(io::Error::other)?
    })
    .await
    .map_err(|_| lookup_timed_out())?
  }
}

#[cfg(test)]
mod tests {
  use super::*;
  use std::sync::mpsc;

  use crate::cloud::{Cloud, CloudMode};
  use crate::guard::NetworkPolicy;
  use crate::scrape::{BrowserMode, Engine, EngineConfig};
  use crate::serve::{serve_on, ServeConfig};
  use tokio::net::TcpListener;

  #[tokio::test]
  async fn sequential_jobs_reuse_a_worker_even_after_a_lookup_panics() {
    let dns = SystemDns::new(MAX_ACTIVE_LOOKUPS, MAX_LOOKUP_CALLERS, LOOKUP_TIMEOUT);
    let thread_id = async || {
      let (send, receive) = oneshot::channel();
      dns
        .run(move || {
          send.send(std::thread::current().id()).unwrap();
          Ok(Vec::new())
        })
        .await
        .unwrap();
      receive.await.unwrap()
    };
    let first = thread_id().await;
    for _ in 0..2 * MAX_ACTIVE_LOOKUPS {
      assert_eq!(thread_id().await, first);
    }
    assert_eq!(
      dns
        .run(|| panic!("simulated DNS worker panic"))
        .await
        .unwrap_err()
        .kind(),
      io::ErrorKind::Other
    );
    assert_eq!(thread_id().await, first);
  }

  #[tokio::test]
  async fn worker_skips_jobs_cancelled_or_expired_after_dispatch() {
    for cancelled in [true, false] {
      let dns = SystemDns::new(1, 1, Duration::from_secs(1));
      let (send, receive) = mpsc::sync_channel(1);
      dns.idle.lock().unwrap().push(send);
      let (started, was_started) = oneshot::channel();
      let mut lookup = Box::pin(dns.run(move || {
        let _ = started.send(());
        Ok(Vec::new())
      }));
      assert!(futures::poll!(&mut lookup).is_pending());
      let job = receive.try_recv().unwrap();
      assert_eq!(dns.active.available_permits(), 0);

      if cancelled {
        drop(lookup);
        job();
      } else {
        // Keep the caller alive while advancing past its deadline.
        time::sleep(dns.timeout).await;
        job();
        assert_eq!(lookup.await.unwrap_err().kind(), io::ErrorKind::TimedOut);
      }
      assert!(was_started.await.is_err());
      assert_eq!(dns.active.available_permits(), 1);
      assert_eq!(dns.admitted.available_permits(), 1);
    }
  }

  #[tokio::test]
  async fn timed_out_lookup_keeps_its_slot_until_system_call_returns() {
    let dns = SystemDns::new(1, 1, Duration::from_millis(50));
    let (release, blocked) = mpsc::channel::<()>();
    {
      let running = dns.run(move || {
        let _ = blocked.recv();
        Ok(Vec::new())
      });
      tokio::pin!(running);
      assert!(futures::poll!(&mut running).is_pending());
      assert_eq!(
        dns
          .run(|| panic!("a saturated lookup must not start"))
          .await
          .unwrap_err()
          .kind(),
        io::ErrorKind::WouldBlock
      );
      assert_eq!(running.await.unwrap_err().kind(), io::ErrorKind::TimedOut);
    }
    assert_eq!(dns.active.available_permits(), 0);
    for _ in 0..2 * MAX_LOOKUP_CALLERS {
      let mut queued = Box::pin(dns.run(|| panic!("cancelled lookup must not start")));
      assert!(futures::poll!(&mut queued).is_pending());
      drop(queued);
    }
    assert_eq!(dns.admitted.available_permits(), 1);
    assert_eq!(
      dns
        .run(|| panic!("a saturated lookup must not start"))
        .await
        .unwrap_err()
        .kind(),
      io::ErrorKind::TimedOut
    );

    release.send(()).unwrap();
    let slot = tokio::time::timeout(Duration::from_secs(5), dns.active.acquire())
      .await
      .unwrap()
      .unwrap();
    drop(slot);
    let dns = SystemDns {
      timeout: Duration::from_secs(5),
      ..dns
    };
    let error = dns
      .run(|| Err(io::Error::from(io::ErrorKind::NotFound)))
      .await
      .unwrap_err();
    assert_eq!(error.kind(), io::ErrorKind::NotFound);
    let answers = vec![
      "192.0.2.1:80".parse().unwrap(),
      "[2001:db8::1]:80".parse().unwrap(),
    ];
    assert_eq!(
      dns
        .run({
          let answers = answers.clone();
          move || Ok(answers)
        })
        .await
        .unwrap(),
      answers
    );
  }

  #[tokio::test]
  async fn expired_deadline_prevents_system_call_even_with_free_capacity() {
    let dns = SystemDns::new(1, 1, Duration::ZERO);
    let (_release, blocked) = mpsc::channel::<()>();
    let error = dns
      .run(move || {
        let _ = blocked.recv();
        Ok(Vec::new())
      })
      .await
      .unwrap_err();
    assert_eq!(error.kind(), io::ErrorKind::TimedOut);
    assert_eq!(dns.active.available_permits(), 1);
    assert_eq!(dns.admitted.available_permits(), 1);
  }

  #[test]
  fn stalled_lookups_leave_health_scraping_and_shutdown_available() {
    for concurrent in [1, 6, 12, MAX_ACTIVE_LOOKUPS] {
      let dns = SystemDns::new(
        MAX_ACTIVE_LOOKUPS,
        MAX_LOOKUP_CALLERS,
        Duration::from_secs(5),
      );
      let rt = tokio::runtime::Builder::new_current_thread()
        .max_blocking_threads(1)
        .enable_all()
        .build()
        .unwrap();
      let releases = rt.block_on(async {
        let mut releases = Vec::new();
        let mut lookups = Vec::new();
        for _ in 0..concurrent {
          let (release, blocked) = mpsc::channel::<()>();
          let (started, worker) = oneshot::channel();
          releases.push(release);
          let mut lookup = Box::pin(dns.run(move || {
            let _ = started.send(());
            let _ = blocked.recv();
            Ok(Vec::new())
          }));
          assert!(futures::poll!(&mut lookup).is_pending());
          tokio::time::timeout(Duration::from_secs(5), worker)
            .await
            .unwrap()
            .unwrap();
          lookups.push(lookup);
        }
        if concurrent == MAX_ACTIVE_LOOKUPS {
          let mut queued = Vec::new();
          for _ in concurrent..MAX_LOOKUP_CALLERS {
            let mut lookup = Box::pin(dns.run(|| panic!("saturated lookup must not start")));
            assert!(futures::poll!(&mut lookup).is_pending());
            queued.push(lookup);
          }
          assert_eq!(
            dns
              .run(|| panic!("overloaded lookup must be refused"))
              .await
              .unwrap_err()
              .kind(),
            io::ErrorKind::WouldBlock
          );
          tokio::time::timeout(Duration::from_secs(5), check_http_routes())
            .await
            .unwrap();
          drop(queued);
        } else {
          tokio::time::timeout(Duration::from_secs(5), tokio::task::spawn_blocking(|| ()))
            .await
            .unwrap()
            .unwrap();
        }
        drop(lookups);
        assert_eq!(
          dns.active.available_permits(),
          MAX_ACTIVE_LOOKUPS - concurrent
        );
        releases
      });
      drop(rt);
      assert_eq!(
        dns.active.available_permits(),
        MAX_ACTIVE_LOOKUPS - concurrent
      );
      drop(releases);
    }
  }

  async fn check_http_routes() {
    let origin = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}/", origin.local_addr().unwrap());
    let app = axum::Router::new().route(
      "/",
      axum::routing::get(|| async {
        axum::response::Html("<html><body><h1>DNS isolation fixture</h1></body></html>")
      }),
    );
    tokio::spawn(async move { axum::serve(origin, app).await.unwrap() });

    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let (stop, stopping) = oneshot::channel();
    let cfg = ServeConfig {
      addr,
      token: None,
      allowed_hosts: Vec::new(),
      cloud: Cloud::new(url.clone(), None, CloudMode::Off),
      use_client_key: false,
    };
    let engine = Arc::new(
      Engine::new(EngineConfig {
        policy: NetworkPolicy::AllowPrivate,
        user_agent: None,
        browser: BrowserMode::Never,
      })
      .unwrap(),
    );
    let server = tokio::spawn(serve_on(listener, engine, cfg, async {
      let _ = stopping.await;
    }));
    let http = reqwest::Client::builder().no_proxy().build().unwrap();
    let (health, scrape) = tokio::join!(
      http.get(format!("http://{addr}/health")).send(),
      http
        .post(format!("http://{addr}/v2/scrape"))
        .json(&serde_json::json!({"url": url, "formats": ["markdown"]}))
        .send(),
    );
    let health: serde_json::Value = health
      .unwrap()
      .error_for_status()
      .unwrap()
      .json()
      .await
      .unwrap();
    assert_eq!(health["status"], "ok");
    let scrape: serde_json::Value = scrape
      .unwrap()
      .error_for_status()
      .unwrap()
      .json()
      .await
      .unwrap();
    assert_eq!(scrape["success"], true);
    assert!(scrape["data"]["markdown"]
      .as_str()
      .unwrap()
      .contains("DNS isolation fixture"));
    drop(http);
    stop.send(()).unwrap();
    server.await.unwrap().unwrap();
  }

  #[tokio::test]
  async fn system_resolver_returns_localhost_with_requested_port() {
    let answers = lookup("localhost", 12345).await.unwrap();
    assert!(!answers.is_empty());
    assert!(answers
      .iter()
      .all(|addr| addr.ip().is_loopback() && addr.port() == 12345));
  }
}
