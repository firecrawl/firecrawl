"""
Firecrawl Python SDK

"""

import logging
import os

from .client import Firecrawl, AsyncFirecrawl, FirecrawlApp, AsyncFirecrawlApp
from .v2.utils.v1_compat import ScrapeOptions
from .v2.methods.feedback import collect_feedback_tokens
from .v2.watcher import Watcher
from .v2.watcher_async import AsyncWatcher
from .v2.types import (
    AuditMetadata,
    DiscoveredTool,
    FindToolsData,
    AlexandriaCall,
    AlexandriaError,
    AlexandriaCallRating,
    AlexandriaCapabilityFeedback,
    AlexandriaFeedbackRequest,
    AlexandriaFeedbackResponse,
    EndpointFeedbackEndpoint,
    EndpointFeedbackRequest,
    FeedbackMissingContent,
    FeedbackRating,
    FeedbackResponse,
    FeedbackValuableSource,
    SearchFeedbackRequest,
    AlexandriaProviderFeedback,
    AlexandriaRequestedWebsite,
    AlexandriaScrapeData,
    AlexandriaScrapeResult,
    ExchangeSearchResult,
)
from .v2.utils.error_handler import (
    CrawlJobTimeoutError,
    FirecrawlError,
    BadRequestError,
    UnauthorizedError,
    PaymentRequiredError,
    WebsiteNotSupportedError,
    ProviderTermsRequiredError,
    RequestTimeoutError,
    RateLimitError,
    InternalServerError,
    DNSResolutionError,
    TLSError,
)
from .v1 import (
    V1FirecrawlApp,
    AsyncV1FirecrawlApp,
    V1JsonConfig,
    V1ScrapeOptions,
    V1ChangeTrackingOptions,
)

__version__ = "4.60.0"

# Define the logger for the Firecrawl project
logger: logging.Logger = logging.getLogger("firecrawl")


def _configure_logger() -> None:
    """
    Configure the firecrawl logger for console output.

    The function attaches a handler for console output with a specific format and date
    format to the firecrawl logger.
    """
    try:
        formatter = logging.Formatter(
            "[%(asctime)s - %(name)s:%(lineno)d - %(levelname)s] %(message)s",
            datefmt="%Y-%m-%d %H:%M:%S",
        )

        console_handler = logging.StreamHandler()
        console_handler.setFormatter(formatter)

        logger.addHandler(console_handler)
    except Exception as e:
        logger.error("Failed to configure logging: %s", e)


def setup_logging() -> None:
    """Set up logging based on the FIRECRAWL_LOGGING_LEVEL environment variable."""
    if logger.hasHandlers():
        return

    if not (env := os.getenv("FIRECRAWL_LOGGING_LEVEL", "").upper()):
        logger.addHandler(logging.NullHandler()) 
        return

    _configure_logger()

    if env == "DEBUG":
        logger.setLevel(logging.DEBUG)
    elif env == "INFO":
        logger.setLevel(logging.INFO)
    elif env == "WARNING":
        logger.setLevel(logging.WARNING)
    elif env == "ERROR":
        logger.setLevel(logging.ERROR)
    elif env == "CRITICAL":
        logger.setLevel(logging.CRITICAL)
    else:
        logger.setLevel(logging.INFO)
        logger.warning("Unknown logging level: %s, defaulting to INFO", env)

setup_logging()
logger.debug("Debugging logger setup")

__all__ = [
    'Firecrawl',
    'AsyncFirecrawl',
    'FirecrawlApp',
    'AsyncFirecrawlApp',
    'ScrapeOptions',
    'Watcher',
    'AsyncWatcher',
    'AuditMetadata',
    'DiscoveredTool',
    'FindToolsData',
    'AlexandriaCall',
    'AlexandriaError',
    'AlexandriaCallRating',
    'AlexandriaCapabilityFeedback',
    'AlexandriaFeedbackRequest',
    'AlexandriaFeedbackResponse',
    'EndpointFeedbackEndpoint',
    'EndpointFeedbackRequest',
    'FeedbackMissingContent',
    'FeedbackRating',
    'FeedbackResponse',
    'FeedbackValuableSource',
    'SearchFeedbackRequest',
    'AlexandriaProviderFeedback',
    'AlexandriaRequestedWebsite',
    'AlexandriaScrapeData',
    'collect_feedback_tokens',
    'AlexandriaScrapeResult',
    'ExchangeSearchResult',
    'CrawlJobTimeoutError',
    'FirecrawlError',
    'BadRequestError',
    'UnauthorizedError',
    'PaymentRequiredError',
    'WebsiteNotSupportedError',
    'ProviderTermsRequiredError',
    'RequestTimeoutError',
    'RateLimitError',
    'InternalServerError',
    'DNSResolutionError',
    'TLSError',
    'V1FirecrawlApp',
    'AsyncV1FirecrawlApp',
    'V1JsonConfig',
    'V1ScrapeOptions',
    'V1ChangeTrackingOptions',
]
