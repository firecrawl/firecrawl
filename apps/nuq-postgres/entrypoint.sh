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
# Reconcile the superuser password with POSTGRES_PASSWORD on every server start so
# the configured value from `.env` is always authoritative. A fresh data
# directory is still initialized by the upstream entrypoint, and one-off
# commands (including --help/--version) pass through untouched.

set -Eeuo pipefail

UPSTREAM_ENTRYPOINT="${FIRECRAWL_NUQ_UPSTREAM_ENTRYPOINT:-/usr/local/bin/docker-entrypoint.sh}"

# Mirror the upstream entrypoint's *_FILE handling while we still have the
# privileges to read mounted secrets, before dropping to the postgres user.
resolve_env() {
  local var="$1"
  local file_var="$2"
  local default_value="${3:-}"
  local value=""
  local file=""

  case "$var" in
    POSTGRES_USER)
      value="${POSTGRES_USER:-}"
      file="${POSTGRES_USER_FILE:-}"
      ;;
    POSTGRES_PASSWORD)
      value="${POSTGRES_PASSWORD:-}"
      file="${POSTGRES_PASSWORD_FILE:-}"
      ;;
    *)
      echo "resolve_env: unsupported variable $var" >&2
      exit 1
      ;;
  esac

  if [ -n "$value" ] && [ -n "$file" ]; then
    echo "error: both $var and $file_var are set (but are exclusive)" >&2
    exit 1
  fi
  if [ -z "$value" ] && [ -n "$file" ]; then
    if [ ! -r "$file" ]; then
      echo "error: $file_var is set to $file but the file is not readable" >&2
      exit 1
    fi
    value="$(<"$file")"
  fi
  if [ -z "$value" ] && [ -n "$default_value" ]; then
    value="$default_value"
  fi

  case "$var" in
    POSTGRES_USER)
      POSTGRES_USER="$value"
      unset POSTGRES_USER_FILE || true
      ;;
    POSTGRES_PASSWORD)
      POSTGRES_PASSWORD="$value"
      unset POSTGRES_PASSWORD_FILE || true
      ;;
  esac
}

# Match the upstream entrypoint's help/version detection so those invocations
# do not start PostgreSQL or touch the role.
is_help_arg() {
  case "$1" in
    -\? | --help | --describe-config | -V | --version) return 0 ;;
  esac
  return 1
}

wants_server_start() {
  [ "$#" -gt 0 ] || return 1
  case "$1" in
    postgres) ;;
    -*) ;;
    *) return 1 ;;
  esac
  local arg
  for arg in "$@"; do
    if is_help_arg "$arg"; then
      return 1
    fi
  done
  return 0
}

# Internal mode: reconcile the password against an existing cluster and exit.
# Invoked as the postgres user so pg_ctl and the unix-socket connection work.
if [ "${1:-}" = "--firecrawl-reconcile" ]; then
  shift

  PGDATA="${PGDATA:-/var/lib/postgresql/data}"
  POSTGRES_USER="${POSTGRES_USER:-postgres}"

  if [ -z "${POSTGRES_PASSWORD:-}" ]; then
    exit 0
  fi

  mkdir -p /run/postgresql 2>/dev/null || true

  # The cluster's own pg_hba.conf may require a password on the unix socket,
  # which we do not know before resetting it. Run the temporary server with a
  # one-shot socket-only HBA that trusts local connections, then remove it.
  hba_file="$(mktemp /tmp/nuq-entrypoint-hba.XXXXXX)"
  trap 'rm -f "$hba_file"' EXIT
  printf 'local all all trust\n' > "$hba_file"

  # Start a temporary server with no TCP listener so the role can be updated
  # before the real server accepts connections.
  pg_ctl -D "$PGDATA" -o "-c listen_addresses='' -c hba_file=$hba_file" -w -l /tmp/nuq-entrypoint.log start
  status=0
  psql -v ON_ERROR_STOP=1 \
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

# Only reconcile when the cluster already exists and a normal server start was
# requested. A fresh data directory is initialized (and secured) by the
# upstream entrypoint below.
if [ -s "$PGDATA/PG_VERSION" ] && wants_server_start "$@"; then
  resolve_env POSTGRES_USER POSTGRES_USER_FILE postgres
  resolve_env POSTGRES_PASSWORD POSTGRES_PASSWORD_FILE
  export POSTGRES_USER
  export POSTGRES_PASSWORD

  # Without a configured password leave the existing role untouched, matching
  # the upstream entrypoint which does not re-apply credentials on an existing
  # cluster. Docker Compose always passes POSTGRES_PASSWORD (falling back to
  # "postgres") and signals whether the operator actually set it through
  # FIRECRAWL_NUQ_PASSWORD_CONFIGURED, so a reused volume is not silently reset
  # to the Compose default.
  reconcile_password="yes"
  if [ -n "${FIRECRAWL_NUQ_PASSWORD_CONFIGURED+x}" ] && [ -z "${FIRECRAWL_NUQ_PASSWORD_CONFIGURED:-}" ]; then
    reconcile_password="no"
  fi

  if [ "$reconcile_password" = "yes" ] && [ -n "${POSTGRES_PASSWORD:-}" ]; then
    if [ "$(id -u)" = '0' ]; then
      mkdir -p /run/postgresql
      chown postgres:postgres /run/postgresql
      chmod 3775 /run/postgresql 2>/dev/null || true
      gosu postgres "$0" --firecrawl-reconcile "$@"
    else
      "$0" --firecrawl-reconcile "$@"
    fi
  elif [ "$reconcile_password" = "no" ]; then
    echo "nuq-postgres: POSTGRES_PASSWORD is not set; leaving the existing role untouched" >&2
  fi
fi

exec "$UPSTREAM_ENTRYPOINT" "$@"
