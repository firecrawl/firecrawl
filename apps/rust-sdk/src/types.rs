//! Type definitions for Firecrawl API v2.

use serde::{de, ser, Deserialize, Deserializer, Serialize, Serializer};
use serde_json::Value;
use std::collections::{BTreeMap, HashMap};

use crate::serde_helpers::{deserialize_or_none, deserialize_string_or_array};

/// Available output formats for scraping operations.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Format {
    /// Markdown content of the page.
    Markdown,
    /// Filtered, content-only HTML.
    Html,
    /// Original, untouched HTML.
    RawHtml,
    /// List of URLs found on the page.
    Links,
    /// Links format with options (for example, `include_text: Some(true)`).
    LinksWithOptions(LinksFormatOptions),
    /// List of image URLs found on the page.
    Images,
    /// Email addresses extracted from the page.
    Emails,
    /// Phone numbers extracted from the page.
    PhoneNumbers,
    /// Screenshot of the visible viewport.
    Screenshot,
    /// AI-generated summary of the page content.
    Summary,
    /// Change tracking information.
    ChangeTracking,
    /// Structured JSON extraction via LLM.
    Json,
    /// Custom attribute extraction.
    Attributes,
    /// Deterministic CSS structured extraction rules.
    Parse(ParseFormatOptions),
    /// Brand analysis of the page.
    Branding,
    /// Product extraction from the page.
    Product,
    /// Menu extraction from the page.
    Menu,
    /// Audio extraction (MP3) from YouTube videos.
    Audio,
    /// Video extraction from supported video URLs.
    Video,
    /// Question answer generated from the page content.
    Question(QuestionFormat),
    /// Direct highlights selected from the page content.
    Highlights(HighlightsFormat),
    /// Deprecated query answer generated from the page content.
    Query(QueryFormat),
    /// Captured HTTP network responses matching URL glob patterns.
    Network(NetworkFormatOptions),
}

impl Serialize for Format {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: Serializer,
    {
        match self {
            Format::Markdown => serializer.serialize_str("markdown"),
            Format::Html => serializer.serialize_str("html"),
            Format::RawHtml => serializer.serialize_str("rawHtml"),
            Format::Links => serializer.serialize_str("links"),
            Format::LinksWithOptions(links) => links.serialize(serializer),
            Format::Images => serializer.serialize_str("images"),
            Format::Emails => serializer.serialize_str("emails"),
            Format::PhoneNumbers => serializer.serialize_str("phoneNumbers"),
            Format::Screenshot => serializer.serialize_str("screenshot"),
            Format::Summary => serializer.serialize_str("summary"),
            Format::ChangeTracking => serializer.serialize_str("changeTracking"),
            Format::Json => serializer.serialize_str("json"),
            Format::Attributes => serializer.serialize_str("attributes"),
            Format::Parse(parse) => parse.serialize(serializer),
            Format::Branding => serializer.serialize_str("branding"),
            Format::Product => serializer.serialize_str("product"),
            Format::Menu => serializer.serialize_str("menu"),
            Format::Audio => serializer.serialize_str("audio"),
            Format::Video => serializer.serialize_str("video"),
            Format::Question(question) => question.serialize(serializer),
            Format::Highlights(highlights) => highlights.serialize(serializer),
            Format::Query(query) => query.serialize(serializer),
            Format::Network(network) => network.serialize(serializer),
        }
    }
}

impl<'de> Deserialize<'de> for Format {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: Deserializer<'de>,
    {
        let value = Value::deserialize(deserializer)?;
        match value {
            Value::String(format) => match format.as_str() {
                "markdown" => Ok(Format::Markdown),
                "html" => Ok(Format::Html),
                "rawHtml" => Ok(Format::RawHtml),
                "links" => Ok(Format::Links),
                "images" => Ok(Format::Images),
                "emails" => Ok(Format::Emails),
                "phoneNumbers" => Ok(Format::PhoneNumbers),
                "screenshot" => Ok(Format::Screenshot),
                "summary" => Ok(Format::Summary),
                "changeTracking" => Ok(Format::ChangeTracking),
                "json" => Ok(Format::Json),
                "attributes" => Ok(Format::Attributes),
                "branding" => Ok(Format::Branding),
                "product" => Ok(Format::Product),
                "menu" => Ok(Format::Menu),
                "audio" => Ok(Format::Audio),
                "video" => Ok(Format::Video),
                _ => Err(de::Error::custom(format!("unknown format: {}", format))),
            },
            Value::Object(_) => match value.get("type").and_then(Value::as_str) {
                Some("links") => LinksFormatOptions::deserialize(value)
                    .map(Format::LinksWithOptions)
                    .map_err(de::Error::custom),
                Some("parse") => ParseFormatOptions::deserialize(value)
                    .map(Format::Parse)
                    .map_err(de::Error::custom),
                Some("network") => NetworkFormatOptions::deserialize(value)
                    .map(Format::Network)
                    .map_err(de::Error::custom),
                Some("question") => QuestionFormat::deserialize(value)
                    .map(Format::Question)
                    .map_err(de::Error::custom),
                Some("highlights") => HighlightsFormat::deserialize(value)
                    .map(Format::Highlights)
                    .map_err(de::Error::custom),
                Some("query") => QueryFormat::deserialize(value)
                    .map(Format::Query)
                    .map_err(de::Error::custom),
                Some(format_type) => Err(de::Error::custom(format!(
                    "unknown object format: {}",
                    format_type
                ))),
                None => Err(de::Error::custom("object format must have a type")),
            },
            _ => Err(de::Error::custom("format must be a string or object")),
        }
    }
}

/// Options for the `links` format (`{ "type": "links", "includeText": true }`).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct LinksFormatOptions {
    /// Include visible anchor text alongside each link URL (returned in `Document::links_with_text`).
    pub include_text: Option<bool>,
}

#[serde_with::skip_serializing_none]
#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct LinksFormatWire {
    #[serde(rename = "type")]
    format_type: String,
    include_text: Option<bool>,
}

impl Serialize for LinksFormatOptions {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: Serializer,
    {
        LinksFormatWire {
            format_type: "links".to_string(),
            include_text: self.include_text,
        }
        .serialize(serializer)
    }
}

impl<'de> Deserialize<'de> for LinksFormatOptions {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: Deserializer<'de>,
    {
        let wire = LinksFormatWire::deserialize(deserializer)?;
        if wire.format_type != "links" {
            return Err(de::Error::custom(
                "links format object must have type links",
            ));
        }

        Ok(Self {
            include_text: wire.include_text,
        })
    }
}

const NETWORK_URL_PATTERN_MAX_LENGTH: usize = 2048;
const NETWORK_URLS_MAX_COUNT: usize = 10;

fn is_valid_network_url_glob(pattern: &str) -> bool {
    let rest = pattern
        .strip_prefix("https://")
        .or_else(|| pattern.strip_prefix("http://"))
        .or_else(|| pattern.strip_prefix("*://"));
    let Some(rest) = rest else {
        return false;
    };
    if rest.is_empty() {
        return false;
    }
    pattern.chars().all(|ch| {
        let code = ch as u32;
        !ch.is_whitespace() && code > 0x1f && !(0x7f..=0x9f).contains(&code)
    })
}

fn validate_network_urls(urls: &[String]) -> Result<(), String> {
    if urls.is_empty() {
        return Err("network format requires at least 1 URL pattern".to_string());
    }
    if urls.len() > NETWORK_URLS_MAX_COUNT {
        return Err(format!(
            "network format allows at most {NETWORK_URLS_MAX_COUNT} URL patterns"
        ));
    }
    for pattern in urls {
        if pattern.is_empty() {
            return Err("Network URL patterns must not be empty".to_string());
        }
        if pattern.encode_utf16().count() > NETWORK_URL_PATTERN_MAX_LENGTH {
            return Err(format!(
                "Network URL patterns must be at most {NETWORK_URL_PATTERN_MAX_LENGTH} characters"
            ));
        }
        if !is_valid_network_url_glob(pattern) {
            return Err(
                "Each network URL pattern must be a full URL glob starting with http://, https://, or *:// with no whitespace or control characters"
                    .to_string(),
            );
        }
    }
    Ok(())
}

/// Options for the `network` format (`{ "type": "network", "urls": [...] }`).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct NetworkFormatOptions {
    /// Full URL glob patterns (1 to 10, starting with `http://`, `https://`, or `*://`)
    /// matching network responses to capture.
    pub urls: Vec<String>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct NetworkFormatWire {
    #[serde(rename = "type")]
    format_type: String,
    urls: Vec<String>,
}

impl Serialize for NetworkFormatOptions {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: Serializer,
    {
        validate_network_urls(&self.urls).map_err(ser::Error::custom)?;
        NetworkFormatWire {
            format_type: "network".to_string(),
            urls: self.urls.clone(),
        }
        .serialize(serializer)
    }
}

impl<'de> Deserialize<'de> for NetworkFormatOptions {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: Deserializer<'de>,
    {
        let wire = NetworkFormatWire::deserialize(deserializer)?;
        if wire.format_type != "network" {
            return Err(de::Error::custom(
                "network format object must have type network",
            ));
        }
        validate_network_urls(&wire.urls).map_err(de::Error::custom)?;

        Ok(Self { urls: wire.urls })
    }
}

/// Map of output field names to deterministic CSS parse rules.
pub type ParseRules = BTreeMap<String, ParseRule>;

/// Cardinality for a deterministic CSS parse rule.
#[derive(Deserialize, Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum ParseRuleType {
    /// Extract the first matching element (default).
    Item,
    /// Extract all matching elements as a list.
    List,
}

/// Output mode for a deterministic CSS parse rule.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ParseRuleOutput {
    /// Normalized inner text of the matched element (`"text"`).
    Text,
    /// Inner HTML of the matched element (`"html"`).
    Html,
    /// Value of an HTML attribute (e.g. `"href"` or `"@href"`, serialized as `"@href"`).
    Attribute(String),
    /// Nested parse rules evaluated relative to each matched element.
    Nested(ParseRules),
}

