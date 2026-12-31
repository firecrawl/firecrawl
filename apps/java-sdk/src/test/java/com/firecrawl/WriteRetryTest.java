package com.firecrawl;

import com.firecrawl.client.FirecrawlClient;
import com.firecrawl.errors.FirecrawlException;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.atomic.AtomicInteger;

import static org.junit.jupiter.api.Assertions.*;

/** A 502 after a write must not replay the write; reads are still retried. */
class WriteRetryTest {

    private HttpServer server;
    private final AtomicInteger posts = new AtomicInteger();
    private final AtomicInteger gets = new AtomicInteger();
    private FirecrawlClient client;

    @BeforeEach
    void setup() throws IOException {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/", exchange -> {
            boolean get = "GET".equals(exchange.getRequestMethod());
            int n = (get ? gets : posts).incrementAndGet();
            // POST always fails; GET fails once, then succeeds.
            boolean ok = get && n > 1;
            byte[] body = (ok ? "{\"success\":true,\"status\":\"completed\",\"data\":[]}"
                    : "{\"error\":\"bad gateway\"}").getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().set("Content-Type", "application/json");
            exchange.sendResponseHeaders(ok ? 200 : 502, body.length);
            try (OutputStream os = exchange.getResponseBody()) {
                os.write(body);
            }
        });
        server.start();
        client = FirecrawlClient.builder()
                .apiKey("fc-test-key")
                .apiUrl("http://127.0.0.1:" + server.getAddress().getPort())
                .maxRetries(2)
                .backoffFactor(0.001)
                .build();
    }

    @AfterEach
    void teardown() {
        server.stop(0);
    }

    @Test
    void failedWriteIsSentOnce() {
        assertThrows(FirecrawlException.class, () -> client.startCrawl("https://example.com", null));
        assertEquals(1, posts.get());
    }

    @Test
    void failedReadIsStillRetried() {
        client.getCrawlStatus("job-1");
        assertEquals(2, gets.get());
    }
}
