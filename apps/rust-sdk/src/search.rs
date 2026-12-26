//! Search endpoint for Firecrawl API v2.

use serde::{Deserialize, Serialize};

use crate::client::Client;
use crate::scrape::ScrapeOptions;
use crate::types::{
    DiscoveredTool, Document, Format, SearchCategory, SearchResultImage, SearchResultNews,
    SearchResultWeb, SearchSource,
};
use crate::FirecrawlError;

/// Search lane for `/v2/search`.
#[derive(Deserialize, Serialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum SearchLane {
    Instant,
    Ultra,
}

/// Options for search requests.
#[serde_with::skip_serializing_none]
#[derive(Deserialize, Serialize, Debug, Default, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SearchOptions {
    /// Maximum number of results to return. Default: 5, Max: 20.
    pub limit: Option<u32>,

    /// Search sources to query (web, news, images, alexandria, skills).
    pub sources: Option<Vec<SearchSource>>,

    /// Search lane: `Instant` (default) is the standard rate; `Ultra` also calls paid
    /// sources, up to 20 credits a search.
    pub lane: Option<SearchLane>,

    /// Deprecated: use `lane`.
    #[deprecated(note = "use `lane`")]
    pub enrichment: Option<bool>,

    /// Enable Alexandria domain-tool discovery (send alongside `sources: ["alexandria"]`).
    pub domain_tools: Option<bool>,

    /// Discovery response detail; defaults to compact.
    pub tool_detail: Option<crate::types::ToolDetail>,

    /// Categories to filter results (research, pdf). `Github` was removed; use
    /// `Client::developer_search` instead.
    pub categories: Option<Vec<SearchCategory>>,

    /// Domains to include in search results.
    pub include_domains: Option<Vec<String>>,

    /// Domains to exclude from search results.
    pub exclude_domains: Option<Vec<String>>,

    /// Time-based search filter (e.g., "qdr:d" for past day).
    pub tbs: Option<String>,

    /// Geographic location string for local search results.
    pub location: Option<String>,

    /// Country code to geo-target search results (e.g., "de").
    pub country: Option<String>,

    /// Whether to ignore invalid URLs in results.
    #[serde(rename = "ignoreInvalidURLs")]
    pub ignore_invalid_urls: Option<bool>,

    /// Timeout in milliseconds.
    pub timeout: Option<u32>,

    /// Whether to generate query-relevant highlights. Defaults to true.
    pub highlights: Option<bool>,

    /// Scrape options to apply to each search result.
    pub scrape_options: Option<ScrapeOptions>,

    /// Integration identifier for tracking.
    pub integration: Option<String>,

    /// Origin label for request attribution (e.g., "rust-sdk@2.8.0").
    pub origin: Option<String>,
}

/// Request body for search endpoint.
#[derive(Deserialize, Serialize, Debug, Default)]
#[serde(rename_all = "camelCase")]
struct SearchRequest {
    query: String,
    #[serde(flatten)]
    options: SearchOptions,
}

/// Search results data structure.
#[serde_with::skip_serializing_none]
#[derive(Deserialize, Serialize, Debug, Default, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SearchData {
    /// Web search results (may include scraped documents).
    pub web: Option<Vec<SearchResultOrDocument>>,
    /// News search results.
    pub news: Option<Vec<SearchResultNews>>,
    /// Image search results.
    pub images: Option<Vec<SearchResultImage>>,
    pub tools: Option<Vec<DiscoveredTool>>,
    /// Short skill cards. Present when `skills` was requested.
    pub skills: Option<Vec<SkillCard>>,
    /// Supplemental structured enrichment records attached alongside web results.
    pub additional_results: Option<Vec<SearchAdditionalResult>>,
}

