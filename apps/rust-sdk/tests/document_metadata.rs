use firecrawl::{Document, MarkdownSource};
use serde_json::json;

#[test]
fn document_metadata_preserves_enriched_and_response_fields() {
    let fixture = json!({
        "markdown": "# Example",
        "metadata": {
            "sourceURL": "https://example.com/page",
            "url": "https://example.com/page?rendered=1",
            "statusCode": 200,
            "title": "Example",
            "canonicalUrl": "https://example.com/page",
            "author": "Grace Hopper",
            "alternates": [
                {
                    "href": "https://example.com/es/page",
                    "hreflang": "es",
                    "type": "text/html",
                    "title": "Spanish"
                }
            ],
            "headings": [
                { "level": 1, "text": "Example" },
                { "level": 2, "text": "Details" }
            ],
            "jsonLd": [
                { "@type": "WebPage", "name": "Example" }
            ],
            "markdownSource": "markdown-direct",
            "favicon": "https://example.com/favicon.ico",
            "totalPages": 2,
            "etag": "\"abc123\"",
            "postprocessorsUsed": ["removeBase64Images", "youtube"],
            "indexId": "idx-1",
            "concurrencyLimited": true,
            "concurrencyQueueDurationMs": 1250,
            "partial": true,
            "timedOutFormats": ["json"]
        }
    });

    let doc: Document = serde_json::from_value(fixture.clone()).unwrap();
    let metadata = doc.metadata.as_ref().unwrap();

    assert_eq!(
        metadata.url.as_deref(),
        Some("https://example.com/page?rendered=1")
    );
    assert_eq!(
        metadata.canonical_url.as_deref(),
        Some("https://example.com/page")
    );
    assert_eq!(metadata.author.as_deref(), Some("Grace Hopper"));
    let alternate = &metadata.alternates.as_ref().unwrap()[0];
    assert_eq!(alternate.href, "https://example.com/es/page");
    assert_eq!(alternate.hreflang.as_deref(), Some("es"));
    assert_eq!(alternate.link_type.as_deref(), Some("text/html"));
    assert_eq!(alternate.title.as_deref(), Some("Spanish"));
    assert_eq!(
        metadata
            .headings
            .as_ref()
            .unwrap()
            .iter()
            .map(|heading| (heading.level, heading.text.as_str()))
            .collect::<Vec<_>>(),
        vec![(1, "Example"), (2, "Details")]
    );
    assert_eq!(
        metadata.json_ld,
        Some(vec![json!({ "@type": "WebPage", "name": "Example" })])
    );
    assert_eq!(
        metadata.markdown_source,
        Some(MarkdownSource::MarkdownDirect)
    );
    assert_eq!(
        metadata.favicon.as_deref(),
        Some("https://example.com/favicon.ico")
    );
    assert_eq!(metadata.total_pages, Some(2));
    assert_eq!(metadata.etag.as_deref(), Some("\"abc123\""));
    assert_eq!(
        metadata.postprocessors_used,
        Some(vec![
            "removeBase64Images".to_string(),
            "youtube".to_string()
        ])
    );
    assert_eq!(metadata.index_id.as_deref(), Some("idx-1"));
    assert_eq!(metadata.concurrency_queue_duration_ms, Some(1250));
    assert_eq!(metadata.partial, Some(true));
    assert_eq!(metadata.timed_out_formats, Some(vec!["json".to_string()]));

    let reserialized = serde_json::to_value(&doc).unwrap();
    assert_eq!(reserialized, fixture);
}

#[test]
fn document_metadata_accepts_unknown_markdown_source() {
    let doc: Document = serde_json::from_value(json!({
        "metadata": { "markdownSource": "future-source" }
    }))
    .unwrap();

    assert_eq!(
        doc.metadata.as_ref().unwrap().markdown_source,
        Some(MarkdownSource::Unknown("future-source".to_string()))
    );
    assert_eq!(
        serde_json::to_value(&doc).unwrap(),
        json!({ "metadata": { "markdownSource": "future-source" } })
    );
}

#[test]
fn document_metadata_omits_absent_optional_fields() {
    let metadata = firecrawl::DocumentMetadata::default();
    let serialized = serde_json::to_value(metadata).unwrap();

    assert_eq!(serialized, json!({}));
}