fn is_valid_parse_attr_name(attr: &str) -> bool {
    let mut bytes = attr.bytes();
    let Some(first) = bytes.next() else {
        return false;
    };
    (first.is_ascii_alphabetic() || first == b'_')
        && bytes.all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'.' | b':' | b'-'))
}

impl Serialize for ParseRuleOutput {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: Serializer,
    {
        match self {
            ParseRuleOutput::Text => serializer.serialize_str("text"),
            ParseRuleOutput::Html => serializer.serialize_str("html"),
            ParseRuleOutput::Attribute(attr) => {
                let name = attr.strip_prefix('@').unwrap_or(attr);
                if !is_valid_parse_attr_name(name) {
                    return Err(ser::Error::custom(format!(
                        "invalid parse rule attribute name \"{attr}\""
                    )));
                }
                serializer.serialize_str(&format!("@{name}"))
            }
            ParseRuleOutput::Nested(rules) => rules.serialize(serializer),
        }
    }
}

impl<'de> Deserialize<'de> for ParseRuleOutput {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: Deserializer<'de>,
    {
        let value = Value::deserialize(deserializer)?;
        match value {
            Value::String(s) => match s.as_str() {
                "text" => Ok(ParseRuleOutput::Text),
                "html" => Ok(ParseRuleOutput::Html),
                _ => match s.strip_prefix('@') {
                    Some(attr) if is_valid_parse_attr_name(attr) => {
                        Ok(ParseRuleOutput::Attribute(attr.to_string()))
                    }
                    _ => Err(de::Error::custom(
                        "parse rule output string must be \"text\", \"html\", or \"@<attribute>\"",
                    )),
                },
            },
            Value::Object(_) => ParseRules::deserialize(value)
                .map(ParseRuleOutput::Nested)
                .map_err(de::Error::custom),
            _ => Err(de::Error::custom(
                "parse rule output must be \"text\", \"html\", \"@<attribute>\", or a nested rules object",
            )),
        }
    }
}

/// Detailed configuration for a deterministic CSS parse rule.
#[serde_with::skip_serializing_none]
#[derive(Deserialize, Serialize, Clone, Debug, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ParseRuleObject {
    /// CSS selector to match elements.
    pub selector: String,
    /// Whether to extract a single item (`"item"`, default) or a list of items (`"list"`).
    #[serde(rename = "type")]
    pub rule_type: Option<ParseRuleType>,
    /// Output mode (`"text"`, `"html"`, `"@<attribute>"`, or nested rules).
    pub output: Option<ParseRuleOutput>,
}

/// A deterministic CSS parse rule: either a shorthand CSS selector string
/// (optionally ending with `@attribute`, e.g. `"a@href"`) or a [`ParseRuleObject`].
#[derive(Deserialize, Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(untagged)]
pub enum ParseRule {
    /// Shorthand CSS selector string (e.g. `"h1"` or `"img.hero@src"`).
    Selector(String),
    /// Rule object with selector, cardinality, and output configuration.
    Object(ParseRuleObject),
}

impl From<String> for ParseRule {
    fn from(selector: String) -> Self {
        Self::Selector(selector)
    }
}

impl From<&str> for ParseRule {
    fn from(selector: &str) -> Self {
        Self::Selector(selector.to_string())
    }
}

impl From<ParseRuleObject> for ParseRule {
    fn from(object: ParseRuleObject) -> Self {
        Self::Object(object)
    }
}

/// Options for the deterministic CSS `parse` format (`{ "type": "parse", "rules": ... }`).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ParseFormatOptions {
    /// Declarative CSS extraction rules mapping output field names to rules.
    pub rules: ParseRules,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct ParseFormatWire {
    #[serde(rename = "type")]
    format_type: String,
    rules: ParseRules,
}

impl Serialize for ParseFormatOptions {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: Serializer,
    {
        if self.rules.is_empty() {
            return Err(ser::Error::custom(
                "Parse rules must contain at least one field",
            ));
        }
        ParseFormatWire {
            format_type: "parse".to_string(),
            rules: self.rules.clone(),
        }
        .serialize(serializer)
    }
}

impl<'de> Deserialize<'de> for ParseFormatOptions {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: Deserializer<'de>,
    {
        let wire = ParseFormatWire::deserialize(deserializer)?;
        if wire.format_type != "parse" {
            return Err(de::Error::custom(
                "parse format object must have type parse",
            ));
        }
        if wire.rules.is_empty() {
            return Err(de::Error::custom(
                "Parse rules must contain at least one field",
            ));
        }

        Ok(Self { rules: wire.rules })
    }
}

/// Question format for asking a question about page content.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct QuestionFormat {
    pub question: String,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct QuestionFormatWire {
    #[serde(rename = "type")]
    format_type: String,
    question: String,
}

impl Serialize for QuestionFormat {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: Serializer,
    {
        QuestionFormatWire {
            format_type: "question".to_string(),
            question: self.question.clone(),
        }
        .serialize(serializer)
    }
}

impl<'de> Deserialize<'de> for QuestionFormat {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: Deserializer<'de>,
    {
        let wire = QuestionFormatWire::deserialize(deserializer)?;
        if wire.format_type != "question" {
            return Err(de::Error::custom(
                "question format object must have type question",
            ));
        }

        Ok(Self {
            question: wire.question,
        })
    }
}

/// Highlights format for selecting direct highlights from page content.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct HighlightsFormat {
    pub query: String,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct HighlightsFormatWire {
    #[serde(rename = "type")]
    format_type: String,
    query: String,
}

impl Serialize for HighlightsFormat {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: Serializer,
    {
        HighlightsFormatWire {
            format_type: "highlights".to_string(),
            query: self.query.clone(),
        }
        .serialize(serializer)
    }
}

impl<'de> Deserialize<'de> for HighlightsFormat {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: Deserializer<'de>,
    {
        let wire = HighlightsFormatWire::deserialize(deserializer)?;
        if wire.format_type != "highlights" {
            return Err(de::Error::custom(
                "highlights format object must have type highlights",
            ));
        }

        Ok(Self { query: wire.query })
    }
}

/// Deprecated query format for asking a question about page content.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct QueryFormat {
    pub prompt: String,
    pub mode: Option<QueryFormatMode>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct QueryFormatWire {
    #[serde(rename = "type")]
    format_type: String,
    prompt: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    mode: Option<QueryFormatMode>,
}

impl Serialize for QueryFormat {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: Serializer,
    {
        QueryFormatWire {
            format_type: "query".to_string(),
            prompt: self.prompt.clone(),
            mode: self.mode,
        }
        .serialize(serializer)
    }
}

impl<'de> Deserialize<'de> for QueryFormat {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: Deserializer<'de>,
    {
        let wire = QueryFormatWire::deserialize(deserializer)?;
        if wire.format_type != "query" {
            return Err(de::Error::custom(
                "query format object must have type query",
            ));
        }

        Ok(Self {
            prompt: wire.prompt,
            mode: wire.mode,
        })
    }
}

/// Query answer mode.
#[derive(Deserialize, Serialize, Clone, Copy, Debug, PartialEq, Eq)]
pub enum QueryFormatMode {
    #[serde(rename = "freeform")]
    Freeform,
    #[serde(rename = "directQuote")]
    DirectQuote,
}

/// Viewport dimensions for screenshots.
#[serde_with::skip_serializing_none]
#[derive(Deserialize, Serialize, Debug, Default, Clone)]
pub struct Viewport {
    pub width: u32,
    pub height: u32,
}

/// Image format for screenshots.
#[derive(Deserialize, Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum ScreenshotImageFormat {
    Png,
    Jpeg,
    Webp,
}

/// Pixel region rectangle from document origin for screenshot clipping.
#[derive(Deserialize, Serialize, Debug, Clone, PartialEq)]
pub struct ScreenshotClip {
    /// Horizontal offset from the document origin in pixels.
    pub x: f64,
    /// Vertical offset from the document origin in pixels.
    pub y: f64,
    /// Width of the clipped region in pixels.
    pub width: f64,
    /// Height of the clipped region in pixels.
    pub height: f64,
}

/// Screenshot format options.
#[serde_with::skip_serializing_none]
#[derive(Deserialize, Serialize, Debug, Default, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ScreenshotOptions {
    /// Take a full-page screenshot instead of just the visible viewport.
    pub full_page: Option<bool>,
    /// Quality of the screenshot (1-100).
    pub quality: Option<u8>,
    /// Custom viewport dimensions.
    pub viewport: Option<Viewport>,
    /// CSS selector matching a visible element to capture.
    pub selector: Option<String>,
    /// Pixel region rectangle from document origin to capture.
    pub clip: Option<ScreenshotClip>,
    /// Output image format (`png`, `jpeg`, or `webp`).
    pub format: Option<ScreenshotImageFormat>,
    /// Whether to fast-forward/settle CSS animations before capture.
    pub settle_animations: Option<bool>,
}

/// Change tracking format options.
#[serde_with::skip_serializing_none]
#[derive(Deserialize, Serialize, Debug, Default, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ChangeTrackingOptions {
    /// Modes for change tracking output.
    pub modes: Option<Vec<ChangeTrackingMode>>,
    /// JSON schema for structured change output.
    pub schema: Option<Value>,
    /// Prompt for LLM-based change analysis.
    pub prompt: Option<String>,
    /// Tag to identify this tracking session.
    pub tag: Option<String>,
}

/// Available change tracking modes.
#[derive(Deserialize, Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum ChangeTrackingMode {
    GitDiff,
    Json,
}

/// Attribute extraction selector.
#[serde_with::skip_serializing_none]
#[derive(Deserialize, Serialize, Debug, Default, Clone)]
pub struct AttributeSelector {
    /// CSS selector for the element.
    pub selector: String,
    /// Attribute name to extract.
    pub attribute: String,
}

