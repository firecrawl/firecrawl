package com.firecrawl;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.firecrawl.client.FirecrawlClient;
import com.firecrawl.models.ScrapeOptions;
import com.firecrawl.models.VideoFormat;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.jupiter.api.Assertions.*;

/**
 * POST /v2/scrape video format serialization against a local mock HTTP server.
 */
class VideoFormatMockTest {

    private HttpServer server;
    private FirecrawlClient client;
    private final AtomicReference<String> requestBody = new AtomicReference<>();

    @BeforeEach
    void setup() throws IOException {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/", exchange -> {
            try (InputStream is = exchange.getRequestBody()) {
                requestBody.set(new String(is.readAllBytes(), StandardCharsets.UTF_8));
            }
            byte[] bytes = "{\"success\":true,\"data\":{\"video\":\"https://storage.example/video.mp4\"}}"
                    .getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().set("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, bytes.length);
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
    void testScrapeSendsVideoMaxResolution() throws IOException {
        client.scrape("https://www.youtube.com/watch?v=abc", ScrapeOptions.builder()
                .formats(List.of(VideoFormat.builder().maxResolution(VideoFormat.MaxResolution.P480).build()))
                .build());

        JsonNode formats = new ObjectMapper().readTree(requestBody.get()).get("formats");
        assertEquals(new ObjectMapper().readTree("[{\"type\":\"video\",\"maxResolution\":\"480p\"}]"), formats);
    }

    @Test
    void testScrapeOmitsVideoMaxResolutionWhenUnset() throws IOException {
        client.scrape("https://www.youtube.com/watch?v=abc", ScrapeOptions.builder()
                .formats(List.of(VideoFormat.builder().build()))
                .build());

        JsonNode formats = new ObjectMapper().readTree(requestBody.get()).get("formats");
        assertEquals(new ObjectMapper().readTree("[{\"type\":\"video\"}]"), formats);
    }
}
