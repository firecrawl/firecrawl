import { spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

// Exercises the startup password-reconciliation in the nuq-postgres image
// entrypoint without Docker: `pg_ctl`/`psql` are replaced by stubs that record
// their arguments. This guards the fix for the reused data-directory case where
// the superuser kept an old password and the API failed with 28P01.
const entrypoint = resolve(__dirname, "../../../nuq-postgres/entrypoint.sh");
const dockerfile = resolve(__dirname, "../../../nuq-postgres/Dockerfile");

type RunOptions = {
  args: Array<string>;
  pgVersion: boolean;
  psqlFails?: boolean;
  env?: Record<string, string | undefined>;
  passwordFileContent?: string;
  userFileContent?: string;
};

function writeStub(dir: string, name: string, body = ""): void {
  const file = join(dir, name);
  writeFileSync(
    file,
    `#!/usr/bin/env bash\necho "${name} $*" >> "$CALL_LOG"\n${body}exit 0\n`,
  );
  chmodSync(file, 0o755);
}

type RunResult = {
  status: number;
  calls: Array<string>;
};

function runEntrypoint(options: RunOptions): RunResult {
  const root = mkdtempSync(join(tmpdir(), "nuq-entry-"));
  try {
    const bin = join(root, "bin");
    const pgdata = join(root, "pgdata");
    mkdirSync(bin);
    mkdirSync(pgdata);
    if (options.pgVersion) {
      writeFileSync(join(pgdata, "PG_VERSION"), "17\n");
    }

    const log = join(root, "calls.log");
    writeFileSync(log, "");
    writeStub(
      bin,
      "pg_ctl",
      [
        'for arg in "$@"; do',
        '  case "$arg" in *hba_file=*) f="${arg##*hba_file=}"; echo "hba=$(tr -d "\\n" < "$f")" >> "$CALL_LOG";; esac',
        "done",
      ].join("\n") + "\n",
    );
    writeStub(
      bin,
      "psql",
      options.psqlFails ? "cat >/dev/null\nexit 2\n" : "cat >/dev/null\n",
    );
    writeStub(bin, "docker-entrypoint-stub");

    const env: NodeJS.ProcessEnv = {
      ...process.env,
      PATH: `${bin}:${process.env.PATH ?? ""}`,
      CALL_LOG: log,
      PGDATA: pgdata,
      POSTGRES_USER: "postgres",
      POSTGRES_PASSWORD: "s3cr'et pass",
      FIRECRAWL_NUQ_UPSTREAM_ENTRYPOINT: join(bin, "docker-entrypoint-stub"),
    };

    if (options.passwordFileContent !== undefined) {
      const file = join(root, "postgres-password");
      writeFileSync(file, options.passwordFileContent);
      delete env.POSTGRES_PASSWORD;
      env.POSTGRES_PASSWORD_FILE = file;
    }
    if (options.userFileContent !== undefined) {
      const file = join(root, "postgres-user");
      writeFileSync(file, options.userFileContent);
      delete env.POSTGRES_USER;
      env.POSTGRES_USER_FILE = file;
    }
    for (const [key, value] of Object.entries(options.env ?? {})) {
      if (value === undefined) {
        delete env[key];
      } else {
        env[key] = value;
      }
    }

    const result = spawnSync("bash", [entrypoint, ...options.args], {
      env,
      encoding: "utf8",
    });

    return {
      status: result.status ?? -1,
      calls: readFileSync(log, "utf8").trim().split("\n").filter(Boolean),
    };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

describe("nuq-postgres entrypoint", () => {
  it("keeps the base image CMD so the container starts postgres", () => {
    // Overriding ENTRYPOINT resets the inherited CMD; without this the
    // container exits immediately on every boot.
    const contents = readFileSync(dockerfile, "utf8");
    expect(contents).toContain(
      'ENTRYPOINT ["/usr/local/bin/nuq-entrypoint.sh"]',
    );
    expect(contents).toMatch(/\nCMD \["postgres"\]/);
  });

  it("aligns the superuser password with POSTGRES_PASSWORD on an existing cluster", () => {
    const { status, calls } = runEntrypoint({
      args: ["postgres"],
      pgVersion: true,
    });

    expect(status).toBe(0);
    expect(calls).toHaveLength(5);
    // Temporary server listens on a unix socket only and trusts local
    // connections through a one-shot HBA file, then the role password is
    // updated, then the server is stopped before the real one starts.
    expect(calls[0]).toContain("pg_ctl");
    expect(calls[0]).toContain("start");
    expect(calls[0]).toContain("listen_addresses=''");
    expect(calls[0]).toContain("hba_file=");
    expect(calls).toContain("hba=local all all trust");
    expect(calls[2]).toContain("psql");
    expect(calls[2]).toContain("pw=s3cr'et pass");
    expect(calls[3]).toContain("pg_ctl");
    expect(calls[3]).toContain("stop");
    // Only then does the real server start via the upstream entrypoint.
    expect(calls[4]).toContain("docker-entrypoint-stub");
  });

  it("surfaces a failed ALTER and still stops the temporary server", () => {
    const { status, calls } = runEntrypoint({
      args: ["postgres"],
      pgVersion: true,
      psqlFails: true,
    });

    expect(status).not.toBe(0);
    expect(calls.at(-1)).toContain("stop");
  });

  it("leaves a fresh data directory to the upstream entrypoint", () => {
    // No PG_VERSION means initdb still has to run, so the entrypoint must not
    // start a temporary server and instead hand straight off upstream.
    const { status, calls } = runEntrypoint({
      args: ["postgres"],
      pgVersion: false,
    });

    expect(status).toBe(0);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain("docker-entrypoint-stub");
    expect(calls[0]).not.toContain("pg_ctl");
    expect(calls[0]).not.toContain("psql");
  });

  it("leaves the role untouched when POSTGRES_PASSWORD is not configured", () => {
    const { status, calls } = runEntrypoint({
      args: ["postgres"],
      pgVersion: true,
      env: { POSTGRES_PASSWORD: undefined },
    });

    expect(status).toBe(0);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain("docker-entrypoint-stub");
    expect(calls[0]).not.toContain("pg_ctl");
  });

  it("does not reset an existing role to the Compose default when POSTGRES_PASSWORD is omitted", () => {
    // docker-compose.yaml passes POSTGRES_PASSWORD=password but marks it as
    // unconfigured, so the stored credential must be left untouched instead of
    // being reset to the "password" fallback.
    const { status, calls } = runEntrypoint({
      args: ["postgres"],
      pgVersion: true,
      env: { FIRECRAWL_NUQ_PASSWORD_CONFIGURED: "" },
    });

    expect(status).toBe(0);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain("docker-entrypoint-stub");
    expect(calls[0]).not.toContain("pg_ctl");
  });

  it("reconciles when Compose signals an explicitly configured password", () => {
    const { status, calls } = runEntrypoint({
      args: ["postgres"],
      pgVersion: true,
      env: { FIRECRAWL_NUQ_PASSWORD_CONFIGURED: "s3cr'et pass" },
    });

    expect(status).toBe(0);
    expect(calls.some(call => call.includes("psql"))).toBe(true);
  });

  it("resolves POSTGRES_PASSWORD_FILE and POSTGRES_USER_FILE", () => {
    const { status, calls } = runEntrypoint({
      args: ["postgres"],
      pgVersion: true,
      passwordFileContent: "from-file-secret",
      userFileContent: "customuser",
    });

    expect(status).toBe(0);
    expect(calls[2]).toContain("psql");
    expect(calls[2]).toContain("--username customuser");
    expect(calls[2]).toContain("role=customuser");
    expect(calls[2]).toContain("pw=from-file-secret");
  });

  it("fails when both POSTGRES_PASSWORD and POSTGRES_PASSWORD_FILE are set", () => {
    const { status, calls } = runEntrypoint({
      args: ["postgres"],
      pgVersion: true,
      env: { POSTGRES_PASSWORD_FILE: "/tmp/does-not-matter" },
    });

    expect(status).not.toBe(0);
    expect(calls).toHaveLength(0);
  });

  it("does not reconcile for help or version arguments", () => {
    const { status, calls } = runEntrypoint({
      args: ["postgres", "--version"],
      pgVersion: true,
    });

    expect(status).toBe(0);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain("docker-entrypoint-stub");
    expect(calls[0]).toContain("--version");
    expect(calls[0]).not.toContain("pg_ctl");
  });

  it("does not reconcile for one-off commands", () => {
    const { status, calls } = runEntrypoint({
      args: ["psql", "--version"],
      pgVersion: true,
    });

    expect(status).toBe(0);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain("docker-entrypoint-stub");
    expect(calls[0]).not.toContain("pg_ctl");
  });
});
