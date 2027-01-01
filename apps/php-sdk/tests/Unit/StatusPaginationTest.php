<?php

declare(strict_types=1);

use GuzzleHttp\Psr7\Response;

/**
 * @param array<string, mixed> $body
 */
function jsonPage(array $body): Response
{
    return new Response(200, [], json_encode($body));
}

/**
 * @return list<string>
 */
function requestedUrls(ArrayObject $history): array
{
    return array_map(
        static fn (array $entry): string => (string) $entry['request']->getUri(),
        $history->getArrayCopy(),
    );
}

/**
 * @param list<\Firecrawl\Models\Document> $documents
 * @return list<string|null>
 */
function markdowns(array $documents): array
{
    return array_map(static fn ($doc) => $doc->getMarkdown(), $documents);
}

it('returns every page of a completed crawl from getCrawlStatus', function (): void {
    $history = new ArrayObject();
    $client = fakeFirecrawlClient([
        jsonPage([
            'status' => 'completed',
            'completed' => 2,
            'total' => 2,
            'next' => 'https://api.firecrawl.dev/v2/crawl/abc?skip=1',
            'data' => [['markdown' => 'one']],
        ]),
        jsonPage(['status' => 'completed', 'completed' => 2, 'total' => 2, 'data' => [['markdown' => 'two']]]),
    ], $history);

    $job = $client->getCrawlStatus('abc');

    expect(markdowns($job->getData()))->toBe(['one', 'two']);
    expect($job->getNext())->toBeNull();
    expect(requestedUrls($history))->toBe([
        'https://api.firecrawl.dev/v2/crawl/abc',
        'https://api.firecrawl.dev/v2/crawl/abc?skip=1',
    ]);
});

it('returns only the first page of a running crawl from getCrawlStatus', function (): void {
    $history = new ArrayObject();
    $client = fakeFirecrawlClient([
        jsonPage([
            'status' => 'scraping',
            'completed' => 1,
            'total' => 5,
            'next' => 'https://api.firecrawl.dev/v2/crawl/abc?skip=1',
            'data' => [['markdown' => 'one']],
        ]),
    ], $history);

    $job = $client->getCrawlStatus('abc');

    expect(markdowns($job->getData()))->toBe(['one']);
    expect($job->getNext())->toBe('https://api.firecrawl.dev/v2/crawl/abc?skip=1');
    expect(requestedUrls($history))->toBe(['https://api.firecrawl.dev/v2/crawl/abc']);
});

it('stops at the first empty page of a failed crawl', function (): void {
    // A failed or cancelled job keeps sending `next` past its last result,
    // so following it alone would never end.
    $history = new ArrayObject();
    $client = fakeFirecrawlClient([
        jsonPage([
            'status' => 'failed',
            'next' => 'https://api.firecrawl.dev/v2/crawl/abc?skip=1',
            'data' => [['markdown' => 'one']],
        ]),
        jsonPage([
            'status' => 'failed',
            'next' => 'https://api.firecrawl.dev/v2/crawl/abc?skip=1',
            'data' => [],
        ]),
    ], $history);

    $job = $client->getCrawlStatus('abc');

    expect(markdowns($job->getData()))->toBe(['one']);
    expect($job->getNext())->toBeNull();
    expect(requestedUrls($history))->toBe([
        'https://api.firecrawl.dev/v2/crawl/abc',
        'https://api.firecrawl.dev/v2/crawl/abc?skip=1',
    ]);
});

it('returns only the first page of a finished crawl when autoPaginate is false', function (): void {
    $history = new ArrayObject();
    $client = fakeFirecrawlClient([
        jsonPage([
            'status' => 'completed',
            'next' => 'https://api.firecrawl.dev/v2/crawl/abc?skip=1',
            'data' => [['markdown' => 'one']],
        ]),
    ], $history);

    $job = $client->getCrawlStatus('abc', autoPaginate: false);

    expect(markdowns($job->getData()))->toBe(['one']);
    expect($job->getNext())->toBe('https://api.firecrawl.dev/v2/crawl/abc?skip=1');
    expect(requestedUrls($history))->toHaveCount(1);
});

it('returns every page of a completed batch scrape from getBatchScrapeStatus', function (): void {
    $history = new ArrayObject();
    $client = fakeFirecrawlClient([
        jsonPage([
            'status' => 'completed',
            'next' => 'https://api.firecrawl.dev/v2/batch/scrape/abc?skip=1',
            'data' => [['markdown' => 'one']],
        ]),
        jsonPage(['status' => 'completed', 'data' => [['markdown' => 'two']]]),
    ], $history);

    $job = $client->getBatchScrapeStatus('abc');

    expect(markdowns($job->getData()))->toBe(['one', 'two']);
    expect($job->getNext())->toBeNull();
    expect(requestedUrls($history))->toBe([
        'https://api.firecrawl.dev/v2/batch/scrape/abc',
        'https://api.firecrawl.dev/v2/batch/scrape/abc?skip=1',
    ]);
});

