//! A loopback SOCKS5 proxy that the local Chrome is forced through.
//!
//! The plain fetcher resolves and checks every address itself. A browser does
//! its own networking, so checking only the URL we navigate to would miss
//! redirects, subresources, scripts' own requests and WebSockets. Routing
//! Chrome through this proxy puts every connection it makes through the same
//! network policy, applied to the address that is actually dialled.

use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr};
use std::time::Duration;

use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::task::JoinSet;
use url::Url;

use crate::guard::{self, NetworkPolicy};

const REPLY_OK: u8 = 0;
const REPLY_FAILURE: u8 = 1;
const REPLY_NOT_ALLOWED: u8 = 2;
const REPLY_HOST_UNREACHABLE: u8 = 4;
const REPLY_COMMAND_NOT_SUPPORTED: u8 = 7;
const REPLY_ADDRESS_NOT_SUPPORTED: u8 = 8;

pub struct GuardProxy {
  addr: SocketAddr,
  task: tokio::task::JoinHandle<()>,
}

impl GuardProxy {
  /// Listen on a free loopback port and start serving.
  pub async fn start(policy: NetworkPolicy) -> std::io::Result<Self> {
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await?;
    let addr = listener.local_addr()?;
    let task = tokio::spawn(async move {
      loop {
        // A failed accept (too many open files, say) is not a reason to
        // stop: Chrome would lose its only way out for the rest of the run.
        let Ok((client, _)) = listener.accept().await else {
          tokio::time::sleep(Duration::from_millis(50)).await;
          continue;
        };
        tokio::spawn(async move {
          let _ = serve(client, policy).await;
        });
      }
    });
    Ok(Self { addr, task })
  }

  pub fn addr(&self) -> SocketAddr {
    self.addr
  }

  /// The Chrome switches that send every connection through this proxy:
  /// loopback included, no QUIC or other UDP path around it, and no DNS
  /// lookups of its own.
  pub fn chrome_args(&self) -> Vec<String> {
    vec![
      format!("proxy-server=socks5://{}", self.addr),
      "proxy-bypass-list=<-loopback>".to_string(),
      "disable-quic".to_string(),
      "force-webrtc-ip-handling-policy=disable_non_proxied_udp".to_string(),
      format!(
        "host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE {}",
        self.addr.ip()
      ),
    ]
  }
}

impl Drop for GuardProxy {
  fn drop(&mut self) {
    self.task.abort();
  }
}

async fn reply(client: &mut TcpStream, code: u8) -> std::io::Result<()> {
  client.write_all(&[5, code, 0, 1, 0, 0, 0, 0, 0, 0]).await
}

/// Why a target is refused: the SOCKS reply code and, when the network
/// policy is the cause, the guard's own explanation.
struct Refused {
  code: u8,
  reason: Option<String>,
}

impl Refused {
  fn policy(reason: String) -> Self {
    Self {
      code: REPLY_NOT_ALLOWED,
      reason: Some(reason),
    }
  }
}

/// The addresses a SOCKS request may connect to, or why it is refused.
async fn allowed_targets(
  host: Target,
  port: u16,
  policy: NetworkPolicy,
) -> Result<Vec<SocketAddr>, Refused> {
  match host {
    Target::Ip(ip) => {
      guard::check_ip(ip, policy).map_err(|e| Refused::policy(e.0))?;
      Ok(vec![SocketAddr::new(ip, port)])
    }
    Target::Name(name) => {
      // Names the guard treats as local ("localhost", "*.internal") are
      // refused before any lookup, the same as for a URL.
      let as_url = Url::parse(&format!("http://{name}:{port}/")).map_err(|_| {
        Refused::policy(format!("'{name}' is not a host Firecrawl Local may reach"))
      })?;
      guard::check_url(&as_url, policy).map_err(|e| Refused::policy(e.0))?;
      let resolved: Vec<SocketAddr> = tokio::net::lookup_host((name.as_str(), port))
        .await
        .map_err(|_| Refused {
          code: REPLY_HOST_UNREACHABLE,
          reason: None,
        })?
        .collect();
      // The reason names the kind of address, never the address itself:
      // what an internal name resolves to is not the caller's to learn.
      let mut never_reachable = false;
      let mut allowed = Vec::new();
      let any = !resolved.is_empty();
      for addr in resolved {
        match guard::check_ip(addr.ip(), policy) {
          Ok(()) => allowed.push(addr),
          Err(_) => never_reachable |= guard::ip_always_blocked(addr.ip()),
        }
      }
      if allowed.is_empty() {
        return Err(Refused::policy(name_refusal(&name, any, never_reachable)));
      }
      Ok(allowed)
    }
  }
}

