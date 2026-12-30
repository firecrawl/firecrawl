package com.firecrawl.examples;

import com.firecrawl.client.FirecrawlClient;
import com.firecrawl.errors.FirecrawlException;
import com.firecrawl.errors.JobTimeoutException;
import com.firecrawl.models.BatchScrapeJob;
import com.firecrawl.models.BatchScrapeOptions;
import com.firecrawl.models.BatchScrapeResponse;
import com.firecrawl.models.Document;
import com.firecrawl.models.ScrapeOptions;
import java.util.List;

/**
 * Batch scrape a short list of URLs, polling until the batch is done.
 *
 * <pre>
 *   ./gradlew runExample -Pexample=BatchScrapeExample
 * </pre>
 */
public final class BatchScrapeExample {

    private static final int POLL_SECONDS = 2;
    private static final int MAX_POLLS = 30;

    public static void main(String[] args) {
        List<String> urls = List.of(
                "https://example.com",
                "https://www.python.org",
                "https://go.dev");

        ExampleSupport.run("Batch scrape " + urls.size() + " urls", () -> {
            FirecrawlClient client = ExampleSupport.client();

            BatchScrapeResponse started = client.startBatchScrape(urls, BatchScrapeOptions.builder()
                    .maxConcurrency(2)
                    .options(ScrapeOptions.builder()
                            .formats(List.of("markdown"))
                            .build())
                    .build());
            String jobId = started.getId();
            System.out.println("job: " + jobId);

            BatchScrapeJob job = null;
            for (int i = 0; i < MAX_POLLS; i++) {
                job = client.getBatchScrapeStatus(jobId);
                System.out.printf("  poll %2d: status=%s completed=%d/%d%n",
                        i + 1, job.getStatus(), job.getCompleted(), job.getTotal());
                if (job.isDone()) {
                    break;
                }
                try {
                    Thread.sleep(POLL_SECONDS * 1000L);
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                    throw new FirecrawlException("interrupted while polling the batch job");
                }
            }

            if (job == null || !job.isDone()) {
                throw new JobTimeoutException(jobId, MAX_POLLS * POLL_SECONDS, "batch scrape");
            }
            if (!"completed".equals(job.getStatus())) {
                throw new FirecrawlException("batch " + jobId + " ended with status "
                        + job.getStatus() + ": " + client.getBatchScrapeErrors(jobId));
            }
            if (job.getData() != null) {
                for (Document doc : job.getData()) {
                    Object source = doc.getMetadata() == null ? null : doc.getMetadata().get("sourceURL");
                    System.out.println("  - " + source + " (" + (doc.getMarkdown() == null
                            ? 0 : doc.getMarkdown().length()) + " chars)");
                }
            }
        });
    }
}
