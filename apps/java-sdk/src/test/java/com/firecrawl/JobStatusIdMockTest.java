package com.firecrawl;

import com.firecrawl.client.FirecrawlClient;
import com.firecrawl.models.BatchScrapeJob;
import com.firecrawl.models.CrawlJob;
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

import static org.junit.jupiter.api.Assertions.*;

/**
 * GET /v2/crawl/:id and GET /v2/batch/scrape/:id do not echo the job ID, so the
 * client carries the requested one over onto the returned job.
 */
class JobStatusIdMockTest {

    private HttpServer server;
    private FirecrawlClient client;
    private final Map<String, String> responses = new ConcurrentHashMap<>();

    @BeforeEach
    void setup() throws IOException {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/", exchange -> {
            String key = exchange.getRequestMethod() + " " + exchange.getRequestURI();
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
        client = FirecrawlClient.builder()
                .apiKey("fc-test-key")
                .apiUrl("http://127.0.0.1:" + server.getAddress().getPort())
                .maxRetries(0)
                .build();
    }

    @AfterEach
    void teardown() {
        server.stop(0);
    }

    @Test
    @Timeout(20)
    void crawlStatusAndCrawlKeepTheJobId() {
        responses.put("POST /v2/crawl", "{\"success\":true,\"id\":\"crawl-id\"}");
        // Like the API, the status response carries no id.
        responses.put("GET /v2/crawl/crawl-id",
                "{\"success\":true,\"status\":\"completed\",\"total\":1,\"completed\":1,"
                        + "\"data\":[{\"markdown\":\"# Page\"}]}");

        assertEquals("crawl-id", client.getCrawlStatus("crawl-id").getId());
        CrawlJob job = client.crawl("https://example.com", null, 1, 10);
        assertEquals("crawl-id", job.getId());
    }

    @Test
    @Timeout(20)
    void batchScrapeStatusAndBatchScrapeKeepTheJobId() {
        responses.put("POST /v2/batch/scrape", "{\"success\":true,\"id\":\"batch-id\"}");
        responses.put("GET /v2/batch/scrape/batch-id",
                "{\"success\":true,\"status\":\"completed\",\"total\":1,\"completed\":1,"
                        + "\"data\":[{\"markdown\":\"# Page\"}]}");

        assertEquals("batch-id", client.getBatchScrapeStatus("batch-id").getId());
        BatchScrapeJob job = client.batchScrape(List.of("https://example.com"), null, 1, 10);
        assertEquals("batch-id", job.getId());
    }
}