/// Supplemental structured enrichment record returned in `data.additionalResults`.
#[serde_with::skip_serializing_none]
#[derive(Deserialize, Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SearchAdditionalResult {
    #[serde(rename = "type")]
    pub result_type: String,
    pub url: Option<String>,
    pub title: Option<String>,
    pub summary: Option<String>,
    pub attribution: Option<String>,
    pub as_of: Option<String>,
    pub data: serde_json::Value,
}

/// Short skill card returned by the `skills` search source.
#[serde_with::skip_serializing_none]
#[derive(Deserialize, Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SkillCard {
    pub id: String,
    pub name: String,
    pub description: String,
    /// `official` or `provider`.
    pub source: String,
    pub provider: Option<String>,
    pub similarity: Option<f64>,
}

/// Fields that only a scraped `Document` carries. A plain web result has
/// `url`, `title`, `description`, `category`, and `position`.
const DOCUMENT_ONLY_FIELDS: &[&str] = &[
    "markdown",
    "html",
    "rawHtml",
    "json",
    "parsed",
    "summary",
    "metadata",
    "links",
    "linksWithText",
    "images",
    "emails",
    "phoneNumbers",
    "screenshot",
    "audio",
    "video",
    "attributes",
    "actions",
    "network",
    "answer",
    "highlights",
    "warning",
    "changeTracking",
    "branding",
    "product",
    "menu",
    "pages",
    "blocks",
    "tools",
];

/// A search result that may be a simple result or a full document.
///
/// Uses custom deserialization to properly distinguish between web results
/// and scraped documents by checking for document-specific fields.
#[derive(Serialize, Debug, Clone)]
#[serde(untagged)]
pub enum SearchResultOrDocument {
    /// Simple web search result.
    WebResult(SearchResultWeb),
    /// Full scraped document.
    Document(Document),
}

impl<'de> serde::Deserialize<'de> for SearchResultOrDocument {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: serde::Deserializer<'de>,
    {
        use serde_json::Value;

        let value = Value::deserialize(deserializer)?;

        // Check for document-specific fields that indicate scraped content.
        // A field explicitly set to `null` is not document evidence.
        let is_document = DOCUMENT_ONLY_FIELDS
            .iter()
            .any(|field| value.get(*field).is_some_and(|value| !value.is_null()));

        if is_document {
            Document::deserialize(value)
                .map(SearchResultOrDocument::Document)
                .map_err(serde::de::Error::custom)
        } else {
            SearchResultWeb::deserialize(value)
                .map(SearchResultOrDocument::WebResult)
                .map_err(serde::de::Error::custom)
        }
    }
}

/// Response from search endpoint.
#[derive(Deserialize, Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SearchResponse {
    /// Whether the request was successful.
    pub success: bool,
    /// Search results data.
    pub data: SearchData,
    /// Warning message if any.
    pub warning: Option<String>,
}

