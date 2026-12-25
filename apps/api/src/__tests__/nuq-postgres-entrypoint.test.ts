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

type RunOptions = {
  args: Array<string>;
  pgVersion: boolean;
  psqlFails?: boolean;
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
    writeStub(bin, "pg_ctl");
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
  it("aligns the superuser password with POSTGRES_PASSWORD on an existing cluster", () => {
    const { status, calls } = runEntrypoint({
      args: ["postgres"],
      pgVersion: true,
    });

    expect(status).toBe(0);
    expect(calls).toHaveLength(4);
    // Temporary server listens on a unix socket only, then the role password
    // is updated, then the server is stopped before the real one starts.
    expect(calls[0]).toContain("pg_ctl");
    expect(calls[0]).toContain("start");
    expect(calls[0]).toContain("listen_addresses=''");
    expect(calls[1]).toContain("psql");
    expect(calls[1]).toContain("pw=s3cr'et pass");
    expect(calls[2]).toContain("pg_ctl");
    expect(calls[2]).toContain("stop");
    // Only then does the real server start via the upstream entrypoint.
    expect(calls[3]).toContain("docker-entrypoint-stub");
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
});
