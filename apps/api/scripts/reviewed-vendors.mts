// Reviewed lists for scripts/check-vendors.mts. Each entry is
// [vendor id from VENDORS or NOT_A_VENDOR, one-line reason].

export const NOT_A_VENDOR = "not a vendor";

type Reviewed = Readonly<
  Record<string, readonly [vendor: string, reason: string]>
>;

/** package.json dependencies and optionalDependencies. */
export const DEPENDENCIES = {
  "@ai-sdk/openai": [
    "openai",
    "OpenAI-compatible model client, configured by OPENAI_API_KEY and OPENAI_BASE_URL",
  ],
  "@ai-sdk/otel": ["not a vendor", "local AI SDK telemetry spans"],
  "@ai-sdk/xai": ["not a vendor", "imported only by tests"],
  "@bull-board/api": ["not a vendor", "local queue admin UI"],
  "@bull-board/express": ["not a vendor", "local queue admin UI"],
  "@dqbd/tiktoken": ["not a vendor", "local token counting"],
  "@mendable/firecrawl-rs": ["not a vendor", "local native helpers"],
  "@opentelemetry/api": ["not a vendor", "local tracing API"],
  "@opentelemetry/api-logs": ["not a vendor", "local logging API"],
  "@opentelemetry/exporter-logs-otlp-proto": [
    "not a vendor",
    "exports logs to the operator's OTLP endpoint",
  ],
  "@opentelemetry/exporter-trace-otlp-proto": [
    "not a vendor",
    "exports traces to the operator's OTLP endpoint",
  ],
  "@opentelemetry/resources": ["not a vendor", "local tracing setup"],
  "@opentelemetry/sdk-trace-node": ["not a vendor", "local tracing setup"],
  "@opentelemetry/sdk-logs": ["not a vendor", "local logging setup"],
  "@opentelemetry/semantic-conventions": ["not a vendor", "tracing constants"],
  ai: [
    "not a vendor",
    "model-agnostic AI SDK; providers are reviewed separately",
  ],
  amqplib: ["not a vendor", "client for the operator's RabbitMQ"],
  "async-mutex": ["not a vendor", "in-process locking"],
  axios: ["not a vendor", "HTTP client for target sites and operator services"],
  "body-parser": ["not a vendor", "Express middleware"],
  bullmq: ["not a vendor", "queues on the operator's Redis"],
  "cacheable-lookup": ["not a vendor", "local DNS cache"],
  cheerio: ["not a vendor", "local HTML parsing"],
  cors: ["not a vendor", "Express middleware"],
  dotenv: ["not a vendor", "loads local .env files"],
  "escape-html": ["not a vendor", "local string escaping"],
  express: ["not a vendor", "HTTP server"],
  "express-ws": ["not a vendor", "WebSocket server"],
  foundationdb: ["not a vendor", "client for the operator's FoundationDB"],
  "geoip-country": ["not a vendor", "local IP-to-country database"],
  he: ["not a vendor", "local HTML entity decoding"],
  "http-cookie-agent": [
    "not a vendor",
    "cookie handling for target-site requests",
  ],
  ioredis: ["not a vendor", "client for the operator's Redis"],
  "ipaddr.js": ["not a vendor", "local IP address parsing"],
  "joplin-turndown-plugin-gfm": [
    "not a vendor",
    "local HTML to Markdown conversion",
  ],
  jsdom: ["not a vendor", "local DOM parsing"],
  koffi: ["not a vendor", "loads local native libraries"],
  marked: ["not a vendor", "local Markdown parsing"],
  multer: ["not a vendor", "multipart upload parsing"],
  "ollama-ai-provider-v2": [
    "ollama",
    "model client for an operator-hosted Ollama",
  ],
  "pdf-parse": ["not a vendor", "local PDF parsing"],
  pg: ["not a vendor", "client for the operator's Postgres"],
  "prom-client": ["not a vendor", "local Prometheus metrics"],
  redlock: ["not a vendor", "locks on the operator's Redis"],
  "response-time": ["not a vendor", "Express middleware"],
  "robots-parser": ["not a vendor", "local robots.txt parsing"],
  tldts: ["not a vendor", "local domain parsing"],
  "tough-cookie": ["not a vendor", "local cookie jar"],
  turndown: ["not a vendor", "local HTML to Markdown conversion"],
  typescript: ["not a vendor", "compiler"],
  undici: [
    "not a vendor",
    "HTTP client for target sites and operator services",
  ],
  uuid: ["not a vendor", "local id generation"],
  winston: ["not a vendor", "local logging"],
  xml2js: ["not a vendor", "local XML parsing"],
  zod: ["not a vendor", "local schema validation"],
} as const satisfies Reviewed;

/** Dependencies that only tests may import. */
export const TEST_ONLY_DEPENDENCIES: ReadonlySet<string> = new Set([
  "@ai-sdk/xai",
]);