/// The reason a hostname is refused. It names the kind of address the name
/// resolved to and never the address.
fn name_refusal(name: &str, resolved_any: bool, never_reachable: bool) -> String {
  if !resolved_any {
    format!("'{name}' does not resolve to any address")
  } else if never_reachable {
    format!("'{name}' resolves to a link-local or metadata address, which is never reachable")
  } else {
    format!("'{name}' resolves to a private address; private targets are off")
  }
}

enum Target {
  Ip(IpAddr),
  Name(String),
}

/// The host Chrome would ask the proxy for when it opens a URL.
fn url_target(url: &Url) -> Option<Target> {
  let host = url.host_str()?;
  let bare = host.trim_start_matches('[').trim_end_matches(']');
  Some(match bare.parse::<IpAddr>() {
    Ok(ip) => Target::Ip(ip),
    Err(_) => Target::Name(bare.to_string()),
  })
}

/// Why the proxy would refuse a URL's host, if the network policy is the
/// cause. Chrome reports a refusal only as a failed proxy connection, so the
/// browser asks here to tell "this target is off limits" from an ordinary
/// connection failure.
pub async fn refusal_reason(url: &Url, policy: NetworkPolicy) -> Option<String> {
  let target = url_target(url)?;
  allowed_targets(target, url.port_or_known_default().unwrap_or(80), policy)
    .await
    .err()
    .and_then(|refused| refused.reason)
}

/// The ports Chrome may ask for when it opens a URL. It can upgrade a plain
/// http address to https by itself.
fn chrome_ports(url: &Url) -> Vec<u16> {
  match url.port_or_known_default().unwrap_or(80) {
    80 if url.scheme() == "http" => vec![80, 443],
    port => vec![port],
  }
}

/// Whether Chrome could open any connection for a URL through the proxy: the
/// same lookup and network policy, then every address at once for up to
/// `limit`. The lookup is not part of the limit, since one lost DNS answer
/// alone can take 5 seconds. Only the connection counts. A server that accepts
/// it and then fails, in the TLS handshake for example, may still work in a
/// browser.
pub async fn can_connect(url: &Url, policy: NetworkPolicy, limit: Duration) -> bool {
  let Some(target) = url_target(url) else {
    return false;
  };
  let ports = chrome_ports(url);
  let allowed = allowed_targets(target, ports[0], policy).await;
  let mut dials = JoinSet::new();
  for mut address in allowed.unwrap_or_default() {
    for port in &ports {
      address.set_port(*port);
      dials.spawn(TcpStream::connect(address));
    }
  }
  let connected = async {
    while let Some(dial) = dials.join_next().await {
      if matches!(dial, Ok(Ok(_))) {
        return true;
      }
    }
    false
  };
  tokio::time::timeout(limit, connected)
    .await
    .unwrap_or(false)
}

