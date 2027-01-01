# Self-Hosted Security Hardening Checklist

Use this checklist before exposing a self-hosted Firecrawl deployment to
untrusted networks or production workloads.

This checklist is a review aid, not a production-ready configuration.
Verify the effective configuration of your deployment, including rendered
Kubernetes manifests and environment-specific overrides.

## 1. API and administrative access

- [ ] Keep the API private until authentication, TLS termination, and
      network access controls are configured. The default API is unauthenticated.
- [ ] Expose only the ports required by the deployment. Keep PostgreSQL,
      Redis, RabbitMQ, workers, and internal services private.
- [ ] If admin routes are required, set a strong `BULL_AUTH_KEY` and store
      it as a secret, not in a ConfigMap or committed file.
- [ ] Keep `BULL_AUTH_KEY_PATH_ROUTES` disabled unless legacy path-based
      admin routes are explicitly required.
- [ ] Leave `ADMIN_INTERNAL_PORT` unset unless the internal listener is
      required. If enabled, never publish its port: its routes have no
      authentication and are available to anyone who can reach it.

See [SELF_HOST.md](./SELF_HOST.md#admin-routes).

## 2. Secrets and credentials

- [ ] Replace every example password and placeholder before deployment.
      Do not use sample values such as `password` or `postgres` in production.
- [ ] Do not put database credentials, API keys, or other sensitive values
      in ConfigMaps, Helm values committed to Git, or container images.
- [ ] Supply sensitive values through an approved secret-management process.
      Keep populated Secret files out of version control.
- [ ] Configure encryption at rest and RBAC for Kubernetes Secrets.
      Base64 encoding alone does not protect secret values.
- [ ] Ensure required secrets are populated; empty example values are not
      production credentials.
- [ ] If Redis authentication is enabled, set a strong password and make
      the Redis connection URLs use the matching credential.
- [ ] Restrict access to secrets to the workloads and operators that need them.

## 3. Database and persistent data

- [ ] Do not expose database services outside the trusted application network.
- [ ] Do not treat `USE_DB_AUTHENTICATION` as the API access-control mechanism.
      Configure and verify an explicit authentication design for every exposed
      endpoint, regardless of this example value.
- [ ] Keep PostgreSQL credentials consistent between the database workload
      and the API connection URL. Do not leave credentials hardcoded in a
      ConfigMap or Deployment.
- [ ] Replace ephemeral storage such as Kubernetes `emptyDir` wherever
      database data must survive Pod replacement.
- [ ] Configure persistent storage for the services whose data must survive
      replacement or restart.
- [ ] Define backup retention and test restoration. A successful backup job
      alone does not prove that recovery works.

## 4. Network isolation and SSRF

- [ ] Define network policies or equivalent controls for your platform.
      The checked-in Kubernetes examples do not create a `NetworkPolicy`,
      and the Helm values do not provide a NetworkPolicy option.
- [ ] Restrict access between the API, workers, databases, Redis, RabbitMQ,
      Playwright, and other internal services to only the required paths.
- [ ] Restrict outbound traffic from scraping and browser workloads.
      They must not be able to reach internal databases, private services,
      or cloud metadata endpoints.
- [ ] If using `PROXY_SERVER`, isolate the outbound proxy from internal
      networks and filter destinations after DNS resolution.
- [ ] Block loopback, RFC1918 private, link-local, CGNAT, cloud metadata,
      IPv6 ULA, unspecified, multicast, and reserved address ranges.
      Apply destination filtering after DNS resolution.
- [ ] Ensure `ALLOW_LOCAL_WEBHOOKS` is not enabled in production.
      The self-hosting guide recommends leaving it unset; review service-specific
      defaults and overrides.
- [ ] Use a Firecrawl version containing the documented Playwright
      DNS-rebinding fix. Check the current
      [proxy isolation and SSRF hardening guide](https://docs.firecrawl.dev/contributing/self-host#proxy-isolation-and-ssrf-hardening)
      for the applicable minimum version and deployment controls.

## 5. Container images and workload security

- [ ] Review every container image and its publisher before deployment.
- [ ] Replace mutable tags such as `latest` with reviewed, immutable versions
      or image digests.
- [ ] Review third-party image defaults in the Helm chart; do not assume
      they are official Firecrawl images.
- [ ] Use private image-pull credentials only where required, and keep
      registry credentials out of Git.
- [ ] Review the security context of every workload. Where supported,
      run as non-root, disable privilege escalation, drop unnecessary
      Linux capabilities, and use an appropriate seccomp profile.
- [ ] Review container permissions, mounted volumes, and service-account
      access; grant only what each workload needs.

## 6. Operations and availability

- [ ] Review logging levels and avoid leaving verbose debug logging enabled
      unintentionally in production.
- [ ] Define CPU and memory requests and limits for each workload.
- [ ] Define capacity targets, scaling behavior, and disruption handling.
- [ ] Configure monitoring and alerts for API health, workers, queues,
      databases, storage, and outbound scraping dependencies.
- [ ] Document upgrade, rollback, and incident-response procedures.
- [ ] Test the deployment after upgrades and verify that backups can be restored.

## 7. Data handling and providers

- [ ] Identify which optional providers and external services receive data.
- [ ] Review provider credentials, permissions, retention, and data flows.
- [ ] Confirm data location, retention, and compliance requirements for
      the environment in which Firecrawl will run.

## 8. Final deployment review

- [ ] Render Helm templates and inspect the resulting manifests before applying.
- [ ] Review images, tags, Secrets, ConfigMaps, environment variables,
      Services, exposed ports, storage, and security contexts.
- [ ] Confirm that the effective network controls and persistent storage
      match the intended production design.
- [ ] Keep a record of the reviewed Firecrawl version and deployment
      configuration.

## Related guides

- [Self-hosting guide](./SELF_HOST.md)
- [Kubernetes manifests](./examples/kubernetes/cluster-install/README.md)
- [Kubernetes Helm chart](./examples/kubernetes/firecrawl-helm/README.md)
- [Proxy isolation and SSRF hardening](https://docs.firecrawl.dev/contributing/self-host#proxy-isolation-and-ssrf-hardening)
