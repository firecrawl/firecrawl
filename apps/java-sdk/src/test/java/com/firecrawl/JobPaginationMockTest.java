package com.firecrawl;

import com.firecrawl.client.FirecrawlClient;
import com.firecrawl.models.BatchScrapeJob;
import com.firecrawl.models.CrawlJob;
import com.firecrawl.models.Document;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;

import java.io.IOException;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.stream.Collectors;

import static org.junit.jupiter.api.Assertions.*;

/**
 * crawl() and batchScrape() follow the next cursor once the job is done. A
 * failed or cancelled job can keep returning a next cursor whose page is empty,
 * so pagination stops at the first empty page, and the returned job has no next
 * cursor once every page has been read.
 */
class JobPaginationMockTest {

    private HttpServer server;
    private FirecrawlClient client;
    private String base;
    private final Map<String, String> responses = new ConcurrentHashMap<>();
    private final Map<String, AtomicInteger> hits = new ConcurrentHashMap<>();

    @BeforeEach
    void setup() throws IOException {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/", exchange -> {
            String key = exchange.getRequestMethod() + " " + exchange.getRequestURI();
            hits.computeIfAbsent(key, k -> new AtomicInteger()).incrementAndGet();
            String body = responses.get(key);
            int status = body == null ? 404 : 200;
            byte[] bytes = (body == null ? "{\"success\":false,\"error\":\"unhandled " + key + "\"}" : body)
                    .getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().set("Content-Type", "application/json");
            exchange.sendResponseHeaders(status, bytes.length);
            try (OutputStream os = exchange.getResponseBody()) {
                os.write(bytes);
            }
        });
        server.start();
        base = "http://127.0.0.1:" + server.getAddress().getPort();
        client = FirecrawlClient.builder()
                .apiKey("fc-test-key")
                .apiUrl(base)
                .maxRetries(0)
                .build();
    }

    @AfterEach
    void teardown() {
        server.stop(0);
    }

    private static List<String> markdown(List<Document> docs) {
        return docs.stream().map(Document::getMarkdown).collect(Collectors.toList());
    }

    private int hitCount(String key) {
        AtomicInteger count = hits.get(key);
        return count == null ? 0 : count.get();
    }

    @Test
    @Timeout(20)
    void crawlReadsEveryPageAndClearsNext() {
        responses.put("POST /v2/crawl", "{\"success\":true,\"id\":\"crawl-pages\"}");
        responses.put("GET /v2/crawl/crawl-pages",
                "{\"status\":\"completed\",\"total\":2,\"completed\":2,"
                        + "\"next\":\"" + base + "/v2/crawl/crawl-pages?skip=1\","
                        + "\"data\":[{\"markdown\":\"# One\"}]}");
        responses.put("GET /v2/crawl/crawl-pages?skip=1",
                "{\"status\":\"completed\",\"total\":2,\"completed\":2,\"data\":[{\"markdown\":\"# Two\"}]}");

        CrawlJob job = client.crawl("https://example.com", null, 1, 10);

        assertEquals(List.of("# One", "# Two"), markdown(job.getData()));
        assertNull(job.getNext());
    }

    @Test
    @Timeout(20)
    void crawlStopsWhenAFailedJobKeepsReturningAnEmptyPage() {
        responses.put("POST /v2/crawl", "{\"success\":true,\"id\":\"crawl-failed\"}");
        responses.put("GET /v2/crawl/crawl-failed",
                "{\"status\":\"failed\",\"total\":3,\"completed\":3,"
                        + "\"next\":\"" + base + "/v2/crawl/crawl-failed?skip=1\","
                        + "\"data\":[{\"markdown\":\"# One\"}]}");
        // The cursor never advances and the page is always empty.
        responses.put("GET /v2/crawl/crawl-failed?skip=1",
                "{\"status\":\"failed\",\"total\":3,\"completed\":3,"
                        + "\"next\":\"" + base + "/v2/crawl/crawl-failed?skip=1\",\"data\":[]}");

        CrawlJob job = client.crawl("https://example.com", null, 1, 10);

        assertEquals("failed", job.getStatus());
        assertEquals(List.of("# One"), markdown(job.getData()));
        assertNull(job.getNext());
        assertEquals(1, hitCount("GET /v2/crawl/crawl-failed?skip=1"));
    }

    @Test
    @Timeout(20)
    void batchScrapeStopsWhenACancelledJobKeepsReturningAnEmptyPage() {
        responses.put("POST /v2/batch/scrape", "{\"success\":true,\"id\":\"batch-cancelled\"}");
        responses.put("GET /v2/batch/scrape/batch-cancelled",
                "{\"status\":\"cancelled\",\"total\":2,\"completed\":2,"
                        + "\"next\":\"" + base + "/v2/batch/scrape/batch-cancelled?skip=1\","
                        + "\"data\":[{\"markdown\":\"# One\"}]}");
        responses.put("GET /v2/batch/scrape/batch-cancelled?skip=1",
                "{\"status\":\"cancelled\",\"total\":2,\"completed\":2,"
                        + "\"next\":\"" + base + "/v2/batch/scrape/batch-cancelled?skip=1\",\"data\":[]}");

        BatchScrapeJob job = client.batchScrape(List.of("https://example.com"), null, 1, 10);

        assertEquals(List.of("# One"), markdown(job.getData()));
        assertNull(job.getNext());
        assertEquals(1, hitCount("GET /v2/batch/scrape/batch-cancelled?skip=1"));
    }
}
