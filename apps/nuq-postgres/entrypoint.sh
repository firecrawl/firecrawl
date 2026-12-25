#!/bin/bash
# Entrypoint for the nuq-postgres image.
#
# The upstream postgres entrypoint only applies POSTGRES_PASSWORD while the
# data directory is being created by initdb. When the data directory is
# reused (Docker Compose keeps the image-declared anonymous
# /var/lib/postgresql/data volume across `up` recreations), the superuser role
# keeps the password from the first run. The API and workers then connect with
# the value from `.env` and Postgres rejects them with SQLSTATE 28P01
# ("password authentication failed"), even though the container environment has
# the new password.
#
# Reconcile the superuser password with POSTGRES_PASSWORD on every start so the
# configured value from `.env` is always authoritative. On a first run the data
# directory does not exist yet and initdb sets the password correctly, so this
# script just hands off to the upstream entrypoint.

set -Eeuo pipefail

UPSTREAM_ENTRYPOINT="${FIRECRAWL_NUQ_UPSTREAM_ENTRYPOINT:-/usr/local/bin/docker-entrypoint.sh}"

# Internal mode: reconcile the password against an existing cluster and exit.
# Invoked as the postgres user so pg_ctl and the unix-socket connection work.
if [ "${1:-}" = "--firecrawl-reconcile" ]; then
  shift

  POSTGRES_USER="${POSTGRES_USER:-postgres}"
  PGDATA="${PGDATA:-/var/lib/postgresql/data}"
  if [ -z "${POSTGRES_PASSWORD:-}" ] && [ -n "${POSTGRES_PASSWORD_FILE:-}" ] && [ -r "${POSTGRES_PASSWORD_FILE}" ]; then
    POSTGRES_PASSWORD="$(<"${POSTGRES_PASSWORD_FILE}")"
  fi
  POSTGRES_PASSWORD="${POSTGRES_PASSWORD:-postgres}"

  # Start a temporary server on a unix socket only (no TCP listener) so the
  # role can be updated before the real server accepts connections. The socket
  # lives in /tmp because the runtime socket directory does not exist yet.
  pg_ctl -D "$PGDATA" -o "-c listen_addresses='' -c unix_socket_directories=/tmp" -w -l /tmp/nuq-entrypoint.log start
  status=0
  psql -h /tmp -v ON_ERROR_STOP=1 \
    --username "$POSTGRES_USER" \
    --dbname template1 \
    -v "role=${POSTGRES_USER}" \
    -v "pw=${POSTGRES_PASSWORD}" <<'SQL' || status=$?
ALTER ROLE :"role" WITH PASSWORD :'pw';
SQL
  pg_ctl -D "$PGDATA" -m fast -w stop || true
  exit "$status"
fi

PGDATA="${PGDATA:-/var/lib/postgresql/data}"
cmd="${1:-postgres}"

# Only reconcile when the cluster already exists and a normal server start was
# requested. A fresh data directory is initialized (and secured) by the
# upstream entrypoint below; one-off commands must pass through untouched.
if [ -s "$PGDATA/PG_VERSION" ] && { [ "$cmd" = 'postgres' ] || [ "${cmd:0:1}" = '-' ]; }; then
  if [ "$(id -u)" = '0' ]; then
    gosu postgres "$0" --firecrawl-reconcile "$@"
  else
    "$0" --firecrawl-reconcile "$@"
  fi
fi

exec "$UPSTREAM_ENTRYPOINT" "$@"
