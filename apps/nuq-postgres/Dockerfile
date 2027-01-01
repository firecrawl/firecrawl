# Build a Postgres image that runs nuq.sql during initdb

ARG PG_MAJOR=17
FROM postgres:${PG_MAJOR}

# Install pg_cron for the specified Postgres major version
RUN set -eux; \
    apt-get update; \
    apt-get install -y --no-install-recommends \
        postgresql-${PG_MAJOR}-cron; \
    rm -rf /var/lib/apt/lists/*

# Ensure pg_cron is preloaded on first startup by modifying the initdb template
# This must be set before the first server start (init scripts run after start)
RUN set -eux; \
    conf_sample="/usr/share/postgresql/${PG_MAJOR}/postgresql.conf.sample"; \
    sed -ri "s/^#?shared_preload_libraries\s*=.*/shared_preload_libraries = 'pg_cron'/" "$conf_sample"; \
    printf "\n# Added for pg_cron\ncron.database_name = 'postgres'\n" >> "$conf_sample"

# Copy nuq.sql so it is executed as part of the initdb sequence
COPY nuq.sql /docker-entrypoint-initdb.d/010-nuq.sql

# Reconcile the superuser password with POSTGRES_PASSWORD on every start.
# The upstream postgres entrypoint only applies POSTGRES_PASSWORD on the first
# initdb, so a reused data volume would otherwise keep a stale password and
# the API would fail with 28P01.
COPY entrypoint.sh /usr/local/bin/nuq-entrypoint.sh
RUN chmod +x /usr/local/bin/nuq-entrypoint.sh

ENTRYPOINT ["/usr/local/bin/nuq-entrypoint.sh"]
# Overriding ENTRYPOINT resets the base image's CMD, so restore it explicitly.
CMD ["postgres"]
