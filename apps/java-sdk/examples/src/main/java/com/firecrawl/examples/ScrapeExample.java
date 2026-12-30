package com.firecrawl.examples;

import com.firecrawl.client.FirecrawlClient;
import com.firecrawl.models.Document;
import com.firecrawl.models.ScrapeOptions;
import java.util.List;

/**
 * Scrape one URL to Markdown and print a preview.
 *
 * <pre>
 *   ./gradlew runExample -Pexample=ScrapeExample -Pargs="https://example.com"
 * </pre>
 */
public final class ScrapeExample {

    public static void main(String[] args) {
        String url = ExampleSupport.arg(args, 0, "https://example.com");

        ExampleSupport.run("Scrape " + url, () -> {
            FirecrawlClient client = ExampleSupport.client();

            Document doc = client.scrape(url, ScrapeOptions.builder()
                    .formats(List.of("markdown"))
                    .onlyMainContent(true)
                    .build());

            System.out.println("title:    " + (doc.getMetadata() == null
                    ? "(no metadata)" : doc.getMetadata().get("title")));
            System.out.println("markdown: " + (doc.getMarkdown() == null
                    ? 0 : doc.getMarkdown().length()) + " chars");
            System.out.println();
            System.out.println(ExampleSupport.head(doc.getMarkdown(), 400));
        });
    }
}