it('returns only the first page of a finished batch scrape when autoPaginate is false', function (): void {
    $history = new ArrayObject();
    $client = fakeFirecrawlClient([
        jsonPage([
            'status' => 'completed',
            'next' => 'https://api.firecrawl.dev/v2/batch/scrape/abc?skip=1',
            'data' => [['markdown' => 'one']],
        ]),
    ], $history);

    $job = $client->getBatchScrapeStatus('abc', autoPaginate: false);

    expect(markdowns($job->getData()))->toBe(['one']);
    expect($job->getNext())->toBe('https://api.firecrawl.dev/v2/batch/scrape/abc?skip=1');
    expect(requestedUrls($history))->toHaveCount(1);
});

it('follows an empty page whose next moves on to later results', function (): void {
    $history = new ArrayObject();
    $client = fakeFirecrawlClient([
        jsonPage([
            'status' => 'completed',
            'next' => 'https://api.firecrawl.dev/v2/crawl/abc?skip=1',
            'data' => [['markdown' => 'one']],
        ]),
        jsonPage([
            'status' => 'completed',
            'next' => 'https://api.firecrawl.dev/v2/crawl/abc?skip=101',
            'data' => [],
        ]),
        jsonPage(['status' => 'completed', 'data' => [['markdown' => 'two']]]),
    ], $history);

    $job = $client->getCrawlStatus('abc');

    expect(markdowns($job->getData()))->toBe(['one', 'two']);
    expect($job->getNext())->toBeNull();
    expect(requestedUrls($history))->toHaveCount(3);
});

it('stops after a bounded run of empty pages even when next keeps moving', function (): void {
    $history = new ArrayObject();
    $responses = [jsonPage([
        'status' => 'failed',
        'next' => 'https://api.firecrawl.dev/v2/crawl/abc?skip=1',
        'data' => [['markdown' => 'one']],
    ])];
    for ($skip = 2; $skip <= 10; $skip++) {
        $responses[] = jsonPage([
            'status' => 'failed',
            'next' => "https://api.firecrawl.dev/v2/crawl/abc?skip={$skip}",
            'data' => [],
        ]);
    }
    $client = fakeFirecrawlClient($responses, $history);

    $job = $client->getCrawlStatus('abc');

    expect(markdowns($job->getData()))->toBe(['one']);
    expect($job->getNext())->toBeNull();
    expect(requestedUrls($history))->toHaveCount(4);
});

it('applies the request timeout to every page of a crawl status read', function (): void {
    $history = new ArrayObject();
    $client = fakeFirecrawlClient([
        jsonPage([
            'status' => 'completed',
            'next' => 'https://api.firecrawl.dev/v2/crawl/abc?skip=1',
            'data' => [['markdown' => 'one']],
        ]),
        jsonPage(['status' => 'completed', 'data' => [['markdown' => 'two']]]),
    ], $history);

    $client->getCrawlStatus('abc', requestTimeoutSeconds: 7.0);

    $timeouts = array_map(
        static fn (array $entry) => $entry['options']['timeout'] ?? null,
        $history->getArrayCopy(),
    );
    expect($timeouts)->toBe([7.0, 7.0]);
});

it('stops at the first empty page of a cancelled batch scrape', function (): void {
    $history = new ArrayObject();
    $client = fakeFirecrawlClient([
        jsonPage([
            'status' => 'cancelled',
            'next' => 'https://api.firecrawl.dev/v2/batch/scrape/abc?skip=1',
            'data' => [['markdown' => 'one']],
        ]),
        jsonPage([
            'status' => 'cancelled',
            'next' => 'https://api.firecrawl.dev/v2/batch/scrape/abc?skip=1',
            'data' => [],
        ]),
    ], $history);

    $job = $client->getBatchScrapeStatus('abc');

    expect(markdowns($job->getData()))->toBe(['one']);
    expect($job->getNext())->toBeNull();
    expect(requestedUrls($history))->toHaveCount(2);
});

it('fetches each page once when crawl polls to completion', function (): void {
    $history = new ArrayObject();
    $client = fakeFirecrawlClient([
        jsonPage(['success' => true, 'id' => 'abc', 'url' => 'https://api.firecrawl.dev/v2/crawl/abc']),
        jsonPage([
            'status' => 'completed',
            'next' => 'https://api.firecrawl.dev/v2/crawl/abc?skip=1',
            'data' => [['markdown' => 'one']],
        ]),
        jsonPage(['status' => 'completed', 'data' => [['markdown' => 'two']]]),
    ], $history);

    $job = $client->crawl('https://example.com', null, 1, 30);

    expect(markdowns($job->getData()))->toBe(['one', 'two']);
    expect(requestedUrls($history))->toBe([
        'https://api.firecrawl.dev/v2/crawl',
        'https://api.firecrawl.dev/v2/crawl/abc',
        'https://api.firecrawl.dev/v2/crawl/abc?skip=1',
    ]);
});
