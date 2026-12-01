use std::sync::{
  atomic::{AtomicUsize, Ordering},
  Arc,
};

use axum::{response::Html, routing::get, Router};
use firecrawl_local::{
  crawl::{crawl, map, CrawlOptions, MapOptions},
  guard::NetworkPolicy,
  scrape::{BrowserMode, Engine, EngineConfig},
};
use tokio::net::TcpListener;

async fn site() -> (Arc<Engine>, String, Arc<AtomicUsize>) {
  let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
  let root = format!("http://{}", listener.local_addr().unwrap());
  let entries = [
    "/archive/1",
    "/archive/2",
    "/archive/3",
    "/archive/4",
    "/archive/5",
    "/guides/hidden",
    "/guides/first",
    "/guides/first#toc",
    "/guides/second",
  ];
  let urls: String = entries
    .iter()
    .map(|path| format!("<url><loc>{root}{path}</loc></url>"))
    .collect();
  let index = format!(
    "<sitemapindex><sitemap><loc>{root}/pages.xml</loc></sitemap>\
    <sitemap><loc>{root}/extra.xml</loc></sitemap></sitemapindex>"
  );
  let extra = format!("<urlset><url><loc>{root}/guides/extra</loc></url></urlset>");
  let extra_or_fallback_requests = Arc::new(AtomicUsize::new(0));
  let extra_count = extra_or_fallback_requests.clone();
  let fallback_count = extra_or_fallback_requests.clone();
  let app = Router::new()
    .route("/sitemap.xml", get(move || async move { index }))
    .route(
      "/pages.xml",
      get(move || async move { format!("<urlset>{urls}</urlset>") }),
    )
    .route(
      "/extra.xml",
      get(move || {
        extra_count.fetch_add(1, Ordering::Relaxed);
        let extra = extra.clone();
        async move { extra }
      }),
    )
    .route(
      "/robots.txt",
      get(|| async { "User-agent: *\nDisallow: /guides/hidden\n" }),
    )
    .fallback(get(move || {
      fallback_count.fetch_add(1, Ordering::Relaxed);
      async { Html("<html><body><h1>Guide</h1><a href='/from-home'>More</a></body></html>") }
    }));
  tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
  let engine = Engine::new(EngineConfig {
    policy: NetworkPolicy::AllowPrivate,
    browser: BrowserMode::Never,
    user_agent: None,
  })
  .unwrap();
  (Arc::new(engine), root, extra_or_fallback_requests)
}

#[tokio::test]
async fn map_finds_a_late_match_in_an_indexed_sitemap() {
  let (engine, root, _) = site().await;
  let options = MapOptions {
    search: Some("SECOND".into()),
    sitemap: "only".into(),
    limit: 1,
    ..Default::default()
  };
  let urls = map(engine, &root, &options).await.unwrap();
  assert_eq!(urls, [format!("{root}/guides/second")]);
}

#[tokio::test]
async fn map_stops_after_collecting_distinct_matches() {
  let (engine, root, extra_or_fallback_requests) = site().await;
  let options = MapOptions {
    search: Some("/guides/".into()),
    limit: 3,
    ..Default::default()
  };
  let urls = map(engine, &root, &options).await.unwrap();
  assert_eq!(
    urls,
    ["hidden", "first", "second"].map(|p| format!("{root}/guides/{p}"))
  );
  // Neither the next sitemap nor the start page was requested.
  assert_eq!(extra_or_fallback_requests.load(Ordering::Relaxed), 0);
}

#[tokio::test]
async fn map_continues_to_the_next_sitemap_with_remaining_capacity() {
  let (engine, root, _) = site().await;
  let options = MapOptions {
    search: Some("/guides/".into()),
    sitemap: "only".into(),
    limit: 4,
    ..Default::default()
  };
  let urls = map(engine, &root, &options).await.unwrap();
  assert_eq!(
    urls,
    ["hidden", "first", "second", "extra"].map(|p| format!("{root}/guides/{p}"))
  );
}

#[tokio::test]
async fn map_can_fill_the_remaining_capacity_from_the_start_page() {
  let (engine, root, _) = site().await;
  let options = MapOptions {
    search: Some("from-home".into()),
    limit: 1,
    ..Default::default()
  };
  let urls = map(engine, &root, &options).await.unwrap();
  assert_eq!(urls, [format!("{root}/from-home")]);
}

#[tokio::test]
async fn filtered_crawl_reaches_the_first_allowed_match() {
  let (engine, root, _) = site().await;
  let options = CrawlOptions {
    include_paths: vec!["^/guides/".into()],
    sitemap: "only".into(),
    limit: 1,
    ..Default::default()
  };
  let result = crawl(engine, &root, &options, |_| {}).await.unwrap();
  assert_eq!(result.pages.len(), 1);
  assert_eq!(
    result.pages[0]["metadata"]["sourceURL"],
    format!("{root}/guides/first")
  );
  assert_eq!(result.robots_blocked, [format!("{root}/guides/hidden")]);
}