/// JSON extraction options.
#[serde_with::skip_serializing_none]
#[derive(Deserialize, Serialize, Debug, Default, Clone)]
#[serde(rename_all = "camelCase")]
pub struct JsonOptions {
    /// JSON schema the output should adhere to.
    pub schema: Option<Value>,
    /// System prompt for the LLM agent.
    #[deprecated(note = "the v2 json format has no system prompt; this field is not sent")]
    pub system_prompt: Option<String>,
    /// Extraction prompt for the LLM agent.
    pub prompt: Option<String>,
    /// Whether to check scraped content for prompt-injection attempts before extraction.
    #[deprecated(
        note = "use ScrapeOptions::check_prompt_injection or ParseOptions::check_prompt_injection"
    )]
    pub check_prompt_injection: Option<bool>,
}

/// Video format options.
#[serde_with::skip_serializing_none]
#[derive(Deserialize, Serialize, Debug, Default, Clone)]
#[serde(rename_all = "camelCase")]
pub struct VideoOptions {
    /// Caps the rendition height. Leave it unset for best quality.
    pub max_resolution: Option<VideoMaxResolution>,
}

/// Maximum video rendition height.
#[derive(Deserialize, Serialize, Clone, Copy, Debug, PartialEq, Eq)]
pub enum VideoMaxResolution {
    #[serde(rename = "144p")]
    P144,
    #[serde(rename = "240p")]
    P240,
    #[serde(rename = "360p")]
    P360,
    #[serde(rename = "480p")]
    P480,
    #[serde(rename = "720p")]
    P720,
    #[serde(rename = "1080p")]
    P1080,
    #[serde(rename = "1440p")]
    P1440,
    #[serde(rename = "2160p")]
    P2160,
}

/// Top-level option keys that /v2 only accepts inside their format object in `formats`.
const FORMAT_OPTIONS: [(&str, &str); 5] = [
    ("jsonOptions", "json"),
    ("screenshotOptions", "screenshot"),
    ("changeTrackingOptions", "changeTracking"),
    ("attributeSelectors", "attributes"),
    ("videoOptions", "video"),
];

/// Moves serialized `jsonOptions`, `screenshotOptions`, `changeTrackingOptions`,
/// `videoOptions` and `attributeSelectors` into their format object in `formats`, since /v2 rejects them as
/// top-level keys. Adds the format when it is not listed.
pub(crate) fn fold_format_options(value: &mut Value) {
    let Some(map) = value.as_object_mut() else {
        return;
    };
    for (key, format_type) in FORMAT_OPTIONS {
        let mut format = serde_json::Map::new();
        format.insert("type".to_string(), Value::from(format_type));
        match map.remove(key) {
            Some(Value::Object(options)) => format.extend(
                options
                    .into_iter()
                    .filter(|(name, _)| name != "systemPrompt"),
            ),
            Some(selectors @ Value::Array(_)) => {
                format.insert("selectors".to_string(), selectors);
            }
            _ => continue,
        }
        let format = Value::Object(format);

        let formats = map
            .entry("formats")
            .or_insert_with(|| Value::Array(Vec::new()));
        let Some(formats) = formats.as_array_mut() else {
            return;
        };
        match formats
            .iter_mut()
            .find(|entry| entry.as_str() == Some(format_type))
        {
            Some(slot) => *slot = format,
            None => formats.push(format),
        }
    }
}

/// Reverses `fold_format_options`: each format object in `formats` becomes the plain
/// format name plus its top-level options key, so serialized options deserialize again.
pub(crate) fn unfold_format_options(value: &mut Value) {
    let Some(map) = value.as_object_mut() else {
        return;
    };
    for (key, format_type) in FORMAT_OPTIONS {
        let Some(formats) = map.get_mut("formats").and_then(Value::as_array_mut) else {
            return;
        };
        let Some(slot) = formats
            .iter_mut()
            .find(|entry| entry.get("type").and_then(Value::as_str) == Some(format_type))
        else {
            continue;
        };
        let Value::Object(mut options) = std::mem::replace(slot, Value::from(format_type)) else {
            continue;
        };
        options.remove("type");
        let options = if format_type == "attributes" {
            options.remove("selectors").unwrap_or_default()
        } else {
            Value::Object(options)
        };
        map.insert(key.to_string(), options);
    }
}

/// Location configuration for proxy routing.
#[serde_with::skip_serializing_none]
#[derive(Deserialize, Serialize, Debug, Default, Clone)]
#[serde(rename_all = "camelCase")]
pub struct LocationConfig {
    /// Country code (ISO 3166-1 alpha-2).
    pub country: Option<String>,
    /// List of preferred language codes.
    pub languages: Option<Vec<String>>,
}

/// Persistent browser profile for maintaining state across scrapes.
#[serde_with::skip_serializing_none]
#[derive(Deserialize, Serialize, Debug, Default, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ProfileConfig {
    /// Profile name (1–128 characters).
    pub name: String,
    /// Whether to persist changes made during the session (defaults to true).
    pub save_changes: Option<bool>,
}

/// Proxy type for scraping.
#[derive(Deserialize, Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum ProxyType {
    Basic,
    Stealth,
    Enhanced,
    Auto,
}

/// Browser action types for automation.
#[derive(Deserialize, Serialize, Debug, Clone)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Action {
    /// Wait for a specified time or element.
    Wait {
        /// Milliseconds to wait.
        #[serde(skip_serializing_if = "Option::is_none")]
        milliseconds: Option<u32>,
        /// CSS selector to wait for.
        #[serde(skip_serializing_if = "Option::is_none")]
        selector: Option<String>,
    },
    /// Take a screenshot.
    Screenshot {
        #[serde(skip_serializing_if = "Option::is_none")]
        full_page: Option<bool>,
        #[serde(skip_serializing_if = "Option::is_none")]
        quality: Option<u8>,
        #[serde(skip_serializing_if = "Option::is_none")]
        viewport: Option<Viewport>,
        #[serde(skip_serializing_if = "Option::is_none")]
        selector: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        clip: Option<ScreenshotClip>,
        #[serde(skip_serializing_if = "Option::is_none")]
        format: Option<ScreenshotImageFormat>,
        #[serde(rename = "settleAnimations", skip_serializing_if = "Option::is_none")]
        settle_animations: Option<bool>,
    },
    /// Click an element.
    Click {
        /// CSS selector of the element to click.
        selector: String,
    },
    /// Write text to the focused input.
    Write {
        /// Text to write.
        text: String,
    },
    /// Press a keyboard key.
    Press {
        /// Key name to press.
        key: String,
    },
    /// Scroll the page.
    Scroll {
        /// Direction to scroll.
        direction: ScrollDirection,
        /// Optional selector to scroll within.
        #[serde(skip_serializing_if = "Option::is_none")]
        selector: Option<String>,
    },
    /// Trigger a scrape action.
    Scrape,
    /// Execute custom JavaScript.
    #[serde(rename = "executeJavascript")]
    ExecuteJavascript {
        /// JavaScript code to execute.
        script: String,
    },
    /// Generate a PDF.
    Pdf {
        #[serde(skip_serializing_if = "Option::is_none")]
        format: Option<PdfFormat>,
        #[serde(skip_serializing_if = "Option::is_none")]
        landscape: Option<bool>,
        #[serde(skip_serializing_if = "Option::is_none")]
        scale: Option<f32>,
    },
}

/// Scroll direction for scroll actions.
#[derive(Deserialize, Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum ScrollDirection {
    Up,
    Down,
}

/// PDF format options.
#[derive(Deserialize, Serialize, Clone, Copy, Debug, PartialEq, Eq)]
pub enum PdfFormat {
    A0,
    A1,
    A2,
    A3,
    A4,
    A5,
    A6,
    Letter,
    Legal,
    Tabloid,
    Ledger,
}

/// Webhook configuration for async operations.
#[serde_with::skip_serializing_none]
#[derive(Deserialize, Serialize, Debug, Default, Clone)]
#[serde(rename_all = "camelCase")]
pub struct WebhookConfig {
    /// URL to send webhook notifications to.
    pub url: String,
    /// Custom headers to include in webhook requests.
    pub headers: Option<HashMap<String, String>>,
    /// Custom metadata to include in webhook payloads.
    pub metadata: Option<HashMap<String, String>>,
    /// Event types to receive notifications for.
    pub events: Option<Vec<WebhookEvent>>,
}

impl From<String> for WebhookConfig {
    fn from(url: String) -> Self {
        Self {
            url,
            ..Default::default()
        }
    }
}

impl From<&str> for WebhookConfig {
    fn from(url: &str) -> Self {
        Self {
            url: url.to_string(),
            ..Default::default()
        }
    }
}

/// Webhook event types for crawl/batch operations.
#[derive(Deserialize, Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum WebhookEvent {
    Completed,
    Failed,
    Page,
    Started,
}

/// Agent-specific webhook event types.
#[derive(Deserialize, Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum AgentWebhookEvent {
    Started,
    Action,
    Completed,
    Failed,
    Cancelled,
}

/// Agent webhook configuration.
#[serde_with::skip_serializing_none]
#[derive(Deserialize, Serialize, Debug, Default, Clone)]
#[serde(rename_all = "camelCase")]
pub struct AgentWebhookConfig {
    /// URL to send webhook notifications to.
    pub url: String,
    /// Custom headers to include in webhook requests.
    pub headers: Option<HashMap<String, String>>,
    /// Custom metadata to include in webhook payloads.
    pub metadata: Option<HashMap<String, String>>,
    /// Event types to receive notifications for.
    pub events: Option<Vec<AgentWebhookEvent>>,
}

impl From<String> for AgentWebhookConfig {
    fn from(url: String) -> Self {
        Self {
            url,
            ..Default::default()
        }
    }
}

impl From<&str> for AgentWebhookConfig {
    fn from(url: &str) -> Self {
        Self {
            url: url.to_string(),
            ..Default::default()
        }
    }
}

