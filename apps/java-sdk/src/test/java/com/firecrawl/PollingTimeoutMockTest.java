package com.firecrawl;

import com.firecrawl.client.FirecrawlClient;
import com.firecrawl.errors.JobTimeoutException;
import com.firecrawl.models.AgentOptions;
import com.firecrawl.models.BatchScrapeOptions;
import com.firecrawl.models.CrawlOptions;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;

import java.io.IOException;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.Collections;
import java.util.concurrent.atomic.AtomicInteger;

import static org.junit.jupiter.api.Assertions.*;

/**
 * Verifies that waiting for a job respects timeoutSec when the poll interval is longer.
 */
class PollingTimeoutMockTest {

    private static final int POLL_INTERVAL_SEC = 30;
    private static final int TIMEOUT_SEC = 1;
    private static final Duration LIMIT = Duration.ofSeconds(5);

    private HttpServer api;
    private final AtomicInteger statusChecks = new AtomicInteger();
    private volatile int doneAtCheck;

    enum Job {
        CRAWL {
            @Override
            String waitFor(FirecrawlClient client, int timeoutSec) {
                return client.crawl("https://example.com", CrawlOptions.builder().build(),
                        POLL_INTERVAL_SEC, timeoutSec).getStatus();
            }
        },
        BATCH_SCRAPE {
            @Override
            String waitFor(FirecrawlClient client, int timeoutSec) {
                return client.batchScrape(Collections.singletonList("https://example.com"),
                        BatchScrapeOptions.builder().build(), POLL_INTERVAL_SEC, timeoutSec).getStatus();
            }
        },
        AGENT {
            @Override
            String waitFor(FirecrawlClient client, int timeoutSec) {
                return client.agent(AgentOptions.builder().prompt("test").build(),
                        POLL_INTERVAL_SEC, timeoutSec).getStatus();
            }
        };

        abstract String waitFor(FirecrawlClient client, int timeoutSec);
    }

    @BeforeEach
    void setup() throws IOException {
        api = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        api.createContext("/", this::handle);
        api.start();
    }

    @AfterEach
    void teardown() {
        api.stop(0);
    }

    @ParameterizedTest
    @EnumSource(Job.class)
    void returnsJobThatFinishesBeforeTheTimeout(Job job) {
        doneAtCheck = 2;

        String status = assertTimeoutPreemptively(LIMIT, () -> job.waitFor(client(), TIMEOUT_SEC));

        assertEquals("completed", status);
        assertEquals(2, statusChecks.get());
    }

    @ParameterizedTest
    @EnumSource(Job.class)
    void throwsAtTheTimeoutInsteadOfAfterThePollInterval(Job job) {
        doneAtCheck = Integer.MAX_VALUE;

        JobTimeoutException error = assertTimeoutPreemptively(LIMIT,
                () -> assertThrows(JobTimeoutException.class, () -> job.waitFor(client(), TIMEOUT_SEC)));

        assertEquals("job-1", error.getJobId());
        assertEquals(TIMEOUT_SEC, error.getTimeoutSeconds());
    }

    @ParameterizedTest
    @EnumSource(Job.class)
    void checksTheJobOnceWhenTheTimeoutIsZero(Job job) {
        doneAtCheck = 1;

        String status = assertTimeoutPreemptively(LIMIT, () -> job.waitFor(client(), 0));

        assertEquals("completed", status);
        assertEquals(1, statusChecks.get());
    }

    private FirecrawlClient client() {
        return FirecrawlClient.builder()
                .apiKey("fc-test-key")
                .apiUrl("http://127.0.0.1:" + api.getAddress().getPort())
                .build();
    }

    private void handle(HttpExchange exchange) throws IOException {
        String body;
        if ("POST".equals(exchange.getRequestMethod())) {
            body = "{\"success\":true,\"id\":\"job-1\"}";
        } else {
            boolean done = statusChecks.incrementAndGet() >= doneAtCheck;
            body = "{\"success\":true,\"status\":\"" + (done ? "completed" : "processing") + "\"}";
        }
        byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
        exchange.getResponseHeaders().set("Content-Type", "application/json");
        exchange.sendResponseHeaders(200, bytes.length);
        try (OutputStream os = exchange.getResponseBody()) {
            os.write(bytes);
        }
    }
}
