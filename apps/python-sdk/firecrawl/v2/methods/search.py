"""
Search functionality for Firecrawl v2 API.
"""

from typing import Dict, Any, Union, List, TypeVar, Type
from ..types import SearchRequest, SearchData, SearchAdditionalResult, Document, SearchDocument, SearchResultWeb, SearchResultNews, SearchResultImages, DiscoveredTool, SkillCard
from ..utils.agent_hints import agent_hint_metadata
from ..utils.normalize import normalize_document_input, _map_search_result_keys


# Keys that only appear on a scraped Document merged into a search result.
_SCRAPED_DOCUMENT_KEYS = (
    "markdown",
    "html",
    "rawHtml",
    "json",
    "summary",
    "links",
    "linksWithText",
    "images",
    "emails",
    "phoneNumbers",
    "parsed",
    "screenshot",
    "changeTracking",
    "answer",
    "highlights",
    "audio",
    "video",
    "attributes",
    "actions",
    "branding",
    "product",
    "menu",
    "network",
    "pages",
    "blocks",
    "tools",
)


def _is_scraped_search_result(item: Dict[str, Any]) -> bool:
    """Whether a search item carries scraped document content.

    Scraped results always include ``metadata`` (even when the scrape failed,
    with status/error information), while plain search results never do.
    Content fields such as ``answer`` or ``images`` also identify a scraped
    result even without any of the older formats.
    """
    if isinstance(item.get("metadata"), dict):
        return True
    return any(key in item for key in _SCRAPED_DOCUMENT_KEYS)
from ..utils import HttpClient, handle_response_error, validate_scrape_options, prepare_scrape_options

T = TypeVar("T")

def search(
    client: HttpClient,
    request: SearchRequest
) -> SearchData:
    """
    Search for documents.
    
    Args:
        client: HTTP client instance
        request: Search request
        
    Returns:
        SearchData with search results grouped by source type
        
    Raises:
        FirecrawlError: If the search operation fails
    """
    request_data = _prepare_search_request(request)
    try:
        response = client.post("/v2/search", request_data)
        if response.status_code != 200:
            handle_response_error(response, "search")
        response_data = response.json()
        if not response_data.get("success"):
            handle_response_error(response, "search")
        data = response_data.get("data", {}) or {}
        out = SearchData(warning=response_data.get("warning"), **agent_hint_metadata(response_data))
        if "web" in data:
            out.web = _transform_array(data["web"], SearchResultWeb)
        if "news" in data:
            out.news = _transform_array(data["news"], SearchResultNews)
        if "images" in data:
            out.images = _transform_array(data["images"], SearchResultImages)
        if "tools" in data:
            out.tools = [DiscoveredTool(**item) for item in data["tools"]]
        if "skills" in data:
            out.skills = [SkillCard(**item) for item in data["skills"]]
        if "additionalResults" in data:
            out.additional_results = [
                SearchAdditionalResult(**item) for item in data["additionalResults"]
            ]
        return out
    except Exception as err:
        response = getattr(err, "response", None)
        if response is not None:
            handle_response_error(response, "search")
        raise err

def _transform_array(arr: List[Any], result_type: Type[T]) -> List[Union[T, 'Document']]:
    """
    Transforms an array of items into a list of result_type or Document.
    If the item dict contains any of the special keys, it is treated as a Document.
    Otherwise, it is treated as result_type.
    If the item is not a dict, it is wrapped as result_type with url=item.
    """
    results: List[Union[T, 'Document']] = []
    for item in arr:
        if item and isinstance(item, dict):
            if _is_scraped_search_result(item):
                results.append(SearchDocument(**normalize_document_input(item)))
            else:
                result_type_name = None
                if result_type == SearchResultImages:
                    result_type_name = "images"
                elif result_type == SearchResultNews:
                    result_type_name = "news"
                elif result_type == SearchResultWeb:
                    result_type_name = "web"

                if result_type_name:
                    normalized_item = _map_search_result_keys(item, result_type_name)
                    results.append(result_type(**normalized_item))
                else:
                    results.append(result_type(**item))
        else:
            results.append(result_type(url=item))
    return results