/// A `<link rel="alternate">` entry reported in scrape metadata.
#[serde_with::skip_serializing_none]
#[derive(Deserialize, Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DocumentAlternateLink {
    /// Resolved absolute URL of the alternate document.
    pub href: String,
    pub hreflang: Option<String>,
    #[serde(rename = "type")]
    pub link_type: Option<String>,
    pub title: Option<String>,
}

/// A heading extracted from the page, in document order.
#[derive(Deserialize, Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DocumentHeading {
    /// Heading level (`1` for `h1` through `6` for `h6`).
    pub level: u8,
    pub text: String,
}

/// How the returned markdown was produced.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum MarkdownSource {
    /// Converted from the page HTML.
    HtmlConversion,
    /// Served directly as `text/markdown`.
    MarkdownDirect,
    /// A source this SDK release does not know about.
    ///
    /// Keeps the raw wire value so reserializing a document does not replace an
    /// unrecognized source with `"unknown"`.
    Unknown(String),
}

impl Serialize for MarkdownSource {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: Serializer,
    {
        match self {
            MarkdownSource::HtmlConversion => serializer.serialize_str("html-conversion"),
            MarkdownSource::MarkdownDirect => serializer.serialize_str("markdown-direct"),
            MarkdownSource::Unknown(source) => serializer.serialize_str(source),
        }
    }
}

impl<'de> Deserialize<'de> for MarkdownSource {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: Deserializer<'de>,
    {
        let source = String::deserialize(deserializer)?;
        Ok(match source.as_str() {
            "html-conversion" => MarkdownSource::HtmlConversion,
            "markdown-direct" => MarkdownSource::MarkdownDirect,
            _ => MarkdownSource::Unknown(source),
        })
    }
}

/// Document metadata returned from scrape operations.
#[serde_with::skip_serializing_none]
#[derive(Deserialize, Serialize, Debug, Default, Clone)]
#[serde(rename_all = "camelCase")]
pub struct DocumentMetadata {
    // Firecrawl specific
    #[serde(rename = "sourceURL")]
    pub source_url: Option<String>,
    /// URL reported by the selected scrape engine.
    pub url: Option<String>,
    pub status_code: Option<u16>,
    pub error: Option<String>,

    // Basic meta tags
    #[serde(default, deserialize_with = "deserialize_string_or_array")]
    pub title: Option<String>,
    #[serde(default, deserialize_with = "deserialize_string_or_array")]
    pub description: Option<String>,
    #[serde(default, deserialize_with = "deserialize_string_or_array")]
    pub language: Option<String>,
    #[serde(default, deserialize_with = "deserialize_string_or_array")]
    pub keywords: Option<String>,
    #[serde(default, deserialize_with = "deserialize_string_or_array")]
    pub robots: Option<String>,
    /// Resolved canonical URL from `<link rel="canonical">`.
    pub canonical_url: Option<String>,
    /// Author extracted from page metadata.
    pub author: Option<String>,
    /// `<link rel="alternate">` entries resolved to absolute URLs.
    pub alternates: Option<Vec<DocumentAlternateLink>>,
    /// Headings (`h1`–`h6`) extracted from the full page, in document order.
    pub headings: Option<Vec<DocumentHeading>>,
    /// Parsed `application/ld+json` blocks from the page.
    pub json_ld: Option<Vec<Value>>,
    /// How the returned markdown was produced.
    pub markdown_source: Option<MarkdownSource>,

    // OpenGraph namespace
    #[serde(default, deserialize_with = "deserialize_string_or_array")]
    pub og_title: Option<String>,
    #[serde(default, deserialize_with = "deserialize_string_or_array")]
    pub og_description: Option<String>,
    #[serde(default, deserialize_with = "deserialize_string_or_array")]
    pub og_url: Option<String>,
    #[serde(default, deserialize_with = "deserialize_string_or_array")]
    pub og_image: Option<String>,
    #[serde(default, deserialize_with = "deserialize_string_or_array")]
    pub og_audio: Option<String>,
    #[serde(default, deserialize_with = "deserialize_string_or_array")]
    pub og_determiner: Option<String>,
    #[serde(default, deserialize_with = "deserialize_string_or_array")]
    pub og_locale: Option<String>,
    pub og_locale_alternate: Option<Vec<String>>,
    #[serde(default, deserialize_with = "deserialize_string_or_array")]
    pub og_site_name: Option<String>,
    #[serde(default, deserialize_with = "deserialize_string_or_array")]
    pub og_video: Option<String>,

    // Article namespace
    #[serde(default, deserialize_with = "deserialize_string_or_array")]
    pub article_section: Option<String>,
    #[serde(default, deserialize_with = "deserialize_string_or_array")]
    pub article_tag: Option<String>,
    #[serde(default, deserialize_with = "deserialize_string_or_array")]
    pub published_time: Option<String>,
    #[serde(default, deserialize_with = "deserialize_string_or_array")]
    pub modified_time: Option<String>,

    // Dublin Core namespace
    #[serde(default, deserialize_with = "deserialize_string_or_array")]
    pub dcterms_keywords: Option<String>,
    #[serde(default, deserialize_with = "deserialize_string_or_array")]
    pub dc_description: Option<String>,
    #[serde(default, deserialize_with = "deserialize_string_or_array")]
    pub dc_subject: Option<String>,
    #[serde(default, deserialize_with = "deserialize_string_or_array")]
    pub dcterms_subject: Option<String>,
    #[serde(default, deserialize_with = "deserialize_string_or_array")]
    pub dcterms_audience: Option<String>,
    #[serde(default, deserialize_with = "deserialize_string_or_array")]
    pub dc_type: Option<String>,
    #[serde(default, deserialize_with = "deserialize_string_or_array")]
    pub dcterms_type: Option<String>,
    #[serde(default, deserialize_with = "deserialize_string_or_array")]
    pub dc_date: Option<String>,
    #[serde(default, deserialize_with = "deserialize_string_or_array")]
    pub dc_date_created: Option<String>,
    #[serde(default, deserialize_with = "deserialize_string_or_array")]
    pub dcterms_created: Option<String>,

    // Site metadata
    /// Favicon URL resolved from the page.
    pub favicon: Option<String>,

    // Response metadata
    #[serde(default, deserialize_with = "deserialize_string_or_array")]
    pub scrape_id: Option<String>,
    pub num_pages: Option<u32>,
    pub total_pages: Option<u32>,
    #[serde(default, deserialize_with = "deserialize_string_or_array")]
    pub content_type: Option<String>,
    #[serde(default, deserialize_with = "deserialize_string_or_array")]
    pub etag: Option<String>,
    #[serde(default, deserialize_with = "deserialize_string_or_array")]
    pub timezone: Option<String>,
    #[serde(default, deserialize_with = "deserialize_string_or_array")]
    pub proxy_used: Option<String>,
    #[serde(default, deserialize_with = "deserialize_string_or_array")]
    pub cache_state: Option<String>,
    #[serde(default, deserialize_with = "deserialize_string_or_array")]
    pub cached_at: Option<String>,
    pub credits_used: Option<u32>,
    /// Postprocessors that contributed to this result.
    pub postprocessors_used: Option<Vec<String>>,
    /// Identifier used to store the document in the index, when indexed.
    pub index_id: Option<String>,
    pub concurrency_limited: Option<bool>,
    /// Time spent queued for a concurrency slot, in milliseconds.
    pub concurrency_queue_duration_ms: Option<u64>,
    /// Whether the scrape returned a partial document after a timeout.
    pub partial: Option<bool>,
    /// Formats that timed out when the scrape returned a partial document.
    pub timed_out_formats: Option<Vec<String>>,
    /// The third-party provider that served an Exchange scrape. `None` for
    /// any other scrape.
    #[serde(default, deserialize_with = "deserialize_or_none")]
    pub provider: Option<ScrapeProvider>,
}

/// The third-party provider that served an Exchange scrape, what the access
/// cost in credits, and every provider tried for it in order.
#[serde_with::skip_serializing_none]
#[derive(Deserialize, Serialize, Debug, Default, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ScrapeProvider {
    /// The provider that returned the data.
    pub id: String,
    pub credits_cost: u32,
    pub steps: Vec<ScrapeProviderStep>,
}

/// One provider tried for an Exchange scrape.
#[serde_with::skip_serializing_none]
#[derive(Deserialize, Serialize, Debug, Default, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ScrapeProviderStep {
    pub provider: String,
    /// `matched`, `not_found` or `error`.
    pub status: String,
    pub credits_cost: Option<u32>,
}

/// Extracted attribute result.
#[serde_with::skip_serializing_none]
#[derive(Deserialize, Serialize, Debug, Default, Clone)]
pub struct AttributeResult {
    pub selector: String,
    pub attribute: String,
    pub values: Vec<String>,
}

/// A link extracted from a page along with its visible anchor text.
#[derive(Deserialize, Serialize, Debug, Default, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LinkWithText {
    /// Resolved link URL.
    pub url: String,
    /// Visible anchor text (may be empty for bare or icon-only links).
    pub text: String,
}

/// Encoding of a captured network response body.
#[derive(Deserialize, Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum NetworkEncoding {
    /// UTF-8 text body.
    Utf8,
    /// Base64-encoded binary body.
    Base64,
}

/// A captured HTTP network response from the `network` scrape format.
#[serde_with::skip_serializing_none]
#[derive(Deserialize, Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct NetworkResponse {
    /// Final URL of the captured response.
    pub url: String,
    /// HTTP status code.
    pub status: u16,
    /// Value of the `Content-Type` response header, if present.
    pub content_type: Option<String>,
    /// Response body encoded according to `encoding`.
    pub body: String,
    /// Encoding used for `body` (`utf8` or `base64`).
    pub encoding: NetworkEncoding,
}

