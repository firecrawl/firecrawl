"""
Unified Firecrawl Types

This module provides unified access to Firecrawl types across all API versions.
Currently exports v2 types as the primary interface.
"""

from .v2.types import (
    # Base types
    BaseResponse,
    
    # Document types
    Document,
    DocumentMetadata,
    LinkWithText,
    PdfBlockConfidence,
    PdfBlockItem,
    PdfPageBlocks,
    PdfPage,
    
    # Scrape types
    ScrapeFormats,
    ScrapeOptions,
    ScrapeRequest,
    ScrapeData,
    ScrapeResponse,
    ThreatProtectionOptions,
    
    # Crawl types
    CrawlRequest,
    CrawlJob,
    CrawlResponse,
    CrawlParamsRequest,
    CrawlParamsData,
    CrawlParamsResponse,
    CrawlErrorsResponse,
    ActiveCrawlsResponse,
    
    # Batch scrape types
    BatchScrapeRequest,
    BatchScrapeJob,
    BatchScrapeResponse,
    
    # Map types
    MapOptions,
    MapRequest,
    MapData,
    MapResponse,
    
    # Search types
    Source,
    SourceOption,
    Format,
    JsonFormat,
    QuestionFormat,
    HighlightsFormat,
    QueryFormat,
    VideoFormat,
    VideoMaxResolution,
    NetworkFormat,
    NetworkResponse,
    LinksFormat,
    EmailsFormat,
    PhoneNumbersFormat,
    ParseRule,
    ParseRulesFormat,
    FormatOption,
    SearchRequest,
    SearchResultWeb,
    SearchResultNews,
    SearchResultImages,
    SearchDocument,
    SearchData,
    DeveloperSearchType,
    DeveloperSearchRequest,
    DeveloperSearchLicenseDisclosure,
    DeveloperSearchPassage,
    DeveloperSearchResult,
    DeveloperSearchRepoTypes,
    DeveloperSearchRepoStatus,
    DeveloperSearchSourceStatus,
    DeveloperSearchResponse,
    GovSearchCourtType,
    GovSearchSource,
    GovSearchRequest,
    GovSearchResult,
    GovSearchData,
    GovSearchResponse,
    
    # Action types
    WaitAction,
    ScreenshotAction,
    ScreenshotClip,
    ScreenshotFormat,
    ClickAction,
    WriteAction,
    PressAction,
    ScrollAction,
    ScrapeAction,
    ExecuteJavascriptAction,
    PDFAction,
    PDFParser,
    ImageParser,
    
    # Usage types
    QueueStatusResponse,

    # Location and format types
    Location,
    
    # Error types
    ErrorDetails,
    ErrorResponse,
    
    # Job management types
    JobStatus,
    
    # Webhook types
    WebhookData,
    
    # Configuration types
    ClientConfig,
    AgentOptions,
)

__all__ = [
    # Base types
    'BaseResponse',
    
    # Document types
    'Document',
    'DocumentMetadata',
    'LinkWithText',
    'PdfBlockConfidence',
    'PdfBlockItem',
    'PdfPageBlocks',
    'PdfPage',
    
    # Scrape types
    'ScrapeFormats',
    'ScrapeOptions',
    'ScrapeRequest',
    'ScrapeData',
    'ScrapeResponse',
    'ThreatProtectionOptions',
    
    # Crawl types
    'CrawlRequest',
    'CrawlJob',
    'CrawlJobData',
    'CrawlResponse',
    'CrawlParamsRequest',
    'CrawlParamsData',
    'CrawlParamsResponse',
    'CrawlErrorsResponse',
    'ActiveCrawlsResponse',
    
    # Batch scrape types
    'BatchScrapeRequest',
    'BatchScrapeJob',
    'BatchScrapeResponse',
    
    # Map types
    'MapOptions',
    'MapRequest',
    'MapData',
    'MapResponse',
    
    # Search types
    'Source',
    'SourceOption',
    'Format',
    'JsonFormat',
    'QuestionFormat',
    'HighlightsFormat',
    'QueryFormat',
    'VideoFormat',
    'VideoMaxResolution',
    'NetworkFormat',
    'NetworkResponse',
    'LinksFormat',
    'EmailsFormat',
    'PhoneNumbersFormat',
    'ParseRule',
    'ParseRulesFormat',
    'FormatOption',
    'SearchRequest',
    'SearchResultWeb',
    'SearchResultNews',
    'SearchResultImages',
    'SearchDocument',
    'SearchData',
    'DeveloperSearchType',
    'DeveloperSearchRequest',
    'DeveloperSearchLicenseDisclosure',
    'DeveloperSearchPassage',
    'DeveloperSearchResult',
    'DeveloperSearchRepoTypes',
    'DeveloperSearchRepoStatus',
    'DeveloperSearchSourceStatus',
    'DeveloperSearchResponse',
    'GovSearchCourtType',
    'GovSearchSource',
    'GovSearchRequest',
    'GovSearchResult',
    'GovSearchData',
    'GovSearchResponse',
    
    # Action types
    'WaitAction',
    'ScreenshotAction',
    'ScreenshotClip',
    'ScreenshotFormat',
    'ClickAction',
    'WriteAction',
    'PressAction',
    'ScrollAction',
    'ScrapeAction',
    'ExecuteJavascriptAction',
    'PDFAction',
    'PDFParser',
    'ImageParser',

    # Usage types
    'QueueStatusResponse',
    
    # Location and format types
    'Location',
    
    # Error types
    'ErrorDetails',
    'ErrorResponse',
    
    # Job management types
    'JobStatus',
    
    # Webhook types
    'WebhookData',
    
    # Configuration types
    'ClientConfig',
    'AgentOptions',
]  