//! Plain HTTP fetch: one shared connection pool, guarded DNS, guarded
//! redirects, a body size cap and charset-aware decoding.

use std::{collections::HashMap, net::SocketAddr, sync::Arc, time::Duration};

use bytes::BytesMut;
use futures::StreamExt;
use reqwest::{
  dns::{Addrs, Name, Resolve, Resolving},
  header::{HeaderMap, HeaderName, HeaderValue, ACCEPT, ACCEPT_LANGUAGE, CONTENT_TYPE},
  redirect, Client,
};
use url::Url;

use crate::guard::{self, Blocked, NetworkPolicy};

/// Looks like a browser to naive checks, and names itself so a site owner can
/// find and block it.
pub const USER_AGENT: &str = concat!(
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 ",
  "(KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36 ",
  "FirecrawlLocal/",
  env!("CARGO_PKG_VERSION"),
  " (+https://firecrawl.dev/local)"
);

pub const MAX_BODY_BYTES: usize = 32 * 1024 * 1024;
const MAX_REDIRECTS: usize = 10;

/// Default `Accept`. `text/markdown` lets a host that serves it hand markdown
/// over, but a few hosts answer 404 to any request that mentions the type.
const DEFAULT_ACCEPT: &str =
  "text/html,application/xhtml+xml,application/xml;q=0.9,text/markdown;q=0.9,*/*;q=0.8";

/// [`DEFAULT_ACCEPT`] with `text/markdown` removed. Sent once, when the
/// default negotiation came back as a client error.
const HTML_ACCEPT: &str = "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8";

#[derive(Debug)]
pub enum FetchError {
  Blocked(String),
  Timeout,
  TooLarge,
  Network(String),
}

impl std::fmt::Display for FetchError {
  fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
    match self {
      FetchError::Blocked(m) => write!(f, "blocked: {m}"),
      FetchError::Timeout => write!(f, "the request timed out"),
      FetchError::TooLarge => write!(f, "the response is larger than {MAX_BODY_BYTES} bytes"),
      FetchError::Network(m) => write!(f, "network error: {m}"),
    }
  }
}

impl std::error::Error for FetchError {}

pub struct FetchResult {
  pub status: u16,
  pub final_url: Url,
  pub content_type: Option<String>,
  pub body: bytes::Bytes,
  pub headers: HeaderMap,
}

impl FetchResult {
  /// Media type without parameters, lowercased.
  pub fn mime(&self) -> Option<String> {
    self.content_type.as_deref().map(|ct| {
      ct.split(';')
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase()
    })
  }

  /// Decode the body to text: charset from the header, then a `<meta>` sniff,
  /// then UTF-8.
  pub fn text(&self) -> String {
    decode_body(&self.body, self.content_type.as_deref())
  }
}

fn charset_from_content_type(ct: &str) -> Option<&str> {
  ct.split(';').skip(1).find_map(|part| {
    let (k, v) = part.split_once('=')?;
    if k.trim().eq_ignore_ascii_case("charset") {
      Some(v.trim().trim_matches('"').trim_matches('\''))
    } else {
      None
    }
  })
}

fn sniff_meta_charset(body: &[u8]) -> Option<String> {
  let head = &body[..body.len().min(4096)];
  let lower = String::from_utf8_lossy(head).to_ascii_lowercase();
  let idx = lower.find("charset=")?;
  let rest = &lower[idx + 8..];
  let rest = rest.trim_start_matches(['"', '\'', ' ']);
  let end = rest
    .find(|c: char| !(c.is_ascii_alphanumeric() || c == '-' || c == '_'))
    .unwrap_or(rest.len());
  if end == 0 {
    None
  } else {
    Some(rest[..end].to_string())
  }
}

pub fn decode_body(body: &[u8], content_type: Option<&str>) -> String {
  let label = content_type
    .and_then(charset_from_content_type)
    .map(str::to_string)
    .or_else(|| sniff_meta_charset(body));
  if let Some(label) = label {
    if let Some(enc) = encoding_rs::Encoding::for_label(label.as_bytes()) {
      if enc != encoding_rs::UTF_8 {
        let (text, _, _) = enc.decode(body);
        return text.into_owned();
      }
    }
  }
  match std::str::from_utf8(body) {
    Ok(s) => s.to_owned(),
    Err(_) => String::from_utf8_lossy(body).into_owned(),
  }
}

