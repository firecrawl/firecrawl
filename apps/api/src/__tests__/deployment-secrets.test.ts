import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(__dirname, "../../../..");

function read(relativePath: string): string {
  return readFileSync(path.join(repoRoot, relativePath), "utf8");
}

describe("deployment configuration avoids default credentials", () => {
  it("does not ship a well-known Postgres password in the Kubernetes examples", () => {
    const values = read("examples/kubernetes/firecrawl-helm/values.yaml");
    const helmDeployment = read(
      "examples/kubernetes/firecrawl-helm/templates/nuq-postgres-deployment.yaml",
    );
    const helmSecret = read(
      "examples/kubernetes/firecrawl-helm/templates/secret.yaml",
    );
    const helmConfigmap = read(
      "examples/kubernetes/firecrawl-helm/templates/configmap.yaml",
    );
    const rawConfigmap = read(
      "examples/kubernetes/cluster-install/configmap.yaml",
    );
    const rawSecret = read("examples/kubernetes/cluster-install/secret.yaml");
    const rawPostgres = read(
      "examples/kubernetes/cluster-install/nuq-postgres.yaml",
    );

    expect(values).not.toMatch(/password:\s*password\b/);
    expect(helmDeployment).not.toMatch(/default\s+"password"/);
    expect(helmDeployment).toContain("secretKeyRef");
    expect(helmSecret).toContain("NUQ_POSTGRES_PASSWORD");
    expect(helmSecret).toContain("NUQ_DATABASE_URL");
    expect(helmSecret).toContain("NUQ_DATABASE_URL_LISTEN");
    expect(helmSecret).toContain("uriComponent");
    expect(helmConfigmap).not.toContain("NUQ_DATABASE_URL");
    expect(rawConfigmap).not.toContain("postgresql://");
    expect(rawSecret).toContain("POSTGRES_PASSWORD");
    expect(rawSecret).toContain("NUQ_DATABASE_URL");
    expect(rawSecret).toContain("NUQ_DATABASE_URL_LISTEN");
    expect(rawSecret).not.toMatch(/POSTGRES_PASSWORD:\s*"?password"?/);
    expect(rawSecret).not.toContain("postgres:password@");
    expect(rawSecret).toMatch(/^\s*POSTGRES_PASSWORD:\s*"CHANGE_ME"\s*$/m);
    expect(rawSecret).toMatch(
      /^\s*NUQ_DATABASE_URL:\s*"postgresql:\/\/postgres:CHANGE_ME@nuq-postgres:5432\/postgres"\s*$/m,
    );
    expect(rawSecret).toMatch(
      /^\s*NUQ_DATABASE_URL_LISTEN:\s*"postgresql:\/\/postgres:CHANGE_ME@nuq-postgres:5432\/postgres"\s*$/m,
    );
    expect(rawPostgres).not.toMatch(/value:\s*"password"/);
    expect(rawPostgres).toContain("secretKeyRef");
  });

  it("does not hardcode the SearXNG or admin keys in source-controlled defaults", () => {
    const workflow = read(".github/workflows/test-server.yml");
    const envExample = read("apps/api/.env.example");

    expect(workflow).not.toContain("secret_key: 'fcsecret'");
    expect(workflow).toMatch(/secret_key:\s*'\$\(openssl rand -hex 32\)'/);
    expect(workflow).not.toContain("POSTGRES_PASSWORD=postgres");
    expect(workflow).not.toContain("postgres://postgres:postgres@");
    expect(envExample).not.toMatch(/^BULL_AUTH_KEY=@/m);
    expect(envExample).not.toMatch(/^[^#\n]*BULL_AUTH_KEY=/m);
    expect(envExample).toMatch(/^# BULL_AUTH_KEY=/m);
  });
});