impl Client {
    /// Searches the web and optionally scrapes the results.
    ///
    /// # Arguments
    ///
    /// * `query` - The search query string.
    /// * `options` - Optional search configuration.
    ///
    /// # Returns
    ///
    /// A `SearchResponse` containing the search results.
    ///
    /// # Example
    ///
    /// ```no_run
    /// use firecrawl::{Client, SearchOptions, SearchSource};
    ///
    /// #[tokio::main]
    /// async fn main() -> Result<(), Box<dyn std::error::Error>> {
    ///     let client = Client::new("your-api-key")?;
    ///
    ///     // Simple search
    ///     let results = client.search("rust programming", None).await?;
    ///     for result in results.data.web.unwrap_or_default() {
    ///         match result {
    ///             firecrawl::SearchResultOrDocument::WebResult(r) => {
    ///                 println!("URL: {}", r.url);
    ///             }
    ///             firecrawl::SearchResultOrDocument::Document(d) => {
    ///                 println!("Content: {:?}", d.markdown);
    ///             }
    ///         }
    ///     }
    ///
    ///     // Search with options
    ///     let options = SearchOptions {
    ///         limit: Some(10),
    ///         sources: Some(vec![SearchSource::Web, SearchSource::News]),
    ///         ..Default::default()
    ///     };
    ///     let results = client.search("rust programming", options).await?;
    ///
    ///     Ok(())
    /// }
    /// ```
    pub async fn search(
        &self,
        query: impl AsRef<str>,
        options: impl Into<Option<SearchOptions>>,
    ) -> Result<SearchResponse, FirecrawlError> {
        if query.as_ref().trim().is_empty() {
            return Err(FirecrawlError::Misuse("Query cannot be empty".into()));
        }
        let mut options = options.into().unwrap_or_default();
        if options
            .scrape_options
            .as_ref()
            .and_then(|scrape| scrape.formats.as_ref())
            .is_some_and(|formats| {
                formats
                    .iter()
                    .any(|format| matches!(format, Format::Network(_)))
            })
        {
            return Err(FirecrawlError::Misuse(
                "The network format is not supported for search".into(),
            ));
        }
        if options.origin.is_none() {
            options.origin = Some(format!("rust-sdk@{}", env!("CARGO_PKG_VERSION")));
        }
        let body = SearchRequest {
            query: query.as_ref().to_string(),
            options,
        };

        let headers = self.prepare_headers(None);

        let response = self
            .client
            .post(self.url("/search"))
            .headers(headers)
            .json(&body)
            .send()
            .await
            .map_err(|e| {
                FirecrawlError::HttpError(format!("Searching for {:?}", query.as_ref()), e)
            })?;

        self.handle_response(response, "search").await
    }

