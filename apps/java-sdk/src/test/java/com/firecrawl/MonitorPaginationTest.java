package com.firecrawl;

import com.firecrawl.client.FirecrawlClient;
import com.firecrawl.errors.FirecrawlException;
import com.firecrawl.models.MonitorCheckDetail;
import com.firecrawl.models.MonitorCheckPage;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.TimeUnit;

import static java.util.stream.Collectors.toList;
import static org.junit.jupiter.api.Assertions.*;

class MonitorPaginationTest {
    private static final String PATH = "/v2/monitor/m/checks/c";
    private final Map<String, String> responses = new ConcurrentHashMap<>();
    private final List<String> requests = new CopyOnWriteArrayList<>();
    private HttpServer server;
    private FirecrawlClient client;

    @BeforeEach
    void setup() throws IOException {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/", exchange -> {
            String uri = exchange.getRequestURI().toString();
            requests.add(uri);
            // Serve each URL once so a pagination loop fails the test immediately.
            String response = responses.remove(uri);
            if (response == null) {
                exchange.sendResponseHeaders(404, -1);
                exchange.close();
                return;
            }
            byte[] bytes = response.getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().set("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, bytes.length);
            try (var out = exchange.getResponseBody()) {
                out.write(bytes);
            }
        });
        server.start();
        client = FirecrawlClient.builder()
                .apiUrl("http://127.0.0.1:" + server.getAddress().getPort())
                .apiKey("fc-test-key")
                .maxRetries(0)
                .build();
    }

    @AfterEach
    void teardown() {
        server.stop(0);
    }

    private void page(String url, String id, String next) {
        String item = id == null ? "" : "{\"id\":\"" + id + "\"}";
        String cursor = next == null ? "" : ",\"next\":\"" + next + "\"";
        responses.put(url, "{\"success\":true,\"data\":{\"pages\":[" + item + "]" + cursor + "}}");
    }

    private static List<String> ids(MonitorCheckDetail check) {
        return check.getPages().stream().map(MonitorCheckPage::getId).collect(toList());
    }

    @Test
    void stopsBeforeFetchingTheSamePageTwice() {
        String second = PATH + "?skip=1";
        page(PATH, "a", second);
        page(second, "b", second);

        MonitorCheckDetail check = client.getMonitorCheck("m", "c");

        assertEquals(List.of("a", "b"), ids(check));
        assertNull(check.getNext());
        assertEquals(List.of(PATH, second), requests);
    }

    @Test
    void asyncStopsWhenAnAbsoluteCursorReturnsToAnEarlierRelativePage() throws Exception {
        String second = PATH + "?skip=1";
        String third = PATH + "?skip=2";
        page(PATH, "a", second);
        page(second, "b", third);
        page(third, "c", "https://api.firecrawl.dev" + second);

        MonitorCheckDetail check = client.getMonitorCheckAsync("m", "c", null, null, null)
                .get(5, TimeUnit.SECONDS);

        assertEquals(List.of("a", "b", "c"), ids(check));
        assertNull(check.getNext());
        assertEquals(List.of(PATH, second, third), requests);
    }

    @Test
    void recognizesTheInitialRequestIncludingItsQuery() {
        String first = PATH + "?limit=1&skip=0&status=changed";
        page(first, null, first);

        MonitorCheckDetail check = client.getMonitorCheck("m", "c", 1, 0, "changed");

        assertTrue(check.getPages().isEmpty());
        assertNull(check.getNext());
        assertEquals(List.of(first), requests);
    }

    @Test
    void followsAnEmptyPageWhenTheCursorAdvances() {
        page(PATH, "a", PATH + "?skip=1");
        page(PATH + "?skip=1", null, PATH + "?skip=2");
        page(PATH + "?skip=2", "b", null);

        assertEquals(List.of("a", "b"), ids(client.getMonitorCheck("m", "c")));
    }

    @Test
    void manualPaginationLeavesTheCursorUntouched() {
        page(PATH, "a", PATH + "?skip=1");

        MonitorCheckDetail check = client.getMonitorCheck("m", "c", null, null, null, false);

        assertEquals(List.of("a"), ids(check));
        assertEquals(PATH + "?skip=1", check.getNext());
        assertEquals(List.of(PATH), requests);
    }

    @Test
    void propagatesAnErrorFetchingANewPage() {
        page(PATH, "a", PATH + "?skip=1");

        FirecrawlException error = assertThrows(FirecrawlException.class, () -> client.getMonitorCheck("m", "c"));
        assertEquals(404, error.getStatusCode());
    }
}
