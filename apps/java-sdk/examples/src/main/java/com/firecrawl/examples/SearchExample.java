package com.firecrawl.examples;

import com.firecrawl.client.FirecrawlClient;
import com.firecrawl.models.SearchData;
import com.firecrawl.models.SearchOptions;
import java.util.List;
import java.util.Map;

/**
 * Web search with optional per-result content.
 *
 * <pre>
 *   ./gradlew runExample -Pexample=SearchExample -Pargs="firecrawl java sdk"
 * </pre>
 */
public final class SearchExample {

    public static void main(String[] args) {
        // runExample splits -Pargs on spaces, so re-join them into one query.
        String query = args.length == 0 ? "firecrawl java sdk" : String.join(" ", args);

        ExampleSupport.run("Search \"" + query + "\"", () -> {
            FirecrawlClient client = ExampleSupport.client();

            SearchData data = client.search(query, SearchOptions.builder()
                    .limit(5)
                    .build());

            List<Map<String, Object>> web = data.getWeb();
            System.out.println("web results: " + (web == null ? 0 : web.size()));
            if (web != null) {
                for (Map<String, Object> hit : web) {
                    System.out.println("  - " + hit.get("title"));
                    System.out.println("    " + hit.get("url"));
                }
            }
            int news = data.getNews() == null ? 0 : data.getNews().size();
            int images = data.getImages() == null ? 0 : data.getImages().size();
            System.out.println("also: " + news + " news, " + images + " images");
        });
    }
}