    /// Searches the web and scrapes the results.
    ///
    /// This is a convenience method that enables scraping for all results.
    ///
    /// # Arguments
    ///
    /// * `query` - The search query string.
    /// * `limit` - Maximum number of results to return.
    ///
    /// # Returns
    ///
    /// A vector of scraped documents.
    ///
    /// # Example
    ///
    /// ```no_run
    /// use firecrawl::Client;
    ///
    /// #[tokio::main]
    /// async fn main() -> Result<(), Box<dyn std::error::Error>> {
    ///     let client = Client::new("your-api-key")?;
    ///
    ///     let documents = client.search_and_scrape("rust programming", 5).await?;
    ///     for doc in documents {
    ///         println!("Title: {:?}", doc.metadata.and_then(|m| m.title));
    ///         println!("Content: {:?}", doc.markdown);
    ///     }
    ///
    ///     Ok(())
    /// }
    /// ```
    pub async fn search_and_scrape(
        &self,
        query: impl AsRef<str>,
        limit: u32,
    ) -> Result<Vec<Document>, FirecrawlError> {
        let options = SearchOptions {
            limit: Some(limit),
            scrape_options: Some(ScrapeOptions::default()),
            ..Default::default()
        };

        let response = self.search(query, options).await?;

        let documents: Vec<Document> = response
            .data
            .web
            .unwrap_or_default()
            .into_iter()
            .filter_map(|result| match result {
                SearchResultOrDocument::Document(doc) => Some(doc),
                SearchResultOrDocument::WebResult(_) => None,
            })
            .collect();

        Ok(documents)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn serializes_highlights_option() {
        let options = SearchOptions {
            highlights: Some(false),
            ..Default::default()
        };

        assert_eq!(
            serde_json::to_value(options).unwrap(),
            json!({ "highlights": false })
        );
    }

    #[test]
    fn serializes_country_option() {
        let options = SearchOptions {
            country: Some("de".to_string()),
            ..Default::default()
        };

        assert_eq!(
            serde_json::to_value(options).unwrap(),
            json!({ "country": "de" })
        );

        let default_value = serde_json::to_value(SearchOptions::default()).unwrap();
        assert!(default_value.get("country").is_none());
    }

    #[test]
    fn serializes_ignore_invalid_urls_option() {
        let options = SearchOptions {
            ignore_invalid_urls: Some(true),
            ..Default::default()
        };

        assert_eq!(
            serde_json::to_value(options).unwrap(),
            json!({ "ignoreInvalidURLs": true })
        );
    }

    #[tokio::test]
    async fn test_search_with_mock() {
        let mut server = mockito::Server::new_async().await;

        let mock = server
            .mock("POST", "/v2/search")
            .with_status(200)
            .with_header("content-type", "application/json")
            .with_body(
                json!({
                    "success": true,
                    "data": {
                        "web": [
                            {
                                "url": "https://example.com",
                                "title": "Example Domain",
                                "description": "This domain is for examples"
                            },
                            {
                                "url": "https://example.org",
                                "title": "Another Example",
                                "description": "More examples"
                            }
                        ]
                    }
                })
                .to_string(),
            )
            .create();

        let client = Client::new_selfhosted(server.url(), Some("test_key")).unwrap();
        let response = client.search("test query", None).await.unwrap();

        assert!(response.success);
        let web_results = response.data.web.unwrap();
        assert_eq!(web_results.len(), 2);
        mock.assert();
    }

    #[tokio::test]
    async fn test_search_injects_sdk_origin() {
        let mut server = mockito::Server::new_async().await;

        let mock = server
            .mock("POST", "/v2/search")
            .match_body(mockito::Matcher::PartialJson(json!({
                "origin": format!("rust-sdk@{}", env!("CARGO_PKG_VERSION"))
            })))
            .with_status(200)
            .with_header("content-type", "application/json")
            .with_body(json!({ "success": true, "data": { "web": [] } }).to_string())
            .create();

        let client = Client::new_selfhosted(server.url(), Some("test_key")).unwrap();
        client.search("test query", None).await.unwrap();
        mock.assert();
    }

    #[tokio::test]
    async fn test_search_with_options() {
        let mut server = mockito::Server::new_async().await;

        let mock = server
            .mock("POST", "/v2/search")
            .with_status(200)
            .with_header("content-type", "application/json")
            .with_body(
                json!({
                    "success": true,
                    "data": {
                        "web": [
                            {
                                "url": "https://example.com",
                                "title": "Test Result",
                                "description": "A test result"
                            }
                        ],
                        "news": [
                            {
                                "title": "Breaking News",
                                "url": "https://news.example.com",
                                "snippet": "Something happened",
                                "date": "2024-01-01"
                            }
                        ]
                    }
                })
                .to_string(),
            )
            .create();

        let client = Client::new_selfhosted(server.url(), Some("test_key")).unwrap();
        let options = SearchOptions {
            limit: Some(10),
            sources: Some(vec![SearchSource::Web, SearchSource::News]),
            ..Default::default()
        };

        let response = client.search("test", options).await.unwrap();

        assert!(response.success);
        assert!(response.data.web.is_some());
        assert!(response.data.news.is_some());
        mock.assert();
    }

    #[tokio::test]
    async fn test_search_and_scrape() {
        let mut server = mockito::Server::new_async().await;

        let mock = server
            .mock("POST", "/v2/search")
            .with_status(200)
            .with_header("content-type", "application/json")
            .with_body(
                json!({
                    "success": true,
                    "data": {
                        "web": [
                            {
                                "markdown": "# Example\n\nThis is the scraped content.",
                                "metadata": {
                                    "sourceURL": "https://example.com",
                                    "statusCode": 200,
                                    "title": "Example"
                                }
                            }
                        ]
                    }
                })
                .to_string(),
            )
            .create();

        let client = Client::new_selfhosted(server.url(), Some("test_key")).unwrap();
        let documents = client.search_and_scrape("test", 5).await.unwrap();

        assert_eq!(documents.len(), 1);
        assert!(documents[0].markdown.is_some());
        mock.assert();
    }

    #[tokio::test]
    async fn test_search_error_response() {
        let mut server = mockito::Server::new_async().await;

        let mock = server
            .mock("POST", "/v2/search")
            .with_status(400)
            .with_header("content-type", "application/json")
            .with_body(
                json!({
                    "success": false,
                    "error": "Invalid limit"
                })
                .to_string(),
            )
            .create();

        let client = Client::new_selfhosted(server.url(), Some("test_key")).unwrap();
        let result = client
            .search(
                "test",
                SearchOptions {
                    limit: Some(0),
                    ..Default::default()
                },
            )
            .await;

        assert!(result.is_err());
        mock.assert();
    }

    #[tokio::test]
    async fn test_search_mixed_results_deserialization() {
        // Test that results with markdown/metadata are correctly identified as Documents
        // and simple results are identified as WebResults
        let mut server = mockito::Server::new_async().await;

        let mock = server
            .mock("POST", "/v2/search")
            .with_status(200)
            .with_header("content-type", "application/json")
            .with_body(
                json!({
                    "success": true,
                    "data": {
                        "web": [
                            // Simple web result (no markdown/metadata)
                            {
                                "url": "https://example.com/simple",
                                "title": "Simple Result",
                                "description": "Just a search result"
                            },
                            // Scraped document with url AND markdown
                            {
                                "url": "https://example.com/scraped",
                                "markdown": "# Scraped Content\n\nThis has content.",
                                "metadata": {
                                    "sourceURL": "https://example.com/scraped",
                                    "statusCode": 200,
                                    "title": "Scraped Page"
                                }
                            }
                        ]
                    }
                })
                .to_string(),
            )
            .create();

        let client = Client::new_selfhosted(server.url(), Some("test_key")).unwrap();
        let response = client.search("test", None).await.unwrap();

        let web_results = response.data.web.unwrap();
        assert_eq!(web_results.len(), 2);

        // First should be WebResult
        match &web_results[0] {
            SearchResultOrDocument::WebResult(r) => {
                assert_eq!(r.url, "https://example.com/simple");
                assert_eq!(r.title, Some("Simple Result".to_string()));
            }
            SearchResultOrDocument::Document(_) => panic!("Expected WebResult, got Document"),
        }

        // Second should be Document (has markdown)
        match &web_results[1] {
            SearchResultOrDocument::Document(d) => {
                assert!(d.markdown.is_some());
                assert!(d.markdown.as_ref().unwrap().contains("Scraped Content"));
            }
            SearchResultOrDocument::WebResult(_) => panic!("Expected Document, got WebResult"),
        }

        mock.assert();
    }

    #[test]
    fn test_search_result_with_parsed_contacts_or_links_with_text_is_document() {
        let entry: SearchResultOrDocument = serde_json::from_value(json!({
            "url": "https://example.com/contact",
            "emails": ["team@example.com"],
            "phoneNumbers": ["+1-555-0100"],
            "linksWithText": [{ "url": "https://example.com/docs", "text": "Docs" }],
            "parsed": { "heading": "Contact" }
        }))
        .unwrap();

        match entry {
            SearchResultOrDocument::Document(doc) => {
                assert_eq!(doc.emails, Some(vec!["team@example.com".to_string()]));
                assert_eq!(doc.phone_numbers, Some(vec!["+1-555-0100".to_string()]));
                assert_eq!(
                    doc.links_with_text,
                    Some(vec![crate::LinkWithText {
                        url: "https://example.com/docs".to_string(),
                        text: "Docs".to_string(),
                    }])
                );
                assert_eq!(doc.parsed, Some(json!({ "heading": "Contact" })));
            }
            SearchResultOrDocument::WebResult(_) => panic!("Expected Document, got WebResult"),
        }
    }

    #[test]
    fn test_search_result_with_scraped_format_fields_is_document() {
        let cases = [
            (
                "json",
                json!({"url": "https://example.com/json", "json": {"answer": 42}}),
            ),
            (
                "summary",
                json!({"url": "https://example.com/summary", "summary": "Short"}),
            ),
            (
                "links",
                json!({"url": "https://example.com/links", "links": ["https://example.com/a"]}),
            ),
            (
                "images",
                json!({"url": "https://example.com/images", "images": ["https://example.com/a.png"]}),
            ),
            (
                "screenshot",
                json!({"url": "https://example.com/screenshot", "screenshot": "data:image/png;base64,AA=="}),
            ),
            (
                "changeTracking",
                json!({"url": "https://example.com/changes", "changeTracking": {"changes": []}}),
            ),
            (
                "answer",
                json!({"url": "https://example.com/answer", "answer": "42"}),
            ),
            (
                "warning",
                json!({"url": "https://example.com/warning", "warning": "Partial scrape"}),
            ),
            (
                "tools",
                json!({"url": "https://example.com/tools", "tools": []}),
            ),
        ];

        for (field, payload) in cases {
            match serde_json::from_value::<SearchResultOrDocument>(payload).unwrap() {
                SearchResultOrDocument::Document(_) => {}
                SearchResultOrDocument::WebResult(_) => {
                    panic!("Expected Document for field {field}, got WebResult")
                }
            }
        }
    }

    #[test]
    fn test_search_result_keeps_scraped_json_and_summary() {
        let entry: SearchResultOrDocument = serde_json::from_value(json!({
            "url": "https://example.com/extracted",
            "json": {"answer": 42},
            "summary": "Short summary",
            "warning": "Partial scrape"
        }))
        .unwrap();

        match entry {
            SearchResultOrDocument::Document(doc) => {
                assert_eq!(doc.json, Some(json!({"answer": 42})));
                assert_eq!(doc.summary.as_deref(), Some("Short summary"));
                assert_eq!(doc.warning.as_deref(), Some("Partial scrape"));
            }
            SearchResultOrDocument::WebResult(_) => panic!("Expected Document, got WebResult"),
        }
    }

    #[test]
    fn test_web_search_result_keeps_position() {
        let entry: SearchResultOrDocument = serde_json::from_value(json!({
            "url": "https://example.com/simple",
            "title": "Simple Result",
            "description": "Just a search result",
            "position": 2,
            "category": "web"
        }))
        .unwrap();

        match entry {
            SearchResultOrDocument::WebResult(r) => {
                assert_eq!(r.position, Some(2));
                assert_eq!(r.category.as_deref(), Some("web"));
            }
            SearchResultOrDocument::Document(_) => panic!("Expected WebResult, got Document"),
        }
    }

    #[test]
    fn test_web_search_result_ignores_explicit_null_document_fields() {
        let entry: SearchResultOrDocument = serde_json::from_value(json!({
            "url": "https://example.com/null-fields",
            "title": "Web Result",
            "summary": null,
            "markdown": null,
            "position": 3,
            "category": "web"
        }))
        .unwrap();

        match entry {
            SearchResultOrDocument::WebResult(r) => {
                assert_eq!(r.position, Some(3));
                assert_eq!(r.category.as_deref(), Some("web"));
            }
            SearchResultOrDocument::Document(_) => panic!("Expected WebResult, got Document"),
        }
    }

    #[tokio::test]
    async fn test_search_rejects_network_format_before_request() {
        let client = Client::new_selfhosted("http://127.0.0.1:9", Some("test_key")).unwrap();
        let result = client
            .search(
                "firecrawl",
                SearchOptions {
                    scrape_options: Some(ScrapeOptions {
                        formats: Some(vec![Format::Network(crate::NetworkFormatOptions {
                            urls: vec!["https://api.example.com/*".to_string()],
                        })]),
                        ..Default::default()
                    }),
                    ..Default::default()
                },
            )
            .await;

        assert!(
            matches!(result, Err(FirecrawlError::Misuse(ref msg)) if msg.contains("network")),
            "Expected FirecrawlError::Misuse for network format in search, got: {result:?}"
        );
    }
}
