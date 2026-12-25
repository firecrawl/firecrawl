import { describe, expect, it } from "vitest";
import { shouldStartNuqPrefetchWorker } from "./harness-helpers";

describe("shouldStartNuqPrefetchWorker", () => {
  const rabbitUrl = "amqp://localhost:5672";

  it("starts the prefetch worker on the Postgres backend with RabbitMQ", () => {
    expect(
      shouldStartNuqPrefetchWorker({
        NUQ_BACKEND: undefined,
        NUQ_RABBITMQ_URL: rabbitUrl,
      }),
    ).toBe(true);
    expect(
      shouldStartNuqPrefetchWorker({
        NUQ_BACKEND: "pg",
        NUQ_RABBITMQ_URL: rabbitUrl,
      }),
    ).toBe(true);
  });

  it("does not start the prefetch worker without RabbitMQ", () => {
    expect(
      shouldStartNuqPrefetchWorker({
        NUQ_BACKEND: undefined,
        NUQ_RABBITMQ_URL: undefined,
      }),
    ).toBe(false);
    expect(
      shouldStartNuqPrefetchWorker({ NUQ_BACKEND: "pg", NUQ_RABBITMQ_URL: "" }),
    ).toBe(false);
  });

  it("does not start the prefetch worker on the FoundationDB backend", () => {
    expect(
      shouldStartNuqPrefetchWorker({
        NUQ_BACKEND: "fdb",
        NUQ_RABBITMQ_URL: rabbitUrl,
      }),
    ).toBe(false);
  });
});