async fn serve(mut client: TcpStream, policy: NetworkPolicy) -> std::io::Result<()> {
  // Greeting: version, then the auth methods the client offers. No auth is
  // needed on a loopback listener only this process's Chrome is told about.
  let mut head = [0u8; 2];
  client.read_exact(&mut head).await?;
  if head[0] != 5 {
    return Ok(());
  }
  let mut methods = vec![0u8; head[1] as usize];
  client.read_exact(&mut methods).await?;
  client.write_all(&[5, 0]).await?;

  // Request: version, command, reserved, address type.
  let mut request = [0u8; 4];
  client.read_exact(&mut request).await?;
  if request[0] != 5 || request[1] != 1 {
    return reply(&mut client, REPLY_COMMAND_NOT_SUPPORTED).await;
  }
  let host = match request[3] {
    1 => {
      let mut raw = [0u8; 4];
      client.read_exact(&mut raw).await?;
      Target::Ip(IpAddr::V4(Ipv4Addr::from(raw)))
    }
    4 => {
      let mut raw = [0u8; 16];
      client.read_exact(&mut raw).await?;
      Target::Ip(IpAddr::V6(Ipv6Addr::from(raw)))
    }
    3 => {
      let mut len = [0u8; 1];
      client.read_exact(&mut len).await?;
      let mut raw = vec![0u8; len[0] as usize];
      client.read_exact(&mut raw).await?;
      let name = String::from_utf8_lossy(&raw).to_string();
      // Chrome sends IP literals as names when a page uses one.
      match name
        .trim_start_matches('[')
        .trim_end_matches(']')
        .parse::<IpAddr>()
      {
        Ok(ip) => Target::Ip(ip),
        Err(_) => Target::Name(name),
      }
    }
    _ => return reply(&mut client, REPLY_ADDRESS_NOT_SUPPORTED).await,
  };
  let mut port = [0u8; 2];
  client.read_exact(&mut port).await?;
  let port = u16::from_be_bytes(port);

  let targets = match allowed_targets(host, port, policy).await {
    Ok(t) => t,
    Err(refused) => return reply(&mut client, refused.code).await,
  };
  let mut upstream = None;
  for target in targets {
    if let Ok(Ok(stream)) =
      tokio::time::timeout(Duration::from_secs(15), TcpStream::connect(target)).await
    {
      upstream = Some(stream);
      break;
    }
  }
  let Some(mut upstream) = upstream else {
    return reply(&mut client, REPLY_FAILURE).await;
  };
  reply(&mut client, REPLY_OK).await?;
  let _ = tokio::io::copy_bidirectional(&mut client, &mut upstream).await;
  Ok(())
}

#[cfg(test)]
mod tests {
  use super::*;

  /// Speak just enough SOCKS5 to ask the proxy for one connection, and
  /// return its reply code and the stream.
  async fn ask(proxy: SocketAddr, address: &[u8], port: u16) -> (u8, TcpStream) {
    let mut stream = TcpStream::connect(proxy).await.unwrap();
    stream.write_all(&[5, 1, 0]).await.unwrap();
    let mut chosen = [0u8; 2];
    stream.read_exact(&mut chosen).await.unwrap();
    assert_eq!(chosen, [5, 0]);
    let mut request = vec![5, 1, 0];
    request.extend_from_slice(address);
    request.extend_from_slice(&port.to_be_bytes());
    stream.write_all(&request).await.unwrap();
    let mut answer = [0u8; 10];
    stream.read_exact(&mut answer).await.unwrap();
    (answer[1], stream)
  }

  fn name(host: &str) -> Vec<u8> {
    let mut v = vec![3, host.len() as u8];
    v.extend_from_slice(host.as_bytes());
    v
  }

  async fn echo_server() -> u16 {
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
    let port = listener.local_addr().unwrap().port();
    tokio::spawn(async move {
      while let Ok((mut s, _)) = listener.accept().await {
        tokio::spawn(async move {
          let mut buf = [0u8; 5];
          if s.read_exact(&mut buf).await.is_ok() {
            let _ = s.write_all(&buf).await;
          }
        });
      }
    });
    port
  }

  #[tokio::test]
  async fn public_only_refuses_loopback_private_and_local_names() {
    let port = echo_server().await;
    let proxy = GuardProxy::start(NetworkPolicy::PublicOnly).await.unwrap();
    for address in [
      vec![1, 127, 0, 0, 1],
      vec![1, 10, 0, 0, 5],
      vec![1, 192, 168, 1, 1],
      vec![1, 169, 254, 169, 254],
      name("localhost"),
      name("127.0.0.1"),
      name("[::1]"),
      name("metadata.google.internal"),
    ] {
      let (code, _) = ask(proxy.addr(), &address, port).await;
      assert_eq!(code, REPLY_NOT_ALLOWED, "{address:?} should be refused");
    }
  }