/// DNS resolver that drops every address the policy forbids. A hostname that
/// only resolves to forbidden addresses fails to connect.
struct GuardedResolver {
  policy: NetworkPolicy,
}

impl Resolve for GuardedResolver {
  fn resolve(&self, name: Name) -> Resolving {
    let policy = self.policy;
    Box::pin(async move {
      let host = name.as_str().to_string();
      let resolved: Vec<SocketAddr> = tokio::net::lookup_host((host.as_str(), 0)).await?.collect();
      let allowed: Vec<SocketAddr> = resolved
        .into_iter()
        .filter(|a| guard::check_ip(a.ip(), policy).is_ok())
        .collect();
      if allowed.is_empty() {
        let err: Box<dyn std::error::Error + Send + Sync> = Box::new(Blocked(format!(
          "{host} does not resolve to an address Firecrawl Local may reach"
        )));
        return Err(err);
      }
      let addrs: Addrs = Box::new(allowed.into_iter());
      Ok(addrs)
    })
  }
}

#[derive(Clone)]
pub struct Fetcher {
  client: Client,
  policy: NetworkPolicy,
}

#[derive(Default, Clone)]
pub struct FetchOptions {
  pub headers: HashMap<String, String>,
  pub timeout: Option<Duration>,
}

impl Fetcher {
  pub fn new(policy: NetworkPolicy, user_agent: Option<&str>) -> Result<Self, String> {
    let mut default_headers = HeaderMap::new();
    default_headers.insert(ACCEPT, HeaderValue::from_static(DEFAULT_ACCEPT));
    default_headers.insert(ACCEPT_LANGUAGE, HeaderValue::from_static("en-US,en;q=0.9"));

    let redirect_policy = redirect::Policy::custom(move |attempt| {
      if attempt.previous().len() >= MAX_REDIRECTS {
        return attempt.error(Blocked(format!("more than {MAX_REDIRECTS} redirects")));
      }
      match guard::check_url(attempt.url(), policy) {
        Ok(()) => attempt.follow(),
        Err(e) => attempt.error(e),
      }
    });

    let client = Client::builder()
      .user_agent(user_agent.unwrap_or(USER_AGENT))
      .default_headers(default_headers)
      .redirect(redirect_policy)
      .dns_resolver(Arc::new(GuardedResolver { policy }))
      .connect_timeout(Duration::from_secs(10))
      .pool_idle_timeout(Duration::from_secs(60))
      .pool_max_idle_per_host(64)
      .tcp_nodelay(true)
      .build()
      .map_err(|e| format!("could not build HTTP client: {e}"))?;

    Ok(Self { client, policy })
  }

  pub fn policy(&self) -> NetworkPolicy {
    self.policy
  }

  /// Fetch a URL. A connection failure (a reset, a DNS hiccup, a dropped
  /// handshake) is tried once more; a refused certificate, a timeout or a
  /// guard refusal is not.
  ///
  /// The default `Accept` advertises `text/markdown`. Some hosts, react.dev
  /// among them, answer 404 to any request that mentions it, so a client
  /// error from that default is tried once more as HTML. The check looks at
  /// the response left after the connection retry. A caller who set `Accept`
  /// is left alone, and a transport error on the HTML retry keeps the client
  /// error already in hand.
  pub async fn fetch(&self, url: &Url, opts: &FetchOptions) -> Result<FetchResult, FetchError> {
    let attempted = match self.fetch_once(url, opts).await {
      Err(FetchError::Network(msg)) if is_transient(&msg) => {
        tokio::time::sleep(Duration::from_millis(250)).await;
        self.fetch_once(url, opts).await
      }
      other => other,
    };
    let result = match attempted {
      Ok(result) => result,
      Err(err) => return Err(err),
    };

    // Only a client error from the default Accept is retried. A 2xx, 3xx or
    // 5xx is final, and so is a 4xx when the caller chose `Accept`, even if
    // that choice still names `text/markdown`.
    if !(400..500).contains(&result.status) || caller_set_accept(opts) {
      return Ok(result);
    }

    let mut retry_opts = opts.clone();
    retry_opts
      .headers
      .insert("Accept".to_string(), HTML_ACCEPT.to_string());
    match self.fetch_once(url, &retry_opts).await {
      Ok(retried) => Ok(retried),
      // The page we already have is a better answer than a failed second try.
      Err(FetchError::Network(_) | FetchError::Timeout) => Ok(result),
      Err(err) => Err(err),
    }
  }

