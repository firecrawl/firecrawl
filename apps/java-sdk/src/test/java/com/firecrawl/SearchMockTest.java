package com.firecrawl;

import com.firecrawl.client.FirecrawlClient;
import com.firecrawl.models.SearchData;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;

class SearchMockTest {

    @Test
    void preservesWarningAlongsideSearchResults() throws IOException {
        SearchData result = search("{\"success\":true,\"warning\":\"Image results omitted\","
                + "\"data\":{\"web\":[{\"url\":\"https://example.com\"}]}}");

        assertEquals("Image results omitted", result.getWarning());
        assertEquals("https://example.com", result.getWeb().get(0).get("url"));
    }

    @Test
    void leavesWarningAbsentWhenNotProvided() throws IOException {
        assertNull(search("{\"success\":true,\"data\":{\"web\":[]}}").getWarning());
    }

    private SearchData search(String response) throws IOException {
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/v2/search", exchange -> {
            byte[] bytes = response.getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().set("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, bytes.length);
            try (OutputStream os = exchange.getResponseBody()) {
                os.write(bytes);
            }
        });
        server.start();
        try {
            return FirecrawlClient.builder()
                    .apiKey("fc-test-key")
                    .apiUrl("http://127.0.0.1:" + server.getAddress().getPort())
                    .maxRetries(0)
                    .build()
                    .search("example");
        } finally {
            server.stop(0);
        }
    }
}
