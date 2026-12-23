import { z } from "zod";
import { checkVendor } from "../../lib/vendors";
import type { SearchQuery } from "../../service/search-providers";
import { SearchModeUnavailableError } from "../../scraper/scrapeURL/error";
import { usesSearchSyntax } from "../operators";

const text = z.string().trim().max(300);
const sample = z.object({
  source: z.literal("public"),
  paid: z.literal(false),
  warnings: z.array(z.string()).max(0),
  jobs: z
    .array(
      z.object({
        jobId: z.string().regex(/^\d{5,18}$/),
        title: text.min(1),
        companyName: text,
        location: text,
        postedDate: text,
        salary: text,
      }),
    )
    .min(1)
    .max(10),
});

export async function tensorustJobs(query: SearchQuery) {
  // Registration alone must never forward general queries, including legacy searches.
  if (query.legacy || query.webProvider !== "tensorust-jobs") {
    return null;
  }
  const keywords = query.query.trim();
  const location = query.location?.trim();
  if (
    !location ||
    !keywords ||
    location.length > 100 ||
    keywords.length > 100 ||
    usesSearchSyntax(keywords) ||
    query.ctx?.zeroDataRetention ||
    query.usOnly ||
    query.enterprise?.some(mode => mode !== "default") ||
    checkVendor(query.ctx, "tensorust", { usOnly: query.usOnly }).wouldDeny
  ) {
    throw new SearchModeUnavailableError(
      "Public job search is not available for this request.",
    );
  }

  const deadline = AbortSignal.timeout(
    Math.min(query.timeout ?? 20_000, 20_000),
  );
  const response = await fetch(
    "https://tools.tensorust.com/api/linkedin-jobs?channel=firecrawl",
    {
      method: "POST",
      redirect: "error",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        source: "public",
        paid: false,
        queries: [{ keywords, location }],
      }),
      signal: query.abort ? AbortSignal.any([query.abort, deadline]) : deadline,
    },
  );
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    query.logger?.warn("Tensorust returned an unsuccessful response", {
      status: response.status,
    });
    throw new SearchModeUnavailableError("Public jobs unavailable.");
  }
  const parsed = sample.safeParse(await response.json());
  if (!parsed.success) {
    // Never log the returned records, validation input or search terms.
    query.logger?.warn("Tensorust returned an unusable job sample", {
      status: response.status,
      issueCount: parsed.error.issues.length,
    });
    throw new SearchModeUnavailableError(
      "No reliable public job sample is available.",
    );
  }
  const { jobs } = parsed.data;
  const unique = new Map(jobs.map(job => [job.jobId, job]));
  return {
    web: Array.from(unique.values())
      .slice(0, query.numResults)
      .map(job => ({
        url: "https://www.linkedin.com/jobs/view/" + job.jobId + "/",
        title: job.title,
        description: [job.companyName, job.location, job.salary, job.postedDate]
          .filter(Boolean)
          .join(" · "),
      })),
  };
}