def _validate_search_request(request: SearchRequest) -> SearchRequest:
    """
    Validate and normalize search request.
    
    Args:
        request: Search request to validate
        
    Returns:
        Validated request
        
    Raises:
        ValueError: If request is invalid
    """
    # Validate query
    if not request.query or not request.query.strip():
        raise ValueError("Query cannot be empty")
    
    # Validate limit
    if request.limit is not None:
        if request.limit <= 0:
            raise ValueError("Limit must be positive")
        if request.limit > 100:
            raise ValueError("Limit cannot exceed 100")
    
    # Validate timeout
    if request.timeout is not None:
        if request.timeout <= 0:
            raise ValueError("Timeout must be positive")
        if request.timeout > 300000:  # 5 minutes max
            raise ValueError("Timeout cannot exceed 300000ms (5 minutes)")
    
    # Validate sources (if provided)
    if request.sources is not None:
        valid_sources = {
            "web",
            "news",
            "images",
            "alexandria",
            "skills",
        }
        for source in request.sources:
            if isinstance(source, str):
                if source not in valid_sources:
                    raise ValueError(f"Invalid source type: {source}. Valid types: {valid_sources}")
            elif hasattr(source, 'type'):
                if source.type not in valid_sources:
                    raise ValueError(f"Invalid source type: {source.type}. Valid types: {valid_sources}")
    
    # Validate categories (if provided)
    if request.categories is not None:
        valid_categories = {"github", "research", "pdf", "developer", "gov"}
        for category in request.categories:
            if isinstance(category, str):
                if category not in valid_categories:
                    raise ValueError(f"Invalid category type: {category}. Valid types: {valid_categories}")
            elif hasattr(category, 'type'):
                if category.type not in valid_categories:
                    raise ValueError(f"Invalid category type: {category.type}. Valid types: {valid_categories}")

    if request.include_domains and request.exclude_domains:
        raise ValueError(
            "include_domains and exclude_domains cannot both be specified"
        )
    
    # Validate location (if provided)
    if request.location is not None:
        if not isinstance(request.location, str) or len(request.location.strip()) == 0:
            raise ValueError("Location must be a non-empty string")
    
    # Validate tbs (time-based search, if provided)
    if request.tbs is not None:
        if not isinstance(request.tbs, str) or len(request.tbs.strip()) == 0:
            raise ValueError("tbs must be a non-empty string")
    
    # Validate scrape_options (if provided)
    if request.scrape_options is not None:
        validate_scrape_options(request.scrape_options)
        raw_formats = request.scrape_options.formats
        format_items = (
            raw_formats.formats
            if hasattr(raw_formats, "formats")
            else raw_formats
        )
        if isinstance(format_items, list):
            for fmt in format_items:
                fmt_type = (
                    fmt
                    if isinstance(fmt, str)
                    else fmt.get("type")
                    if isinstance(fmt, dict)
                    else getattr(fmt, "type", None)
                )
                if fmt_type == "network":
                    raise ValueError("The network format is not supported for search")
    
    return request


def _prepare_search_request(request: SearchRequest) -> Dict[str, Any]:
    """
    Prepare a search request payload.
    
    Args:
        request: Search request
        
    Returns:
        Request payload dictionary
    """
    validated_request = _validate_search_request(request)
    data = validated_request.model_dump(exclude_none=True, by_alias=True)
    
    # Ensure default values are included only if not explicitly set to None
    if "limit" not in data and validated_request.limit is not None:
        data["limit"] = validated_request.limit
    if "timeout" not in data and validated_request.timeout is not None:
        data["timeout"] = validated_request.timeout
    
    # Handle snake_case to camelCase conversions manually
    # (Pydantic Field() aliases interfere with value assignment)
    
    # ignore_invalid_urls → ignoreInvalidURLs
    if validated_request.ignore_invalid_urls is not None:
        data["ignoreInvalidURLs"] = validated_request.ignore_invalid_urls
        data.pop("ignore_invalid_urls", None)

    # include_domains → includeDomains
    if validated_request.include_domains is not None:
        data["includeDomains"] = validated_request.include_domains
        data.pop("include_domains", None)

    # exclude_domains → excludeDomains
    if validated_request.exclude_domains is not None:
        data["excludeDomains"] = validated_request.exclude_domains
        data.pop("exclude_domains", None)
    
    # threat_protection → threatProtection
    if validated_request.threat_protection is not None:
        data["threatProtection"] = validated_request.threat_protection.model_dump(
            by_alias=True, exclude_none=True
        )
        data.pop("threat_protection", None)

    # scrape_options → scrapeOptions
    if validated_request.scrape_options is not None:
        scrape_data = prepare_scrape_options(validated_request.scrape_options)
        if scrape_data:
            data["scrapeOptions"] = scrape_data
        data.pop("scrape_options", None)
    
    # Only include integration if it was explicitly provided and non-empty
    integration_value = getattr(validated_request, "integration", None)
    if integration_value is not None:
        integration_str = str(integration_value).strip()
        if integration_str:
            data["integration"] = integration_str
    
    return data
