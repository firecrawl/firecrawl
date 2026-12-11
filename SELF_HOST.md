# Self-hosting Firecrawl

Want to get Firecrawl running? Start with the
[Firecrawl self-hosting guide](https://docs.firecrawl.dev/contributing/self-host).
It takes you from checkout to a successful scrape with Docker Compose.

Use this file when you are changing the baseline. It stays with the source, so
the services and configuration match the revision you checked out.

## Pick the guide for the job

| If you need to decide or do this | Start here |
| --- | --- |
| Decide whether self-hosting fits and run the first scrape | [Public self-hosting guide](https://docs.firecrawl.dev/contributing/self-host) |
| Check which variables and services exist at this revision | [Root Compose configuration](./docker-compose.yaml) |
| Adapt a Kubernetes deployment | [Kubernetes manifests](./examples/kubernetes/cluster-install/) or [Helm chart](./examples/kubernetes/firecrawl-helm/) |
| Change Firecrawl product code | [Running Locally](https://docs.firecrawl.dev/contributing/guide), then the [contribution guide](./CONTRIBUTING.md) |
| Connect an agent or terminal client | [Local MCP](https://docs.firecrawl.dev/mcp-server/local) or [Firecrawl CLI](https://docs.firecrawl.dev/sdks/cli#connect-the-cli-to-self-hosted-firecrawl) |

## Keep the first run simple

- **Release: an exact tag.** Review the target release's Compose file before
  changing it. A checkout of `main` and floating image tags can change
  independently.
- **API authentication: `USE_DB_AUTHENTICATION=false`.** Add authentication
  after provisioning the required database schema and application
  configuration. Changing this variable alone is not a complete authenticated
  deployment.
- **Queue: NuQ PostgreSQL.** Keep it unless you intentionally set
  `NUQ_BACKEND=fdb` and are prepared to operate FoundationDB.
- **Scraping: bundled Playwright with basic fetch fallback.** Connect and
  configure a separate engine such as Fire-engine only when you need it.
- **AI-backed features: no model provider.** Connect OpenAI, an OpenAI-compatible
  endpoint, or Ollama when a feature needs it.
- **Queue administration UI: off.** Enable it only with a strong
  `BULL_AUTH_KEY` and restricted network access.

Get this baseline working before swapping backends or adding providers.

The root `.env` overrides only variables referenced by `docker-compose.yaml`.
Do not use `apps/api/.env.example` as a drop-in Compose contract.

## What the stack runs

At this revision, Compose runs the Firecrawl API and workers, Playwright, Redis,
RabbitMQ, NuQ PostgreSQL, and FoundationDB services for the optional queue
backend. Only the API is published to the host by default, on port `3002`.

Self-hosting gives you source and infrastructure control. You also own
security, availability, capacity, upgrades, data retention, and compliance.

## Before production

- **If the API will leave a trusted network,** add a complete authentication
  design, TLS termination, and network policy first. The default API is
  unauthenticated.
- **If data must survive service replacement,** add and test persistence,
  backups, and recovery for NuQ PostgreSQL, Redis, and RabbitMQ. The root
  Compose file defines no persistent volumes for them.
- **If you change the PostgreSQL settings,** keep the API and database values
  consistent. At this revision, the bundled `pg_cron` configuration targets
  the default `postgres` database.
- **If you publish dependency ports,** secure them explicitly. PostgreSQL,
  Redis, RabbitMQ, and worker ports should remain private by default.
- **If you have availability or scale targets,** define monitoring, resource
  limits, scaling triggers, and upgrade and rollback procedures. The checked-in
  Compose file is a source-aligned starting point, not a production
  architecture.

Treat the Kubernetes and Helm examples as versioned starting points, not as
evidence that these production decisions have been made for you.

## Outbound destination security

User-supplied scrape and webhook URLs must use HTTP or HTTPS. By default the
API rejects loopback, private, link-local (including cloud metadata), and other
non-public IP destinations, in any IP notation, plus hostnames under `localhost`,
`.local`, `.internal`, `.svc` and similar private-network suffixes. It validates
DNS before scrape and webhook handoffs and again for the final URL a scrape lands
on, and checks the actual DNS answers used for direct HTTP connections. Redirects
through the API's secure dispatcher are checked again. Cloud instance metadata
request headers (such as `Metadata-Flavor` and `X-aws-ec2-metadata-token`) are
removed from user-supplied scrape headers.

`ALLOW_LOCAL_WEBHOOKS=true` is a deployment-level override. Despite its name,
it permits local destinations for both webhooks and scraping, including the
Playwright service. Leave it unset on deployments accepting untrusted requests.
Enable it only through administrator-controlled deployment configuration on an
isolated, access-controlled instance; API request parameters cannot enable it.
The override does not permit non-HTTP(S) URLs.

For API HTTP requests through an HTTP(S) `PROXY_SERVER`, while
`ALLOW_LOCAL_WEBHOOKS` is unset, each CONNECT tunnel targets a validated IP
literal while the
original HTTP Host header and TLS server name are preserved. The proxy does
not resolve the destination hostname again; private proxy servers themselves
remain supported as operator-configured infrastructure. Other proxy schemes
(such as SOCKS) resolve the destination themselves, so each request and
redirect hop is checked against its DNS answers before it is handed to the
proxy, but the connection is not pinned; prefer an HTTP(S) proxy.

Remote scraping engines and webhook consumers must enforce their own destination
policy on every connection and redirect. API-side DNS validation cannot pin the
IP address a different service later resolves. The bundled Playwright service
pins direct connections; when configured with its own upstream proxy, that proxy
must enforce the same egress policy. Use egress network restrictions as well,
especially for cloud metadata services.

## Admin routes

The key-protected routes on the main API port, `/admin/ops/...` and
`/admin/<key>/...`, exist only when `BULL_AUTH_KEY` is set. The
internal listener is separate: it starts whenever `ADMIN_INTERNAL_PORT` is set
and needs no key. The root Compose file passes `BULL_AUTH_KEY` alone; set the
other variables in the API container's environment.

| Variable | Default | Effect |
| --- | --- | --- |
| `BULL_AUTH_KEY` | unset | Turns on the key-protected admin routes. Routes under `/admin/ops/` accept `Authorization: Bearer <BULL_AUTH_KEY>`. |
| `BULL_AUTH_KEY_PREVIOUS` | unset | A second accepted bearer value, so callers can move to a new key without downtime. Clear it once every caller sends the new key. |
| `BULL_AUTH_KEY_PATH_ROUTES` | `false` | Set `true` to keep the old routes that take the key as a path segment, `/admin/<key>/...`, including the queue UI at `/admin/<key>/queues`, for callers not yet on `/admin/ops/` or the internal listener. |
| `ADMIN_INTERNAL_PORT` | unset | Starts a second listener on this port that serves the routes below with no key. Never publish this port. |
| `ADMIN_INTERNAL_HOST` | `localhost` | Address the internal listener binds to. Bind a wider address only behind a network policy that limits who can reach the port. |

Header-authenticated routes: `GET /admin/ops/redis-health`,
`POST /admin/ops/concurrency-queue-backfill`, `GET /admin/ops/metrics`,
`GET /admin/ops/nuq-metrics`, `GET /admin/ops/nuq-fdb-metrics`, and the queue
UI at `/admin/ops/queues`. Each `/admin/<key>/...` route serves the same
handler through the same key check.

Internal listener routes, none of which need a key: the queue UI at
`/admin/queues`; metrics at `GET /admin/metrics`, `GET /admin/nuq-metrics`,
and `GET /admin/nuq-fdb-metrics`; and `GET /admin/redis-health`. Anyone who
can reach the port can use them.

The `firecrawl_admin_path_route_requests_total` metric counts requests to the
`/admin/<key>/...` routes by `route` and `caller` (never the key), so you can
confirm nothing still uses them before turning them off.

Stuck? Open a
[self-host issue template](https://github.com/firecrawl/firecrawl/issues/new?template=self_host_issue.md)
or join the [Firecrawl Discord community](https://discord.gg/firecrawl).
