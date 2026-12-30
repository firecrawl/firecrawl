import { readFileSync } from "fs";
import { join } from "path";
import { parse } from "yaml";

// Regression test for zombie process accumulation under self-hosted Docker
// Compose. Give orphaned descendants of the detached workers spawned by
// src/harness.ts an init process to reap them, instead of Node as PID 1.
describe("docker-compose.yaml api service", () => {
  it("enables an init process to reap detached worker subprocesses", () => {
    const composePath = join(__dirname, "../../../../docker-compose.yaml");
    const compose = readFileSync(composePath, "utf8");
    const composeConfig = parse(compose, { merge: true });

    expect(composeConfig.services?.api).toBeDefined();
    expect(composeConfig.services.api.init).toBe(true);
  });
});
