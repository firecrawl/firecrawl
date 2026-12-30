package com.firecrawl.examples;

import com.firecrawl.client.FirecrawlClient;
import com.firecrawl.models.CrawlJob;
import com.firecrawl.models.CrawlOptions;
import com.firecrawl.models.CrawlResponse;
import com.firecrawl.models.Document;

/**
 * Crawl a site: start the job, poll it yourself, then print the pages.
 *
 * <p>The SDK also ships a blocking {@code client.crawl(url, options)} helper,
 * but polling is what you want in a service: the job id survives a restart and
 * you can show progress to a user.
 *
 * <pre>
 *   ./gradlew runExample -Pexample=CrawlExample -Pargs="https://docs.firecrawl.dev"
 * </pre>
 */
public final class CrawlExample {

    private static final int POLL_SECONDS = 2;
    private static final int MAX_POLLS = 30;

    public static void main(String[] args) {
        String url = ExampleSupport.arg(args, 0, "https://docs.firecrawl.dev");

        ExampleSupport.run("Crawl " + url, () -> {
            FirecrawlClient client = ExampleSupport.client();

            CrawlResponse started = client.startCrawl(url, CrawlOptions.builder()
                    .limit(10)
                    .maxDiscoveryDepth(2)
                    .build());

            String jobId = started.getId();
            if (jobId == null) {
                System.err.println("Crawl was rejected (no job id returned).");
                return;
            }
            System.out.println("job: " + jobId);

            CrawlJob job = null;
            for (int i = 0; i < MAX_POLLS; i++) {
                job = client.getCrawlStatus(jobId);
                System.out.printf("  poll %2d: status=%s completed=%d/%d%n",
                        i + 1, job.getStatus(), job.getCompleted(), job.getTotal());
                if (job.isDone()) {
                    break;
                }
                sleep();
            }

            if (job == null || !job.isDone()) {
                System.out.println("Still running - poll again with getCrawlStatus(\"" + jobId + "\")");
                return;
            }
            if ("failed".equals(job.getStatus())) {
                System.err.println("Crawl failed: " + client.getCrawlErrors(jobId));
                return;
            }

            System.out.println("pages: " + (job.getData() == null ? 0 : job.getData().size()));
            if (job.getData() != null) {
                for (Document doc : job.getData()) {
                    System.out.println("  - " + urlOf(doc));
                }
            }
        });
    }

    private static String urlOf(Document doc) {
        Object source = doc.getMetadata() == null ? null : doc.getMetadata().get("sourceURL");
        return source == null ? "(unknown url)" : source.toString();
    }

    private static void sleep() {
        try {
            Thread.sleep(POLL_SECONDS * 1000L);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }
}
