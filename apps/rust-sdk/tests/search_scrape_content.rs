use firecrawl::{Client, Format, ScrapeOptions, SearchData, SearchOptions, SearchSource};
use mockito::Matcher;
use serde_json::{json, Value};

async fn search_results(format: Option<Format>, content: Value) -> (SearchData, Value) {
    let mut expected = json!({
        "news": [{
            "title": "News title", "url": "https://example.com/article",
            "snippet": "News snippet", "date": "2 hours ago", "position": 1,
            "category": "research", "imageUrl": "https://example.com/preview.png"
        }],
        "images": [{
            "title": "Image title", "url": "https://example.com/gallery",
            "imageUrl": "https://example.com/photo.png",
            "imageWidth": 640, "imageHeight": 480, "position": 1
        }]
    });
    for group in ["news", "images"] {
        expected[group][0]
            .as_object_mut()
            .unwrap()
            .extend(content.as_object().unwrap().clone());
    }
    let mut request = json!({
        "query": "example", "sources": ["news", "images"],
        "origin": format!("rust-sdk@{}", env!("CARGO_PKG_VERSION"))
    });
    if let Some(format) = format.as_ref() {
        request["scrapeOptions"] = json!({"formats": [format]});
    }
    let mut server = mockito::Server::new_async().await;
    let mock = server
        .mock("POST", "/v2/search")
        .match_body(Matcher::Json(request))
        .with_status(200)
        .with_header("content-type", "application/json")
        .with_body(json!({"success": true, "data": expected}).to_string())
        .create_async()
        .await;
    let client = Client::new_selfhosted(server.url(), Some("test-key")).unwrap();
    let response = client
        .search(
            "example",
            SearchOptions {
                sources: Some(vec![SearchSource::News, SearchSource::Images]),
                scrape_options: format.map(|format| ScrapeOptions {
                    formats: Some(vec![format]),
                    ..Default::default()
                }),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    mock.assert_async().await;
    assert!(response.success);
    (response.data, expected)
}

#[tokio::test]
async fn scraped_news_and_images_keep_content_and_search_fields() {
    for (format, content) in [
        (Format::Markdown, json!({"markdown": "# Full article"})),
        // JSON-only results must work without a markdown or metadata sentinel.
        (Format::Json, json!({"json": {"author": "Example author"}})),
    ] {
        let (data, expected) = search_results(Some(format), content.clone()).await;
        for document in [
            &data.news.as_ref().unwrap()[0].document,
            &data.images.as_ref().unwrap()[0].document,
        ] {
            assert_eq!(document.markdown.as_deref(), content["markdown"].as_str());
            assert_eq!(document.json.as_ref(), content.get("json"));
        }
        // All source fields and document fields remain flat on the wire.
        assert_eq!(serde_json::to_value(data).unwrap(), expected);
    }
}

#[tokio::test]
async fn plain_news_and_images_keep_their_existing_wire_shape() {
    let (data, expected) = search_results(None, json!({})).await;
    for document in [
        &data.news.as_ref().unwrap()[0].document,
        &data.images.as_ref().unwrap()[0].document,
    ] {
        assert!(document.markdown.is_none());
        assert!(document.json.is_none());
        assert!(document.metadata.is_none());
    }
    assert_eq!(serde_json::to_value(data).unwrap(), expected);
}