  async fn fetch_once(&self, url: &Url, opts: &FetchOptions) -> Result<FetchResult, FetchError> {
    guard::check_url(url, self.policy).map_err(|e| FetchError::Blocked(e.0))?;

    let timeout = opts.timeout.unwrap_or(Duration::from_secs(30));
    let mut req = self.client.get(url.clone()).timeout(timeout);
    for (k, v) in &opts.headers {
      if let (Ok(name), Ok(value)) = (
        HeaderName::from_bytes(k.as_bytes()),
        HeaderValue::from_str(v),
      ) {
        req = req.header(name, value);
      }
    }

    let resp = req.send().await.map_err(classify)?;
    let status = resp.status().as_u16();
    let final_url = resp.url().clone();
    let headers = resp.headers().clone();
    let content_type = headers
      .get(CONTENT_TYPE)
      .and_then(|v| v.to_str().ok())
      .map(str::to_string);

    if let Some(len) = resp.content_length() {
      if len as usize > MAX_BODY_BYTES {
        return Err(FetchError::TooLarge);
      }
    }

    let mut buf = BytesMut::with_capacity(resp.content_length().unwrap_or(64 * 1024) as usize);
    let mut stream = resp.bytes_stream();
    while let Some(chunk) = stream.next().await {
      let chunk = chunk.map_err(classify)?;
      if buf.len() + chunk.len() > MAX_BODY_BYTES {
        return Err(FetchError::TooLarge);
      }
      buf.extend_from_slice(&chunk);
    }

    Ok(FetchResult {
      status,
      final_url,
      content_type,
      body: buf.freeze(),
      headers,
    })
  }
}

/// True when `opts.headers` names `Accept`, in any letter case. Header names
/// other than `Accept` (including `Accept-Language`) do not count.
fn caller_set_accept(opts: &FetchOptions) -> bool {
  opts
    .headers
    .keys()
    .any(|name| name.eq_ignore_ascii_case("accept"))
}

/// A network failure worth one more try: anything but a certificate the
/// client refuses, which fails the same way every time.
fn is_transient(message: &str) -> bool {
  let lower = message.to_ascii_lowercase();
  !(lower.contains("certificate") || lower.contains("unsupported protocol"))
}