/// Document returned from scrape operations.
#[serde_with::skip_serializing_none]
#[derive(Deserialize, Serialize, Debug, Default, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Document {
    /// Markdown content of the page.
    pub markdown: Option<String>,
    /// Filtered HTML content.
    pub html: Option<String>,
    /// Raw HTML content.
    pub raw_html: Option<String>,
    /// Structured JSON extraction result.
    pub json: Option<Value>,
    /// Structured JSON extracted via deterministic CSS `parse` rules.
    pub parsed: Option<Value>,
    /// AI-generated summary.
    pub summary: Option<String>,
    /// Document metadata.
    pub metadata: Option<DocumentMetadata>,
    /// Links found on the page.
    pub links: Option<Vec<String>>,
    /// Links with visible anchor text, present when `links` format is requested with `includeText: true`.
    pub links_with_text: Option<Vec<LinkWithText>>,
    /// Images found on the page.
    pub images: Option<Vec<String>>,
    /// Email addresses extracted from the page.
    pub emails: Option<Vec<String>>,
    /// Phone numbers extracted from the page.
    pub phone_numbers: Option<Vec<String>>,
    /// Screenshot URL or base64 data.
    pub screenshot: Option<String>,
    /// Audio download URL (signed GCS link for MP3).
    pub audio: Option<String>,
    /// Video download URL (signed GCS link).
    pub video: Option<String>,
    /// Extracted attributes.
    pub attributes: Option<Vec<AttributeResult>>,
    /// Action results.
    pub actions: Option<HashMap<String, Value>>,
    /// Captured HTTP network responses, present when the `network` format is requested.
    pub network: Option<Vec<NetworkResponse>>,
    /// Answer generated by the question or deprecated query format.
    pub answer: Option<String>,
    /// Highlights generated by the highlights format.
    pub highlights: Option<String>,
    /// Warning message.
    pub warning: Option<String>,
    /// Change tracking data.
    pub change_tracking: Option<Value>,
    /// Branding analysis.
    pub branding: Option<Value>,
    /// Product extraction result.
    pub product: Option<Product>,
    /// Menu extraction result.
    pub menu: Option<Menu>,
    /// Physical PDF page markdown, present only when `parsers[].pages` is true.
    pub pages: Option<Vec<PdfPage>>,
    /// Typed PDF layout blocks, present only when `parsers[].blocks` is true.
    pub blocks: Option<Vec<PdfPageBlocks>>,
    /// Alexandria domain tools discovered and matched for this document.
    pub tools: Option<Vec<DiscoveredTool>>,
}

/// Physical markdown for a single PDF page.
#[serde_with::skip_serializing_none]
#[derive(Deserialize, Serialize, Debug, Default, Clone)]
#[serde(rename_all = "camelCase")]
pub struct PdfPage {
    pub page_number: u32,
    pub markdown: String,
}

/// Layout and OCR confidence scores for a PDF block.
#[serde_with::skip_serializing_none]
#[derive(Deserialize, Serialize, Debug, Default, Clone)]
#[serde(rename_all = "camelCase")]
pub struct PdfBlockConfidence {
    pub layout: Option<f64>,
    pub ocr: Option<f64>,
}

/// A typed PDF layout block (bounding box, type, reading order).
#[serde_with::skip_serializing_none]
#[derive(Deserialize, Serialize, Debug, Default, Clone)]
#[serde(rename_all = "camelCase")]
pub struct PdfBlockItem {
    pub id: String,
    #[serde(rename = "type")]
    pub block_type: String,
    pub label: Option<String>,
    pub bbox: Option<[f64; 4]>,
    pub content: String,
    pub markdown_span: Option<[i64; 2]>,
    pub reading_order: i64,
    pub source: Option<String>,
    pub confidence: PdfBlockConfidence,
}

/// Typed layout blocks for a single PDF page.
#[serde_with::skip_serializing_none]
#[derive(Deserialize, Serialize, Debug, Default, Clone)]
#[serde(rename_all = "camelCase")]
pub struct PdfPageBlocks {
    pub page_number: u32,
    pub width: Option<f64>,
    pub height: Option<f64>,
    pub status: String,
    pub items: Vec<PdfBlockItem>,
}

/// Product extraction result for a page.
#[serde_with::skip_serializing_none]
#[derive(Deserialize, Serialize, Debug, Default, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Product {
    /// Product title.
    pub title: String,
    /// Brand name.
    pub brand: Option<String>,
    /// Product category.
    pub category: Option<String>,
    /// Product URL.
    pub url: String,
    /// Product description.
    pub description: Option<String>,
    /// Product variants.
    #[serde(default)]
    pub variants: Vec<ProductVariant>,
}

/// An image associated with a product.
#[serde_with::skip_serializing_none]
#[derive(Deserialize, Serialize, Debug, Default, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ProductImage {
    /// Image URL.
    pub url: String,
    /// Alternative text for the image.
    pub alt: Option<String>,
}

/// Price information for a product.
#[serde_with::skip_serializing_none]
#[derive(Deserialize, Serialize, Debug, Default, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ProductPrice {
    /// Numeric price amount.
    pub amount: f64,
    /// Currency code.
    pub currency: Option<String>,
    /// Human-readable formatted price.
    pub formatted: Option<String>,
}

/// Availability information for a product.
#[serde_with::skip_serializing_none]
#[derive(Deserialize, Serialize, Debug, Default, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ProductAvailability {
    /// Whether the product is in stock; `None` when the page does not state it.
    #[serde(rename = "inStock", default)]
    #[serialize_always]
    pub in_stock: Option<bool>,
    /// Human-readable availability text.
    pub text: Option<String>,
}

/// A variant of a product.
#[serde_with::skip_serializing_none]
#[derive(Deserialize, Serialize, Debug, Default, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ProductVariant {
    /// Variant identifier.
    pub id: Option<String>,
    /// Stock keeping unit.
    pub sku: Option<String>,
    /// Global Trade Item Number (UPC, EAN, ISBN).
    pub gtin: Option<String>,
    /// Manufacturer part number.
    pub mpn: Option<String>,
    /// Item condition: `new`, `used`, `refurbished` or `damaged`. Kept as a string so new values still parse.
    pub condition: Option<String>,
    /// Variant title.
    pub title: Option<String>,
    /// Variant option values (e.g. size, color).
    pub values: Option<HashMap<String, serde_json::Value>>,
    /// Variant price.
    pub price: Option<ProductPrice>,
    /// Sale information, present when the variant is discounted.
    pub sale: Option<ProductSale>,
    /// Variant availability information (always present).
    pub availability: ProductAvailability,
    /// Variant images.
    pub images: Option<Vec<ProductImage>>,
}

/// Sale information for a product variant.
#[serde_with::skip_serializing_none]
#[derive(Deserialize, Serialize, Debug, Default, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ProductSale {
    /// Original price before the discount.
    pub original_price: ProductPrice,
}

/// Menu extraction result for a page.
#[serde_with::skip_serializing_none]
#[derive(Deserialize, Serialize, Debug, Default, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Menu {
    /// Whether the page was identified as a menu.
    pub is_menu: bool,
    /// Confidence score for the menu classification.
    pub confidence: f64,
    /// Currency code for the menu prices.
    pub currency: Option<String>,
    /// Source URL of the menu.
    pub source_url: String,
    /// Merchant information.
    pub merchant: MenuMerchant,
    /// Menu sections.
    #[serde(default)]
    pub sections: Vec<MenuSection>,
}

/// Merchant information for a menu.
#[serde_with::skip_serializing_none]
#[derive(Deserialize, Serialize, Debug, Default, Clone)]
#[serde(rename_all = "camelCase")]
pub struct MenuMerchant {
    /// Merchant name.
    pub name: String,
    /// Merchant type.
    #[serde(rename = "type")]
    pub merchant_type: Option<String>,
    /// Merchant location (arbitrary shape).
    pub location: Option<Value>,
}

/// A section of a menu.
#[serde_with::skip_serializing_none]
#[derive(Deserialize, Serialize, Debug, Default, Clone)]
#[serde(rename_all = "camelCase")]
pub struct MenuSection {
    /// Section identifier.
    pub id: String,
    /// Section name.
    pub name: String,
    /// Section description.
    pub description: Option<String>,
    /// Items in the section.
    #[serde(default)]
    pub items: Vec<MenuItem>,
}

/// An item on a menu.
#[serde_with::skip_serializing_none]
#[derive(Deserialize, Serialize, Debug, Default, Clone)]
#[serde(rename_all = "camelCase")]
pub struct MenuItem {
    /// Item identifier.
    pub id: String,
    /// Item name.
    pub name: String,
    /// Item description.
    pub description: Option<String>,
    /// Item images.
    #[serde(default)]
    pub images: Vec<MenuImage>,
    /// Item price.
    pub price: Option<MenuPrice>,
    /// Item availability information.
    pub availability: MenuAvailability,
    /// Dietary tags.
    #[serde(default)]
    pub dietary: Vec<String>,
    /// Calorie count.
    pub calories: Option<f64>,
    /// Option groups (arbitrary shape).
    #[serde(default)]
    pub option_groups: Vec<Value>,
    /// Item identifiers.
    #[serde(default)]
    pub identifiers: MenuItemIdentifiers,
    /// Item URL.
    pub url: Option<String>,
    /// Source URL of the item.
    pub source_url: String,
}

/// An image associated with a menu item.
#[serde_with::skip_serializing_none]
#[derive(Deserialize, Serialize, Debug, Default, Clone)]
#[serde(rename_all = "camelCase")]
pub struct MenuImage {
    /// Image URL.
    pub url: String,
    /// Alternative text for the image.
    pub alt: Option<String>,
}

/// Price information for a menu item.
#[serde_with::skip_serializing_none]
#[derive(Deserialize, Serialize, Debug, Default, Clone)]
#[serde(rename_all = "camelCase")]
pub struct MenuPrice {
    /// Numeric price amount.
    pub amount: f64,
    /// Currency code.
    pub currency: Option<String>,
    /// Human-readable formatted price.
    pub formatted: Option<String>,
}

