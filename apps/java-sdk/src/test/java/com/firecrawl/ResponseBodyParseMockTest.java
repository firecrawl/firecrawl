package com.firecrawl;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.firecrawl.client.FirecrawlClient;
import com.firecrawl.errors.FirecrawlException;
import com.firecrawl.models.Document;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.jupiter.api.Assertions.*;

/**
 * 2xx JSON parsing in {@code FirecrawlHttpClient}: a leading UTF-8 BOM is stripped,
 * and a body that is not JSON fails immediately with the HTTP status instead of
 * being retried as a transport error.
 */
class ResponseBodyParseMockTest {

    private static final String JSON_BODY =
            "{\"success\":true,\"data\":{\"markdown\":\"# Hello\"}}";

    private HttpServer server;
    private FirecrawlClient client;
    private final AtomicInteger requestCount = new AtomicInteger();
    private final AtomicReference<byte[]> responseBytes = new AtomicReference<>();
    private final AtomicReference<String> contentType =
            new AtomicReference<>("application/json; charset=utf-8");

    @BeforeEach
    void setup() throws IOException {
        requestCount.set(0);
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/", exchange -> {
            requestCount.incrementAndGet();
            try (InputStream in = exchange.getRequestBody()) {
                in.readAllBytes();
            }
            byte[] bytes = responseBytes.get();
            exchange.getResponseHeaders().set("Content-Type", contentType.get());
            exchange.sendResponseHeaders(200, bytes.length);
            try (OutputStream os = exchange.getResponseBody()) {
                os.write(bytes);
            }
        });
        server.start();
        client = FirecrawlClient.builder()
                .apiKey("fc-test-key")
                .apiUrl("http://127.0.0.1:" + server.getAddress().getPort())
                .maxRetries(2)
                .backoffFactor(0.01)
                .build();
    }

    @AfterEach
    void teardown() {
        server.stop(0);
    }

    @Test
    void utf8BomPrefixedJsonParsesOnFirstAttempt() {
        responseBytes.set(("\uFEFF" + JSON_BODY).getBytes(StandardCharsets.UTF_8));

        Document doc = client.scrape("https://example.com");

        assertEquals(1, requestCount.get());
        assertEquals("# Hello", doc.getMarkdown());
    }

    @Test
    void nonJsonSuccessBodyFailsImmediatelyWithStatus() {
        contentType.set("text/html; charset=utf-8");
        responseBytes.set("<html>gateway</html>".getBytes(StandardCharsets.UTF_8));

        FirecrawlException e = assertThrows(FirecrawlException.class,
                () -> client.scrape("https://example.com"));

        assertEquals(1, requestCount.get());
        assertEquals(200, e.getStatusCode());
        assertTrue(e.getMessage().startsWith("Failed to parse response body:"),
                e.getMessage());
        assertInstanceOf(JsonProcessingException.class, e.getCause());
    }

    @Test
    void plainJsonSuccessBodyParsesOnFirstAttempt() {
        responseBytes.set(JSON_BODY.getBytes(StandardCharsets.UTF_8));

        Document doc = client.scrape("https://example.com");

        assertEquals(1, requestCount.get());
        assertEquals("# Hello", doc.getMarkdown());
    }
}