fn classify(e: reqwest::Error) -> FetchError {
  if e.is_timeout() {
    return FetchError::Timeout;
  }
  // The guard's refusals travel inside reqwest errors (redirect policy and
  // DNS resolver); surface them as Blocked instead of a generic failure.
  let mut source: Option<&(dyn std::error::Error + 'static)> = Some(&e);
  while let Some(err) = source {
    if let Some(blocked) = err.downcast_ref::<Blocked>() {
      return FetchError::Blocked(blocked.0.clone());
    }
    source = err.source();
  }
  let mut msg = e.to_string();
  let mut source = std::error::Error::source(&e);
  while let Some(err) = source {
    msg.push_str(": ");
    msg.push_str(&err.to_string());
    source = err.source();
  }
  FetchError::Network(msg)
}

#[cfg(test)]
mod tests {
  use std::sync::{
    atomic::{AtomicUsize, Ordering},
    Arc, Mutex,
  };

  use axum::{
    extract::State,
    http::{HeaderMap, StatusCode},
    routing::get,
    Router,
  };

  use super::*;

  #[test]
  fn charset_header_wins() {
    assert_eq!(
      charset_from_content_type("text/html; charset=ISO-8859-1"),
      Some("ISO-8859-1")
    );
    let body = [b'c', b'a', b'f', 0xe9];
    assert_eq!(
      decode_body(&body, Some("text/html; charset=iso-8859-1")),
      "café"
    );
  }

  #[test]
  fn meta_charset_sniffed() {
    let mut body = b"<html><head><meta charset=\"windows-1252\"></head><body>".to_vec();
    body.push(0x93);
    body.extend_from_slice(b"hi");
    body.push(0x94);
    let text = decode_body(&body, Some("text/html"));
    assert!(text.contains('\u{201c}') && text.contains('\u{201d}'));
  }

  #[test]
  fn utf8_default() {
    assert_eq!(decode_body("héllo".as_bytes(), None), "héllo");
  }

  #[test]
  fn accept_header_check_ignores_other_names() {
    let mut opts = FetchOptions::default();
    assert!(!caller_set_accept(&opts));
    opts
      .headers
      .insert("Accept-Language".to_string(), "en".to_string());
    assert!(!caller_set_accept(&opts));
    opts
      .headers
      .insert("ACCEPT".to_string(), "text/markdown".to_string());
    assert!(caller_set_accept(&opts));
  }

  /// What the stand-in host does with `Accept`.
  #[derive(Clone, Copy)]
  enum StandInHost {
    /// 404 when `Accept` mentions `text/markdown`, 200 otherwise.
    MarkdownMissing,
    /// 404 for every `Accept`.
    AlwaysMissing,
    /// 200 for every `Accept`.
    AlwaysOk,
  }

  #[derive(Clone)]
  struct StandIn {
    hits: Arc<AtomicUsize>,
    accepts: Arc<Mutex<Vec<String>>>,
    host: StandInHost,
  }

  async fn stand_in_page(
    State(state): State<StandIn>,
    headers: HeaderMap,
  ) -> (StatusCode, &'static str) {
    state.hits.fetch_add(1, Ordering::SeqCst);
    let accept = headers
      .get_all(axum::http::header::ACCEPT)
      .iter()
      .filter_map(|value| value.to_str().ok())
      .collect::<Vec<_>>()
      .join(", ");
    let mentions_markdown = accept.to_ascii_lowercase().contains("text/markdown");
    state.accepts.lock().unwrap().push(accept);
    let status = match state.host {
      StandInHost::MarkdownMissing if mentions_markdown => StatusCode::NOT_FOUND,
      StandInHost::MarkdownMissing | StandInHost::AlwaysOk => StatusCode::OK,
      StandInHost::AlwaysMissing => StatusCode::NOT_FOUND,
    };
    let body = if status == StatusCode::OK {
      "ok"
    } else {
      "missing"
    };
    (status, body)
  }

  /// A local host on a random port. Returns the URL, the request count, and
  /// every `Accept` value the host saw, in order.
  async fn serve_stand_in(host: StandInHost) -> (Url, Arc<AtomicUsize>, Arc<Mutex<Vec<String>>>) {
    let hits = Arc::new(AtomicUsize::new(0));
    let accepts = Arc::new(Mutex::new(Vec::new()));
    let app = Router::new()
      .route("/", get(stand_in_page))
      .with_state(StandIn {
        hits: hits.clone(),
        accepts: accepts.clone(),
        host,
      });
    let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0))
      .await
      .unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
      axum::serve(listener, app).await.unwrap();
    });
    let url = Url::parse(&format!("http://{addr}/")).unwrap();
    (url, hits, accepts)
  }

  fn local_fetcher() -> Fetcher {
    Fetcher::new(NetworkPolicy::AllowPrivate, None).unwrap()
  }

  #[tokio::test]
  async fn a_markdown_404_is_fetched_again_as_html() {
    let (url, hits, accepts) = serve_stand_in(StandInHost::MarkdownMissing).await;
    let result = local_fetcher()
      .fetch(&url, &FetchOptions::default())
      .await
      .unwrap();
    assert_eq!(result.status, 200);
    assert_eq!(result.text(), "ok");
    assert_eq!(hits.load(Ordering::SeqCst), 2);
    let seen = accepts.lock().unwrap();
    assert_eq!(seen.len(), 2);
    assert!(seen[0].to_ascii_lowercase().contains("text/markdown"));
    assert_eq!(seen[1], HTML_ACCEPT);
  }

  #[tokio::test]
  async fn a_real_404_stays_a_404_after_one_retry() {
    let (url, hits, accepts) = serve_stand_in(StandInHost::AlwaysMissing).await;
    let result = local_fetcher()
      .fetch(&url, &FetchOptions::default())
      .await
      .unwrap();
    assert_eq!(result.status, 404);
    assert_eq!(result.text(), "missing");
    assert_eq!(hits.load(Ordering::SeqCst), 2);
    let seen = accepts.lock().unwrap();
    assert_eq!(seen.len(), 2);
    assert!(seen[0].to_ascii_lowercase().contains("text/markdown"));
    assert_eq!(seen[1], HTML_ACCEPT);
  }

  #[tokio::test]
  async fn a_caller_accept_header_is_not_replaced() {
    let (url, hits, accepts) = serve_stand_in(StandInHost::MarkdownMissing).await;
    let mut opts = FetchOptions::default();
    opts.headers.insert(
      "ACCEPT".to_string(),
      "text/html,text/markdown;q=0.9,*/*;q=0.8".to_string(),
    );
    let result = local_fetcher().fetch(&url, &opts).await.unwrap();
    assert_eq!(result.status, 404);
    assert_eq!(hits.load(Ordering::SeqCst), 1);
    let seen = accepts.lock().unwrap();
    assert_eq!(seen.len(), 1);
    assert!(seen[0].to_ascii_lowercase().contains("text/markdown"));
  }

  #[tokio::test]
  async fn a_successful_fetch_is_not_retried() {
    let (url, hits, _) = serve_stand_in(StandInHost::AlwaysOk).await;
    let result = local_fetcher()
      .fetch(&url, &FetchOptions::default())
      .await
      .unwrap();
    assert_eq!(result.status, 200);
    assert_eq!(result.text(), "ok");
    assert_eq!(hits.load(Ordering::SeqCst), 1);
  }

  /// Read one HTTP request, stopping at the end of the headers.
  async fn read_http_headers(socket: &mut tokio::net::TcpStream) -> String {
    use tokio::io::AsyncReadExt;
    let mut seen = Vec::new();
    let mut buf = [0u8; 4096];
    loop {
      let n = socket.read(&mut buf).await.unwrap_or(0);
      if n == 0 {
        break;
      }
      seen.extend_from_slice(&buf[..n]);
      if seen.windows(4).any(|w| w == b"\r\n\r\n") || seen.len() > 64 * 1024 {
        break;
      }
    }
    String::from_utf8_lossy(&seen).into_owned()
  }

  fn plain_response(status: &str, body: &str) -> String {
    format!(
      "HTTP/1.1 {status}\r\ncontent-type: text/plain\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}",
      body.len()
    )
  }

  /// `on_request` sees each connection in order. Returning `None` drops it.
  async fn serve_scripted<F>(on_request: F) -> (Url, Arc<AtomicUsize>)
  where
    F: Fn(usize, &str) -> Option<(&'static str, &'static str)> + Send + 'static,
  {
    use tokio::io::AsyncWriteExt;
    let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0))
      .await
      .unwrap();
    let addr = listener.local_addr().unwrap();
    let hits = Arc::new(AtomicUsize::new(0));
    let hits_task = hits.clone();
    tokio::spawn(async move {
      loop {
        let Ok((mut socket, _)) = listener.accept().await else {
          break;
        };
        let n = hits_task.fetch_add(1, Ordering::SeqCst);
        let headers = read_http_headers(&mut socket).await;
        let Some((status, body)) = on_request(n, &headers) else {
          drop(socket);
          continue;
        };
        let _ = socket
          .write_all(plain_response(status, body).as_bytes())
          .await;
      }
    });
    (Url::parse(&format!("http://{addr}/")).unwrap(), hits)
  }

  #[tokio::test]
  async fn a_markdown_404_after_a_dropped_connection_is_still_retried() {
    let (url, hits) = serve_scripted(|n, headers| {
      if n == 0 {
        return None;
      }
      let markdown = headers.to_ascii_lowercase().contains("text/markdown");
      if markdown {
        Some(("404 Not Found", "missing"))
      } else {
        Some(("200 OK", "ok"))
      }
    })
    .await;
    let result = local_fetcher()
      .fetch(&url, &FetchOptions::default())
      .await
      .unwrap();
    assert_eq!(result.status, 200);
    assert_eq!(result.text(), "ok");
    // Dropped attempt, markdown 404, then the HTML retry.
    assert_eq!(hits.load(Ordering::SeqCst), 3);
  }

  #[tokio::test]
  async fn a_dropped_html_retry_keeps_the_client_error() {
    let (url, hits) = serve_scripted(|n, headers| {
      if n == 0 && headers.to_ascii_lowercase().contains("text/markdown") {
        Some(("404 Not Found", "missing"))
      } else {
        None
      }
    })
    .await;
    let result = local_fetcher()
      .fetch(&url, &FetchOptions::default())
      .await
      .unwrap();
    assert_eq!(result.status, 404);
    assert_eq!(result.text(), "missing");
    assert_eq!(hits.load(Ordering::SeqCst), 2);
  }
}