/** Hosts in string and template literals under src/. *.<domain> covers subdomains. */
export const HOSTS = {
  "api.enterprise.wikimedia.com": [
    "wikimedia-enterprise",
    "article API, used only with WIKIPEDIA_ENTERPRISE_* credentials",
  ],
  "auth.enterprise.wikimedia.com": [
    "wikimedia-enterprise",
    "login for the article API",
  ],
  "console.nace.ai": [
    "nace",
    "Drex POST /v1/systemone sends the opted-in crawl goal and full candidate URLs with an operator-supplied bearer key and client identification headers. The extension rejects redirects and skips Drex when the hook context indicates zero retention, lockdown, or a vendor or US-only restriction that denies Nace.",
  ],
  "docs.firecrawl.dev": [
    "not a vendor",
    "documentation link in user-facing messages",
  ],
  "docs.google.com": ["not a vendor", "target-site URL rewriting"],
  "drive.google.com": ["not a vendor", "target-site URL rewriting"],
  "duckduckgo.com": ["duckduckgo", "base for resolving result redirect links"],
  "example.com": ["not a vendor", "placeholder result URL"],
  "firecrawl.dev": ["not a vendor", "Firecrawl link in user-facing messages"],
  "html.duckduckgo.com": ["duckduckgo", "default search provider"],
  "parse.firecrawl.dev": [
    "not a vendor",
    "synthetic URL naming an uploaded file, never fetched",
  ],
  "www.firecrawl.dev": [
    "not a vendor",
    "Firecrawl link in user-facing messages",
  ],
} as const satisfies Reviewed;

/** Literals under these object keys are documentation links, never fetched. */
export const DOCUMENTATION_KEYS = {
  "src/lib/model-prices.ts": "source",
} as const satisfies Readonly<Record<string, string>>;

/** Env keys in src/config.ts or process.env that look like a credential or service address. */
export const ENV_KEYS = {
  BULL_AUTH_KEY_PATH_ROUTES: ["not a vendor", "local queue admin UI auth"],
  BULL_AUTH_KEY_PREVIOUS: ["not a vendor", "local queue admin UI auth"],
  NUQ_DATABASE_URL_LISTEN: ["not a vendor", "operator's Postgres"],
  POSTGRES_USER: ["not a vendor", "operator's Postgres"],
  PROXY_SERVER: ["not a vendor", "operator's proxy"],
  ADMIN_INTERNAL_HOST: ["not a vendor", "bind address of the admin server"],
  BULL_AUTH_KEY: ["not a vendor", "local queue admin UI auth"],
  FIRECRAWL_APP_HOST: ["not a vendor", "this API's own address"],
  FIRE_ENGINE_BETA_URL: [
    "not a vendor",
    "used only to match recorded test mocks",
  ],
  HTML_TO_MARKDOWN_SERVICE_URL: ["not a vendor", "operator-run service"],
  NUQ_DATABASE_URL: ["not a vendor", "operator's Postgres"],
  NUQ_PREFETCH_WORKER_HEARTBEAT_URL: [
    "not a vendor",
    "operator's own health check",
  ],
  NUQ_RABBITMQ_URL: ["not a vendor", "operator's RabbitMQ"],
  OLLAMA_BASE_URL: ["ollama", "operator-hosted Ollama"],
  OPENAI_API_KEY: ["openai", "key for the OpenAI-compatible model API"],
  OPENAI_BASE_URL: ["openai", "base URL for the OpenAI-compatible model API"],
  OTEL_EXPORTER_OTLP_ENDPOINT: ["not a vendor", "operator's tracing collector"],
  OTEL_EXPORTER_OTLP_LOGS_ENDPOINT: [
    "not a vendor",
    "operator's log collector",
  ],
  OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: [
    "not a vendor",
    "operator's tracing collector",
  ],
  PARSE_UPLOAD_PUBLIC_BASE_URL: ["not a vendor", "operator's upload storage"],
  PARSE_UPLOAD_REF_SECRET: ["not a vendor", "local signing secret"],
  PLAYWRIGHT_MICROSERVICE_URL: ["not a vendor", "operator-run service"],
  POSTGRES_HOST: ["not a vendor", "operator's Postgres"],
  POSTGRES_PASSWORD: ["not a vendor", "operator's Postgres"],
  PROXY_PASSWORD: ["not a vendor", "operator's proxy"],
  PROXY_USERNAME: ["not a vendor", "operator's proxy"],
  REDIS_CRAWL_STATE_FALLBACK_URL: ["not a vendor", "operator's Redis"],
  REDIS_CRAWL_STATE_URL: ["not a vendor", "operator's Redis"],
  REDIS_EVICT_URL: ["not a vendor", "operator's Redis"],
  REDIS_RATE_LIMIT_URL: ["not a vendor", "operator's Redis"],
  REDIS_URL: ["not a vendor", "operator's Redis"],
  SEARXNG_ENDPOINT: ["searxng", "operator-hosted SearXNG"],
  SELF_HOSTED_WEBHOOK_HMAC_SECRET: [
    "not a vendor",
    "signs webhooks to the operator's endpoint",
  ],
  SELF_HOSTED_WEBHOOK_URL: ["not a vendor", "operator's webhook endpoint"],
  TEST_API_KEY: ["not a vendor", "test suite only"],
  TEST_API_URL: ["not a vendor", "test suite only"],
  WIKIPEDIA_ENTERPRISE_PASSWORD: [
    "wikimedia-enterprise",
    "article API credentials",
  ],
  WIKIPEDIA_ENTERPRISE_USERNAME: [
    "wikimedia-enterprise",
    "article API credentials",
  ],
} as const satisfies Reviewed;
