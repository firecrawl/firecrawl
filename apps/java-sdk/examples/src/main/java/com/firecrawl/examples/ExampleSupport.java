package com.firecrawl.examples;

import com.firecrawl.client.FirecrawlClient;
import com.firecrawl.errors.AuthenticationException;
import com.firecrawl.errors.FirecrawlException;
import com.firecrawl.errors.JobTimeoutException;
import com.firecrawl.errors.RateLimitException;

/**
 * Shared plumbing for the example programs.
 *
 * <p>Every example follows the same shape: read the API key from the
 * environment, do one meaningful call, print something a human can read, and
 * turn SDK exceptions into an actionable message instead of a stack trace.
 */
final class ExampleSupport {

    private ExampleSupport() {
    }

    /** Builds a client from FIRECRAWL_API_KEY, or explains how to set it. */
    static FirecrawlClient client() {
        try {
            return FirecrawlClient.fromEnv();
        } catch (FirecrawlException e) {
            System.err.println("No API key found.");
            System.err.println("  export FIRECRAWL_API_KEY=fc-your-api-key");
            System.err.println("  (or run with -Pfirecrawl.apiKey=fc-...)");
            // Missing credentials are an authentication failure, so run()
            // reports them with exit code 2 and not the generic 1.
            throw new AuthenticationException("FIRECRAWL_API_KEY is not set");
        }
    }

    /** Runs an example body with uniform error handling. */
    static void run(String title, ExampleBody body) {
        System.out.println("=== " + title + " ===");
        try {
            body.run();
        } catch (AuthenticationException e) {
            System.err.println("Authentication failed: check FIRECRAWL_API_KEY. " + e.getMessage());
            System.exit(2);
        } catch (RateLimitException e) {
            System.err.println("Rate limited: lower maxConcurrency or retry later. " + e.getMessage());
            System.exit(3);
        } catch (JobTimeoutException e) {
            System.err.println("Job did not finish in time: poll getCrawlStatus() again later. "
                    + e.getMessage());
            System.exit(4);
        } catch (FirecrawlException e) {
            System.err.println("Firecrawl error: " + e.getMessage());
            System.exit(1);
        }
    }

    /** Reads an optional argument, falling back to a default. */
    static String arg(String[] args, int index, String fallback) {
        return args.length > index && !args[index].isBlank() ? args[index] : fallback;
    }

    /** First N characters of a string, for console output. */
    static String head(String text, int max) {
        if (text == null) {
            return "(none)";
        }
        String oneLine = text.replaceAll("\\s+", " ").trim();
        return oneLine.length() <= max ? oneLine : oneLine.substring(0, max) + "...";
    }

    /** Body of an example that may throw SDK exceptions. */
    interface ExampleBody {
        void run();
    }
}
