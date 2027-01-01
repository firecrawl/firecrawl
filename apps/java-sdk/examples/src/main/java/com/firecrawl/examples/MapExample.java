package com.firecrawl.examples;

import com.firecrawl.client.FirecrawlClient;
import com.firecrawl.models.MapData;
import com.firecrawl.models.MapOptions;
import java.util.List;
import java.util.Map;

/**
 * Map a site: discover URLs without scraping them.
 *
 * <pre>
 *   ./gradlew runExample -Pexample=MapExample -Pargs="https://firecrawl.dev"
 * </pre>
 */
public final class MapExample {

    public static void main(String[] args) {
        String url = ExampleSupport.arg(args, 0, "https://firecrawl.dev");

        ExampleSupport.run("Map " + url, () -> {
            FirecrawlClient client = ExampleSupport.client();

            MapData data = client.map(url, MapOptions.builder()
                    .search("docs")
                    .limit(25)
                    .build());

            List<Map<String, Object>> links = data.getLinks();
            System.out.println("discovered: " + (links == null ? 0 : links.size()) + " urls");
            if (links != null) {
                for (Map<String, Object> link : links) {
                    System.out.println("  - " + link.get("url"));
                }
            }
        });
    }
}