/// Availability information for a menu item.
#[serde_with::skip_serializing_none]
#[derive(Deserialize, Serialize, Debug, Default, Clone)]
#[serde(rename_all = "camelCase")]
pub struct MenuAvailability {
    /// Whether the item is in stock.
    #[serde(rename = "inStock")]
    pub in_stock: bool,
    /// Human-readable availability text.
    pub text: Option<String>,
}

/// Identifiers for a menu item.
#[serde_with::skip_serializing_none]
#[derive(Deserialize, Serialize, Debug, Default, Clone)]
#[serde(rename_all = "camelCase")]
pub struct MenuItemIdentifiers {
    /// Merchant-specific item identifier.
    pub merchant_item_id: Option<String>,
}

/// Job status types for crawl and batch operations.
#[derive(Deserialize, Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum JobStatus {
    Scraping,
    Completed,
    Failed,
    Cancelled,
}

/// Sitemap handling mode.
#[derive(Deserialize, Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum SitemapMode {
    /// Skip sitemap entirely.
    Skip,
    /// Include sitemap links alongside discovered links.
    Include,
    /// Only use links from the sitemap.
    Only,
}

/// Agent model types.
#[derive(Deserialize, Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum AgentModel {
    /// Deprecated: the server runs spark-2 for this value.
    #[serde(rename = "spark-1-pro")]
    Spark1Pro,
    /// Deprecated: the server runs spark-2 for this value.
    #[serde(rename = "spark-1-mini")]
    Spark1Mini,
    #[serde(rename = "spark-2")]
    Spark2,
    /// A model this SDK release does not know about.
    ///
    /// Read-only catch-all: the server ships models without an SDK release, so
    /// an exhaustive enum would fail the whole `AgentStatusResponse` parse — and
    /// therefore the status wait loop — the first time an unrecognized name came
    /// back. Do not send this variant in a request; it serializes to `"unknown"`,
    /// which the API rejects.
    #[serde(other)]
    Unknown,
}

/// Agent reasoning effort. Every level runs spark-2; the effort sets the
/// reasoning budget inside it.
#[derive(Deserialize, Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum AgentEffort {
    Low,
    Medium,
    High,
    /// An effort level this SDK release does not know about.
    ///
    /// Read-only catch-all, same rationale as `AgentModel::Unknown`: the
    /// server ships effort levels without an SDK release, and an exhaustive
    /// enum would fail the whole `AgentStatusResponse` parse — and therefore
    /// the status wait loop — the first time an unrecognized value came back.
    /// Do not send this variant in a request; it serializes to `"unknown"`,
    /// which the API rejects.
    #[serde(other)]
    Unknown,
}

/// Agent conversation mode. The server defaults to `Extract`.
#[derive(Deserialize, Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum AgentMode {
    Extract,
    /// Answers in `AgentStatusResponse::message` instead of `data`.
    Chat,
    /// Read-only catch-all, same rationale as `AgentModel::Unknown`. Do not
    /// send it in a request.
    #[serde(other)]
    Unknown,
}

/// What the agent does when a provider needs data terms the team has not
/// accepted. Gated providers are never called in either mode.
#[derive(Deserialize, Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum AgentOnTermsRequired {
    /// Answer without the gated providers and list them in
    /// `AgentExchangeSummary::skipped_providers`. The server default.
    Skip,
    /// Also end the turn with a `terms` pending approval.
    Ask,
    /// Read-only catch-all, same rationale as `AgentModel::Unknown`. Do not
    /// send it in a request.
    #[serde(other)]
    Unknown,
}

/// Exchange (Alexandria data provider) settings for an agent run, forwarded
/// as-is: the server owns every default and limit. On a follow-up turn,
/// omitting it inherits the previous turn's settings.
#[serde_with::skip_serializing_none]
#[derive(Deserialize, Serialize, Debug, Default, Clone)]
#[serde(rename_all = "camelCase")]
pub struct AgentExchangeOptions {
    /// Defaults to true server-side once exchange options are sent.
    pub enabled: Option<bool>,
    /// Provider slugs to pin, at most 5. Omitted or empty allows every
    /// provider the team can use.
    pub toolkits: Option<Vec<String>>,
    /// Maximum provider calls per turn, 1 to 30.
    pub max_calls: Option<u32>,
    /// End the turn with a pending approval before any paid provider call.
    /// Requires `AgentMode::Chat` on every turn of the thread.
    pub require_approval: Option<bool>,
    /// Answers the previous turn's pending approval. Requires a thread id.
    pub approve: Option<AgentExchangeApprove>,
    /// Refuses the previous turn's pending approval. Requires a thread id.
    pub decline: Option<AgentExchangeDecline>,
    pub on_terms_required: Option<AgentOnTermsRequired>,
}

/// Approves a pending approval. A `terms` approval is accepted as a whole, so
/// `call_ids` and `always` are ignored on it.
#[serde_with::skip_serializing_none]
#[derive(Deserialize, Serialize, Debug, Default, Clone)]
#[serde(rename_all = "camelCase")]
pub struct AgentExchangeApprove {
    pub approval_id: String,
    /// Calls to allow. Omitted allows every pending call.
    pub call_ids: Option<Vec<String>>,
    /// Also stop requiring approval for the rest of the thread.
    pub always: Option<bool>,
}

/// Declines a pending approval.
#[derive(Deserialize, Serialize, Debug, Default, Clone)]
#[serde(rename_all = "camelCase")]
pub struct AgentExchangeDecline {
    pub approval_id: String,
}

/// Search source types.
#[derive(Deserialize, Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum SearchSource {
    Web,
    News,
    Images,
    Alexandria,
    Skills,
}

/// Search category types.
#[derive(Deserialize, Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum SearchCategory {
    /// Removed. Use `Client::developer_search` for GitHub issues, pull requests
    /// and READMEs.
    Github,
    Research,
    Pdf,
}

/// Web search result.
#[serde_with::skip_serializing_none]
#[derive(Deserialize, Serialize, Debug, Default, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SearchResultWeb {
    pub url: String,
    pub title: Option<String>,
    pub description: Option<String>,
    pub category: Option<String>,
}

/// News search result.
#[serde_with::skip_serializing_none]
#[derive(Deserialize, Serialize, Debug, Default, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SearchResultNews {
    pub title: Option<String>,
    pub url: Option<String>,
    pub snippet: Option<String>,
    pub date: Option<String>,
    pub image_url: Option<String>,
    pub position: Option<u32>,
    pub category: Option<String>,
}

/// Image search result.
#[serde_with::skip_serializing_none]
#[derive(Deserialize, Serialize, Debug, Default, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SearchResultImage {
    pub title: Option<String>,
    pub image_url: Option<String>,
    pub image_width: Option<u32>,
    pub image_height: Option<u32>,
    pub url: Option<String>,
    pub position: Option<u32>,
}

/// Crawl error information.
#[serde_with::skip_serializing_none]
#[derive(Deserialize, Serialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct CrawlError {
    pub id: String,
    pub timestamp: Option<String>,
    pub url: String,
    pub code: Option<String>,
    pub error: String,
}

