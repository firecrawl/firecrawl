import type { config } from "./config";

// The prefetch worker marks queued jobs active and hands them to the NuQ
// workers through RabbitMQ. Without RabbitMQ it cannot hand them over, and the
// workers, which then take queued jobs from Postgres, never see those jobs.
export function shouldStartNuqPrefetchWorker(
  nuqConfig: Pick<typeof config, "NUQ_BACKEND" | "NUQ_RABBITMQ_URL">,
): boolean {
  return nuqConfig.NUQ_BACKEND !== "fdb" && !!nuqConfig.NUQ_RABBITMQ_URL;
}