  #[tokio::test]
  async fn allow_private_reaches_loopback_but_never_metadata() {
    let port = echo_server().await;
    let proxy = GuardProxy::start(NetworkPolicy::AllowPrivate)
      .await
      .unwrap();

    let (code, mut stream) = ask(proxy.addr(), &[1, 127, 0, 0, 1], port).await;
    assert_eq!(code, REPLY_OK);
    stream.write_all(b"hello").await.unwrap();
    let mut back = [0u8; 5];
    stream.read_exact(&mut back).await.unwrap();
    assert_eq!(&back, b"hello");

    let (code, _) = ask(proxy.addr(), &[1, 169, 254, 169, 254], 80).await;
    assert_eq!(code, REPLY_NOT_ALLOWED);
  }

  #[tokio::test]
  async fn a_host_is_in_reach_when_it_accepts_a_connection() {
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let url = Url::parse(&format!("https://127.0.0.1:{port}/")).unwrap();
    let policy = NetworkPolicy::AllowPrivate;
    // It never says a word, so a TLS handshake would stall.
    assert!(can_connect(&url, policy, Duration::from_secs(5)).await);

    drop(listener);
    assert!(!can_connect(&url, policy, Duration::from_secs(5)).await);
    let silent = Url::parse("http://10.255.255.1:81/").unwrap();
    assert!(!can_connect(&silent, policy, Duration::from_millis(200)).await);
  }

  #[tokio::test]
  async fn the_reach_check_never_dials_a_refused_target() {
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
    let port = listener.local_addr().unwrap().port();
    for host in ["127.0.0.1", "localhost"] {
      let url = Url::parse(&format!("http://{host}:{port}/")).unwrap();
      assert!(!can_connect(&url, NetworkPolicy::PublicOnly, Duration::from_secs(5)).await);
    }
    let dialled = tokio::time::timeout(Duration::from_millis(200), listener.accept()).await;
    assert!(dialled.is_err(), "a refused target was dialled");
  }

  #[test]
  fn a_plain_http_address_may_be_opened_over_https() {
    let ports = |url: &str| chrome_ports(&Url::parse(url).unwrap());
    assert_eq!(ports("http://example.com/"), [80, 443]);
    assert_eq!(ports("https://example.com/"), [443]);
    assert_eq!(ports("https://example.com:80/"), [80]);
    assert_eq!(ports("http://example.com:8080/"), [8080]);
  }

  #[tokio::test]
  async fn refusals_are_explained() {
    let local = Url::parse("http://127.0.0.1:8080/").unwrap();
    assert!(refusal_reason(&local, NetworkPolicy::PublicOnly)
      .await
      .is_some_and(|m| m.contains("private")));
    assert!(refusal_reason(&local, NetworkPolicy::AllowPrivate)
      .await
      .is_none());
    // With private targets on, the reason is the metadata rule, not
    // "private targets are off".
    let metadata = Url::parse("http://169.254.169.254/latest/").unwrap();
    let why = refusal_reason(&metadata, NetworkPolicy::AllowPrivate)
      .await
      .unwrap();
    assert!(
      why.contains("never reachable") && !why.contains("are off"),
      "{why}"
    );
  }

  #[test]
  fn a_named_refusal_does_not_reveal_the_address() {
    let private = name_refusal("intranet.example", true, false);
    assert!(
      private.contains("private") && private.contains("intranet.example"),
      "{private}"
    );
    let metadata = name_refusal("meta.example", true, true);
    assert!(metadata.contains("never reachable"), "{metadata}");
    for message in [
      private,
      metadata,
      name_refusal("gone.example", false, false),
    ] {
      assert!(!message.chars().any(|c| c.is_ascii_digit()), "{message}");
    }
  }

  #[tokio::test]
  async fn only_connect_is_supported() {
    let proxy = GuardProxy::start(NetworkPolicy::AllowPrivate)
      .await
      .unwrap();
    let mut stream = TcpStream::connect(proxy.addr()).await.unwrap();
    stream.write_all(&[5, 1, 0]).await.unwrap();
    let mut chosen = [0u8; 2];
    stream.read_exact(&mut chosen).await.unwrap();
    // Command 3 is UDP associate.
    stream
      .write_all(&[5, 3, 0, 1, 127, 0, 0, 1, 0, 53])
      .await
      .unwrap();
    let mut answer = [0u8; 10];
    stream.read_exact(&mut answer).await.unwrap();
    assert_eq!(answer[1], REPLY_COMMAND_NOT_SUPPORTED);
  }
}