/// Crawl errors response.
#[serde_with::skip_serializing_none]
#[derive(Deserialize, Serialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct CrawlErrorsResponse {
    pub errors: Vec<CrawlError>,
    #[serde(rename = "robotsBlocked")]
    pub robots_blocked: Vec<String>,
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn test_agent_model_round_trips_every_known_model() {
        for (name, expected) in [
            ("spark-2", AgentModel::Spark2),
            ("spark-1-pro", AgentModel::Spark1Pro),
            ("spark-1-mini", AgentModel::Spark1Mini),
        ] {
            let parsed: AgentModel = serde_json::from_str(&format!("\"{name}\""))
                .unwrap_or_else(|e| panic!("{name} should deserialize: {e}"));
            assert_eq!(parsed, expected);
            assert_eq!(
                serde_json::to_string(&expected).unwrap(),
                format!("\"{name}\"")
            );
        }
    }

    #[test]
    fn test_agent_model_unknown_degrades_instead_of_failing_the_parse() {
        // /v2/agent/:id always returns `model`. A model the server ships before
        // this SDK knows about must not take down status polling.
        let parsed: AgentModel = serde_json::from_str("\"spark-9-unreleased\"")
            .expect("unknown model should deserialize");
        assert_eq!(parsed, AgentModel::Unknown);
    }

    #[test]
    fn test_agent_effort_unknown_degrades_instead_of_failing_the_parse() {
        // Same as the model catch-all: an effort level the server ships before
        // this SDK knows about must not take down status polling.
        let parsed: AgentEffort =
            serde_json::from_str("\"extreme\"").expect("unknown effort should deserialize");
        assert_eq!(parsed, AgentEffort::Unknown);
        for (name, expected) in [
            ("low", AgentEffort::Low),
            ("medium", AgentEffort::Medium),
            ("high", AgentEffort::High),
        ] {
            let parsed: AgentEffort = serde_json::from_str(&format!("\"{name}\""))
                .unwrap_or_else(|e| panic!("{name} should deserialize: {e}"));
            assert_eq!(parsed, expected);
        }
    }

    #[test]
    fn test_full_document_with_array_metadata() {
        let json = json!({
            "markdown": "# Hello",
            "video": "https://storage.googleapis.com/firecrawl/video.mp4",
            "metadata": {
                "sourceURL": "https://example.com",
                "statusCode": 200,
                "title": "Example Page",
                "description": ["A great page", "with multiple descriptions"],
                "robots": ["index", "follow"],
                "ogImage": ["https://img.jpg"],
                "language": "en",
                "keywords": ["rust", "sdk", "firecrawl"]
            }
        });
        let doc: Document = serde_json::from_value(json).unwrap();
        assert_eq!(doc.markdown, Some("# Hello".to_string()));
        assert_eq!(
            doc.video,
            Some("https://storage.googleapis.com/firecrawl/video.mp4".to_string())
        );
        let meta = doc.metadata.unwrap();
        assert_eq!(meta.title, Some("Example Page".to_string()));
        assert_eq!(
            meta.description,
            Some("A great page, with multiple descriptions".to_string())
        );
        assert_eq!(meta.robots, Some("index, follow".to_string()));
        assert_eq!(meta.og_image, Some("https://img.jpg".to_string()));
        assert_eq!(meta.language, Some("en".to_string()));
        assert_eq!(meta.keywords, Some("rust, sdk, firecrawl".to_string()));
    }

    #[test]
    fn test_document_metadata_provider() {
        let json = json!({
            "metadata": {
                "sourceURL": "https://profiles.example/in/example-person",
                "statusCode": 200,
                "provider": {
                    "id": "globex",
                    "creditsCost": 30,
                    "steps": [
                        { "provider": "acme", "status": "not_found", "creditsCost": 10 },
                        { "provider": "globex", "status": "matched", "creditsCost": 20 },
                        { "provider": "initech", "status": "error" }
                    ]
                }
            }
        });
        let doc: Document = serde_json::from_value(json).unwrap();
        let provider = doc.metadata.unwrap().provider.unwrap();
        assert_eq!(provider.id, "globex");
        assert_eq!(provider.credits_cost, 30);
        assert_eq!(
            provider.steps,
            vec![
                ScrapeProviderStep {
                    provider: "acme".to_string(),
                    status: "not_found".to_string(),
                    credits_cost: Some(10),
                },
                ScrapeProviderStep {
                    provider: "globex".to_string(),
                    status: "matched".to_string(),
                    credits_cost: Some(20),
                },
                ScrapeProviderStep {
                    provider: "initech".to_string(),
                    status: "error".to_string(),
                    credits_cost: None,
                },
            ]
        );
    }

    #[test]
    fn test_document_metadata_provider_absent_or_other_shape() {
        for metadata in [
            json!({ "statusCode": 200 }),
            json!({ "statusCode": 200, "provider": "Example Provider" }),
            json!({ "statusCode": 200, "provider": ["a", "b"] }),
        ] {
            let doc: Document = serde_json::from_value(json!({ "metadata": metadata })).unwrap();
            let meta = doc.metadata.unwrap();
            assert_eq!(meta.status_code, Some(200));
            assert_eq!(meta.provider, None);
        }
    }

    #[test]
    fn test_format_menu_round_trip() {
        let format = Format::Menu;
        let serialized = serde_json::to_value(&format).unwrap();
        assert_eq!(serialized, json!("menu"));
        let deserialized: Format = serde_json::from_value(json!("menu")).unwrap();
        assert_eq!(deserialized, Format::Menu);
    }

    #[test]
    fn test_document_with_menu() {
        let json = json!({
            "menu": {
                "isMenu": true,
                "confidence": 0.95,
                "currency": "USD",
                "sourceUrl": "https://example.com/menu",
                "merchant": {
                    "name": "Test Diner",
                    "type": "restaurant",
                    "location": { "city": "Springfield" }
                },
                "sections": [
                    {
                        "id": "s1",
                        "name": "Mains",
                        "items": [
                            {
                                "id": "i1",
                                "name": "Burger",
                                "images": [{ "url": "https://example.com/burger.jpg" }],
                                "price": { "amount": 12.5, "currency": "USD", "formatted": "$12.50" },
                                "availability": { "inStock": true },
                                "dietary": ["vegetarian"],
                                "optionGroups": [],
                                "identifiers": { "merchantItemId": "abc123" },
                                "sourceUrl": "https://example.com/menu#i1"
                            }
                        ]
                    }
                ]
            }
        });
        let doc: Document = serde_json::from_value(json).unwrap();
        let menu = doc.menu.as_ref().expect("menu should be present");
        assert!(menu.is_menu);
        assert_eq!(menu.confidence, 0.95);
        assert_eq!(menu.currency, Some("USD".to_string()));
        assert_eq!(menu.source_url, "https://example.com/menu");
        assert_eq!(menu.merchant.name, "Test Diner");
        assert_eq!(menu.merchant.merchant_type, Some("restaurant".to_string()));
        assert_eq!(menu.sections.len(), 1);
        let section = &menu.sections[0];
        assert_eq!(section.name, "Mains");
        assert_eq!(section.items.len(), 1);
        let item = &section.items[0];
        assert_eq!(item.name, "Burger");
        assert!(item.availability.in_stock);
        assert_eq!(item.dietary, vec!["vegetarian".to_string()]);
        assert_eq!(
            item.identifiers.merchant_item_id,
            Some("abc123".to_string())
        );
        let price = item.price.as_ref().unwrap();
        assert_eq!(price.amount, 12.5);

        // Round-trip back to JSON and ensure camelCase field names are preserved.
        let reserialized = serde_json::to_value(&doc).unwrap();
        let item_json = &reserialized["menu"]["sections"][0]["items"][0];
        assert_eq!(item_json["sourceUrl"], "https://example.com/menu#i1");
        assert_eq!(item_json["availability"]["inStock"], true);
        assert_eq!(item_json["identifiers"]["merchantItemId"], "abc123");
    }

    #[test]
    fn test_product_availability_in_stock() {
        for (availability, expected) in [
            (json!({ "inStock": true, "text": "In stock" }), Some(true)),
            (json!({ "inStock": false, "text": "Sold out" }), Some(false)),
            (json!({ "inStock": null }), None),
            (json!({ "text": "Call for availability" }), None),
        ] {
            let json = json!({
                "product": {
                    "title": "Widget",
                    "url": "https://example.com/widget",
                    "variants": [{ "title": "Default", "availability": availability }]
                }
            });
            let doc: Document = serde_json::from_value(json).unwrap();
            let product = doc.product.expect("product should be present");
            assert_eq!(product.variants[0].availability.in_stock, expected);
        }
    }

    #[test]
    fn test_product_availability_serializes_in_stock_key() {
        for (in_stock, expected) in [
            (None, serde_json::Value::Null),
            (Some(true), json!(true)),
            (Some(false), json!(false)),
        ] {
            let availability = ProductAvailability {
                in_stock,
                text: None,
            };
            let value = serde_json::to_value(&availability).unwrap();
            let object = value.as_object().unwrap();
            assert!(object.contains_key("inStock"));
            assert_eq!(object["inStock"], expected);
            assert!(!object.contains_key("text"));
        }
    }

    #[test]
    fn test_product_variant_identifiers_round_trip() {
        let fixture = json!({
            "sku": "SKU-1",
            "gtin": "00012345678905",
            "mpn": "MPN-1",
            "condition": "refurbished",
            "availability": { "inStock": null }
        });
        let variant: ProductVariant = serde_json::from_value(fixture.clone()).unwrap();
        assert_eq!(variant.gtin.as_deref(), Some("00012345678905"));
        assert_eq!(variant.mpn.as_deref(), Some("MPN-1"));
        assert_eq!(variant.condition.as_deref(), Some("refurbished"));
        assert_eq!(variant.availability.in_stock, None);
        assert_eq!(serde_json::to_value(&variant).unwrap(), fixture);

        let bare: ProductVariant =
            serde_json::from_value(json!({ "availability": { "inStock": true } })).unwrap();
        let bare_json = serde_json::to_value(&bare).unwrap();
        for key in ["gtin", "mpn", "condition"] {
            assert!(!bare_json.as_object().unwrap().contains_key(key));
        }

        let unknown: ProductVariant = serde_json::from_value(
            json!({ "condition": "open-box", "availability": { "inStock": false } }),
        )
        .unwrap();
        assert_eq!(unknown.condition.as_deref(), Some("open-box"));
    }

    #[test]
    fn test_document_with_blocks() {
        let json = json!({
            "markdown": "# Annual Report 2025",
            "blocks": [{
                "pageNumber": 1,
                "width": 1700.0,
                "height": 2200.0,
                "status": "ok",
                "items": [{
                    "id": "p1.b0",
                    "type": "title",
                    "label": "doc_title",
                    "bbox": [0.118, 0.054, 0.882, 0.092],
                    "content": "# Annual Report 2025",
                    "markdownSpan": [0, 21],
                    "readingOrder": 0,
                    "source": "native_text",
                    "confidence": { "layout": 0.97, "ocr": null }
                }]
            }]
        });
        let doc: Document = serde_json::from_value(json).unwrap();
        let pages = doc.blocks.expect("blocks should be present");
        assert_eq!(pages.len(), 1);
        assert_eq!(pages[0].page_number, 1);
        assert_eq!(pages[0].status, "ok");
        assert_eq!(pages[0].items[0].id, "p1.b0");
        assert_eq!(pages[0].items[0].block_type, "title");
        assert_eq!(pages[0].items[0].reading_order, 0);
        assert_eq!(pages[0].items[0].confidence.layout, Some(0.97));
        assert_eq!(pages[0].items[0].confidence.ocr, None);
    }

    #[test]
    fn test_document_with_pages() {
        let json = json!({
            "markdown": "# Annual Report 2025",
            "pages": [
                { "pageNumber": 1, "markdown": "# Cover" },
                { "pageNumber": 2, "markdown": "## Intro" }
            ]
        });
        let doc: Document = serde_json::from_value(json).unwrap();
        let pages = doc.pages.expect("pages should be present");
        assert_eq!(pages.len(), 2);
        assert_eq!(pages[0].page_number, 1);
        assert_eq!(pages[0].markdown, "# Cover");
        assert_eq!(pages[1].page_number, 2);
        assert_eq!(pages[1].markdown, "## Intro");
    }

    #[test]
    fn test_format_emails_phone_numbers_and_links_round_trip() {
        for (format, expected) in [
            (Format::Emails, json!("emails")),
            (Format::PhoneNumbers, json!("phoneNumbers")),
            (Format::Links, json!("links")),
            (
                Format::LinksWithOptions(LinksFormatOptions {
                    include_text: Some(true),
                }),
                json!({ "type": "links", "includeText": true }),
            ),
            (
                Format::LinksWithOptions(LinksFormatOptions {
                    include_text: Some(false),
                }),
                json!({ "type": "links", "includeText": false }),
            ),
            (
                Format::LinksWithOptions(LinksFormatOptions { include_text: None }),
                json!({ "type": "links" }),
            ),
        ] {
            let serialized = serde_json::to_value(&format).unwrap();
            assert_eq!(serialized, expected);
            let deserialized: Format = serde_json::from_value(serialized).unwrap();
            assert_eq!(deserialized, format);
        }
    }

    #[test]
    fn test_format_network_round_trip() {
        let format = Format::Network(NetworkFormatOptions {
            urls: vec![
                "https://api.example.com/v1/*".to_string(),
                "*://cdn.example.com/data/*.json".to_string(),
            ],
        });

        let serialized = serde_json::to_value(&format).unwrap();
        assert_eq!(
            serialized,
            json!({
                "type": "network",
                "urls": [
                    "https://api.example.com/v1/*",
                    "*://cdn.example.com/data/*.json"
                ]
            })
        );

        let deserialized: Format = serde_json::from_value(serialized).unwrap();
        assert_eq!(deserialized, format);

        // Empty list, >10 patterns, malformed globs, whitespace, control chars, and >2048 chars fail.
        let eleven_urls: Vec<String> = (0..11)
            .map(|i| format!("https://api.example.com/v{i}/*"))
            .collect();
        let oversized = format!("https://example.com/{}", "a".repeat(2040));
        let invalid_cases: Vec<Vec<String>> = vec![
            vec![],
            eleven_urls,
            vec!["".to_string()],
            vec!["https://".to_string()],
            vec!["ftp://example.com/*".to_string()],
            vec!["example.com/*".to_string()],
            vec!["https://example.com/a b".to_string()],
            vec!["https://example.com/a\x00b".to_string()],
            vec!["https://example.com/a\u{0085}b".to_string()],
            vec![oversized],
        ];
        for urls in invalid_cases {
            let opts = NetworkFormatOptions { urls: urls.clone() };
            assert!(
                serde_json::to_value(&opts).is_err(),
                "expected NetworkFormatOptions serialize error for {urls:?}"
            );
            assert!(
                serde_json::from_value::<Format>(json!({ "type": "network", "urls": urls }))
                    .is_err(),
                "expected Format::Network deserialize error for {urls:?}"
            );
        }

        // Empty parse rules are rejected on both serialize and deserialize.
        let empty_parse = ParseFormatOptions {
            rules: ParseRules::new(),
        };
        assert!(serde_json::to_value(&empty_parse).is_err());
        assert!(serde_json::from_value::<Format>(json!({ "type": "parse", "rules": {} })).is_err());
    }

    #[test]
    fn test_format_parse_round_trip() {
        let mut product_rules = ParseRules::new();
        product_rules.insert("name".to_string(), ".title".into());
        product_rules.insert("price".to_string(), ".price".into());
        product_rules.insert(
            "url".to_string(),
            ParseRuleObject {
                selector: "a".to_string(),
                rule_type: None,
                output: Some(ParseRuleOutput::Attribute("href".to_string())),
            }
            .into(),
        );

        let mut rules = ParseRules::new();
        rules.insert("heading".to_string(), "h1".into());
        rules.insert("heroImage".to_string(), "img.hero@src".into());
        rules.insert(
            "bodyHtml".to_string(),
            ParseRuleObject {
                selector: "article".to_string(),
                rule_type: Some(ParseRuleType::Item),
                output: Some(ParseRuleOutput::Html),
            }
            .into(),
        );
        rules.insert(
            "tags".to_string(),
            ParseRuleObject {
                selector: ".tag".to_string(),
                rule_type: Some(ParseRuleType::List),
                output: Some(ParseRuleOutput::Text),
            }
            .into(),
        );
        rules.insert(
            "products".to_string(),
            ParseRuleObject {
                selector: ".product-card".to_string(),
                rule_type: Some(ParseRuleType::List),
                output: Some(ParseRuleOutput::Nested(product_rules)),
            }
            .into(),
        );

        let format = Format::Parse(ParseFormatOptions { rules });
        let serialized = serde_json::to_value(&format).unwrap();
        assert_eq!(
            serialized,
            json!({
                "type": "parse",
                "rules": {
                    "heading": "h1",
                    "heroImage": "img.hero@src",
                    "bodyHtml": {
                        "selector": "article",
                        "type": "item",
                        "output": "html"
                    },
                    "tags": {
                        "selector": ".tag",
                        "type": "list",
                        "output": "text"
                    },
                    "products": {
                        "selector": ".product-card",
                        "type": "list",
                        "output": {
                            "name": ".title",
                            "price": ".price",
                            "url": {
                                "selector": "a",
                                "output": "@href"
                            }
                        }
                    }
                }
            })
        );

        let deserialized: Format = serde_json::from_value(serialized).unwrap();
        assert_eq!(deserialized, format);
    }

    #[test]
    fn test_parse_rule_output_attribute_prefix_and_validation() {
        // Leading '@' in Attribute is not doubled.
        let prefixed = ParseRuleOutput::Attribute("@data-id".to_string());
        assert_eq!(serde_json::to_value(&prefixed).unwrap(), json!("@data-id"));
        let decoded: ParseRuleOutput = serde_json::from_value(json!("@data-id")).unwrap();
        assert_eq!(decoded, ParseRuleOutput::Attribute("data-id".to_string()));

        // Invalid output strings and non-string/object values are rejected on deserialize.
        for bad in [
            json!("@"),
            json!("@@href"),
            json!("@1invalid"),
            json!("markdown"),
            json!("href"),
            json!(123),
        ] {
            assert!(
                serde_json::from_value::<ParseRuleOutput>(bad.clone()).is_err(),
                "expected deserialize error for {bad}"
            );
        }

        // Empty or invalid attribute names are rejected on serialize.
        for bad_attr in ["", "@", "@@href", "1invalid", "bad attr"] {
            assert!(
                serde_json::to_value(ParseRuleOutput::Attribute(bad_attr.to_string())).is_err(),
                "expected serialize error for Attribute({bad_attr:?})"
            );
        }

        // Wrong object `type` tags are rejected by format option types.
        assert!(serde_json::from_value::<LinksFormatOptions>(json!({ "type": "other" })).is_err());
        assert!(serde_json::from_value::<NetworkFormatOptions>(
            json!({ "type": "other", "urls": ["https://example.com/*"] })
        )
        .is_err());
        assert!(serde_json::from_value::<ParseFormatOptions>(
            json!({ "type": "other", "rules": { "title": "h1" } })
        )
        .is_err());
    }

    #[test]
    fn test_document_with_network_contacts_links_with_text_and_parsed() {
        let fixture = json!({
            "links": ["https://example.com/about", "https://example.com/pricing"],
            "linksWithText": [
                { "url": "https://example.com/about", "text": "About Us" },
                { "url": "https://example.com/pricing", "text": "" }
            ],
            "emails": ["hello@example.com", "sales@example.com"],
            "phoneNumbers": ["+1-555-0100"],
            "parsed": {
                "title": "Example Store",
                "subtitle": null,
                "products": [
                    { "name": "Widget", "price": "$9.99" }
                ]
            },
            "network": [
                {
                    "url": "https://api.example.com/v1/items",
                    "status": 200,
                    "contentType": "application/json; charset=utf-8",
                    "body": "{\"items\":[1,2]}",
                    "encoding": "utf8"
                },
                {
                    "url": "https://cdn.example.com/blob.bin",
                    "status": 200,
                    "body": "AAECAw==",
                    "encoding": "base64"
                }
            ]
        });

        let doc: Document = serde_json::from_value(fixture.clone()).unwrap();
        assert_eq!(
            doc.links_with_text,
            Some(vec![
                LinkWithText {
                    url: "https://example.com/about".to_string(),
                    text: "About Us".to_string(),
                },
                LinkWithText {
                    url: "https://example.com/pricing".to_string(),
                    text: String::new(),
                },
            ])
        );
        assert_eq!(
            doc.emails,
            Some(vec![
                "hello@example.com".to_string(),
                "sales@example.com".to_string(),
            ])
        );
        assert_eq!(doc.phone_numbers, Some(vec!["+1-555-0100".to_string()]));
        assert_eq!(
            doc.parsed,
            Some(json!({
                "title": "Example Store",
                "subtitle": null,
                "products": [{ "name": "Widget", "price": "$9.99" }]
            }))
        );
        assert_eq!(
            doc.network,
            Some(vec![
                NetworkResponse {
                    url: "https://api.example.com/v1/items".to_string(),
                    status: 200,
                    content_type: Some("application/json; charset=utf-8".to_string()),
                    body: "{\"items\":[1,2]}".to_string(),
                    encoding: NetworkEncoding::Utf8,
                },
                NetworkResponse {
                    url: "https://cdn.example.com/blob.bin".to_string(),
                    status: 200,
                    content_type: None,
                    body: "AAECAw==".to_string(),
                    encoding: NetworkEncoding::Base64,
                },
            ])
        );

        let reserialized = serde_json::to_value(&doc).unwrap();
        assert_eq!(reserialized, fixture);
    }
}

#[derive(Deserialize, Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DiscoveredTool {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    pub provider: String,
    pub capability: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    pub description: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub credits_cost: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub per_record: Option<bool>,
    #[serde(default)]
    pub options: Vec<serde_json::Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub response: Option<serde_json::Value>,
    #[serde(default)]
    pub examples: std::collections::HashMap<String, String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub when_to_use: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub returns: Option<serde_json::Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub discovery: Option<serde_json::Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub attribution: Option<serde_json::Value>,
    #[serde(default)]
    pub matched_by: Vec<String>,
    #[serde(default)]
    pub matched_urls: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub requires_one_of: Option<Vec<Vec<String>>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub example: Option<serde_json::Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub concept: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cohorts: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub similarity: Option<f64>,
    #[serde(flatten)]
    pub extra: serde_json::Map<String, serde_json::Value>,
}

#[derive(Deserialize, Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum ToolDetail {
    Compact,
    Summary,
    Full,
}
