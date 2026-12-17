<?php

declare(strict_types=1);

use Firecrawl\Client\FirecrawlClient;
use Firecrawl\Client\FirecrawlHttpClient;
use Firecrawl\Exceptions\FirecrawlException;
use GuzzleHttp\Client;
use GuzzleHttp\Handler\MockHandler;
use GuzzleHttp\HandlerStack;
use GuzzleHttp\Middleware;
use GuzzleHttp\Psr7\Response;

/**
 * @param list<Response> $responses
 */
function paginationClient(string $apiUrl, array $responses, ArrayObject $history): FirecrawlClient
{
    $stack = HandlerStack::create(new MockHandler($responses));
    $stack->push(Middleware::history($history));

    return FirecrawlClient::create(
        apiKey: 'fc-test',
        apiUrl: $apiUrl,
        maxRetries: 0,
        httpClient: new Client(['handler' => $stack, 'http_errors' => false]),
    );
}

function jsonResponse(array $body): Response
{
    return new Response(200, [], json_encode($body, JSON_THROW_ON_ERROR));
}

/**
 * @return list<string>
 */
function recordedUrls(ArrayObject $history): array
{
    $urls = [];
    foreach ($history as $entry) {
        $urls[] = (string) $entry['request']->getUri();
    }

    return $urls;
}

function assertCredentialsStayOnOrigin(ArrayObject $history, string $host): void
{
    expect($history)->not->toBeEmpty();

    foreach ($history as $entry) {
        $uri = $entry['request']->getUri();
        expect($uri->getHost())->toBe($host)
            ->and((string) $uri)->not->toContain('evil.example')
            ->and((string) $uri)->not->toContain('user:pass')
            ->and($entry['request']->getHeaderLine('Authorization'))->toBe('Bearer fc-test');
    }
}

it('pins absolute, relative, and protocol-relative next urls onto the api origin', function (
    string $apiUrl,
    string $next,
    string $expected,
): void {
    expect(FirecrawlHttpClient::pinToApiOrigin($apiUrl, $next))->toBe($expected);
})->with([
    'same origin' => [
        'https://firecrawl.example.com',
        'https://firecrawl.example.com/v2/crawl/123?skip=50',
        'https://firecrawl.example.com/v2/crawl/123?skip=50',
    ],
    'reverse proxy scheme and port' => [
        'https://firecrawl.example.com',
        'http://internal:3002/v2/crawl/123?skip=50',
        'https://firecrawl.example.com/v2/crawl/123?skip=50',
    ],
    'foreign host' => [
        'https://firecrawl.example.com',
        'https://evil.example/v2/crawl/123?skip=50',
        'https://firecrawl.example.com/v2/crawl/123?skip=50',
    ],
    'userinfo and fragment stripped' => [
        'https://firecrawl.example.com',
        'https://user:pass@evil.example/v2/crawl/123?skip=50#frag',
        'https://firecrawl.example.com/v2/crawl/123?skip=50',
    ],
    'foreign port and scheme dropped' => [
        'https://firecrawl.example.com',
        'http://evil.example:8443/v2/crawl/123?skip=50',
        'https://firecrawl.example.com/v2/crawl/123?skip=50',
    ],
    'uppercase scheme and host' => [
        'https://firecrawl.example.com',
        'HTTP://EVIL.EXAMPLE/v2/crawl/123?skip=50',
        'https://firecrawl.example.com/v2/crawl/123?skip=50',
    ],
    'encoded query preserved' => [
        'https://firecrawl.example.com',
        'https://evil.example/v2/crawl/123?skip=50&cursor=a%2Fb',
        'https://firecrawl.example.com/v2/crawl/123?skip=50&cursor=a%2Fb',
    ],
    'empty path becomes slash' => [
        'https://firecrawl.example.com',
        'https://evil.example?skip=50',
        'https://firecrawl.example.com/?skip=50',
    ],
    'surrounding whitespace trimmed then pinned' => [
        'https://firecrawl.example.com',
        "  https://evil.example/v2/crawl/123?skip=50\n",
        'https://firecrawl.example.com/v2/crawl/123?skip=50',
    ],
    'root-relative cursor' => [
        'https://firecrawl.example.com',
        '/v2/crawl/123?skip=50',
        'https://firecrawl.example.com/v2/crawl/123?skip=50',
    ],
    'non-root relative cursor' => [
        'https://firecrawl.example.com',
        'v2/crawl/123?skip=50',
        'https://firecrawl.example.com/v2/crawl/123?skip=50',
    ],
    'non-root relative keeps api path prefix' => [
        'https://firecrawl.example.com/api/v1',
        'v2/crawl/123?skip=50',
        'https://firecrawl.example.com/api/v1/v2/crawl/123?skip=50',
    ],
    'root-relative ignores api path prefix' => [
        'https://firecrawl.example.com/api/v1',
        '/v2/crawl/123?skip=50',
        'https://firecrawl.example.com/v2/crawl/123?skip=50',
    ],
    'protocol-relative cursor' => [
        'https://firecrawl.example.com/api/v1',
        '//evil.example/v2/crawl/123?skip=50',
        'https://firecrawl.example.com/v2/crawl/123?skip=50',
    ],
    'protocol-relative userinfo and fragment stripped' => [
        'https://firecrawl.example.com',
        '//user:pass@evil.example/v2/crawl/123?skip=50#frag',
        'https://firecrawl.example.com/v2/crawl/123?skip=50',
    ],
    'relative dot segments resolved under prefix' => [
        'https://firecrawl.example.com/api/v1',
        'v2/../crawl/123?skip=50',
        'https://firecrawl.example.com/api/v1/crawl/123?skip=50',
    ],
    'self-hosted http origin keeps scheme and port' => [
        'http://internal:3002',
        'https://evil.example/v2/crawl/123?skip=50',
        'http://internal:3002/v2/crawl/123?skip=50',
    ],
    'self-hosted relative cursor' => [
        'http://localhost:3002/prefix',
        'v2/crawl/123?skip=50',
        'http://localhost:3002/prefix/v2/crawl/123?skip=50',
    ],
    'api userinfo is not copied onto the cursor' => [
        'https://user:secret@firecrawl.example.com/prefix',
        'https://evil.example/v2/crawl/123?skip=50',
        'https://firecrawl.example.com/v2/crawl/123?skip=50',
    ],
]);

it('rejects empty, malformed, and non-http pagination urls', function (string $next, string $message): void {
    expect(fn () => FirecrawlHttpClient::pinToApiOrigin('https://firecrawl.example.com', $next))
        ->toThrow(FirecrawlException::class, $message);
})->with([
    'empty' => ['', 'Pagination URL is empty.'],
    'whitespace' => ['   ', 'Pagination URL is empty.'],
    'javascript' => ['javascript:alert(1)', 'http or https'],
    'javascript with nested url' => ['javascript:https://evil.example/x', 'http or https'],
    'file' => ['file:///etc/passwd', 'http or https'],
    'file with host' => ['file://evil.example/etc/passwd', 'http or https'],
    'ftp' => ['ftp://files.example/a', 'http or https'],
    'data' => ['data:text/html,hi', 'http or https'],
    'fragment only' => ['#frag', 'malformed'],
    'embedded space' => ['not a url', 'malformed'],
    'missing host' => ['http://', 'malformed'],
    'empty authority' => ['https:///v2/crawl', 'malformed'],
    'embedded newline' => ["https://evil.example/v2/crawl/123?skip=50\n.example", 'malformed'],
]);

it('rejects a non-absolute api url', function (): void {
    expect(fn () => FirecrawlHttpClient::pinToApiOrigin('/v2', 'https://evil.example/v2/crawl/123'))
        ->toThrow(FirecrawlException::class, 'API URL must be an absolute http(s) URL.');
    expect(fn () => FirecrawlHttpClient::pinToApiOrigin('ftp://files.example', 'https://evil.example/v2/crawl/123'))
        ->toThrow(FirecrawlException::class, 'API URL must be an absolute http(s) URL.');
});

it('follows pinned next urls for crawl, batch scrape, and monitor checks', function (
    string $apiUrl,
    string $next,
    string $expected,
): void {
    $host = (string) parse_url($apiUrl, PHP_URL_HOST);

    $crawlHistory = new ArrayObject();
    $crawl = paginationClient($apiUrl, [
        jsonResponse(['success' => true, 'id' => 'job-1']),
        jsonResponse([
            'status' => 'completed',
            'data' => [['markdown' => 'crawl-1']],
            'next' => $next,
        ]),
        jsonResponse([
            'status' => 'completed',
            'data' => [['markdown' => 'crawl-2']],
        ]),
    ], $crawlHistory);

    $crawlJob = $crawl->crawl('https://example.com', pollIntervalSec: 1, timeoutSec: 30);
    expect(array_map(
        static fn ($document) => $document->getMarkdown(),
        $crawlJob->getData(),
    ))->toBe(['crawl-1', 'crawl-2']);
    expect(recordedUrls($crawlHistory)[2])->toBe($expected);
    assertCredentialsStayOnOrigin($crawlHistory, $host);

    $batchHistory = new ArrayObject();
    $batch = paginationClient($apiUrl, [
        jsonResponse(['success' => true, 'id' => 'batch-1']),
        jsonResponse([
            'status' => 'completed',
            'data' => [['markdown' => 'batch-1']],
            'next' => $next,
        ]),
        jsonResponse([
            'status' => 'completed',
            'data' => [['markdown' => 'batch-2']],
        ]),
    ], $batchHistory);

    $batchJob = $batch->batchScrape(['https://example.com'], pollIntervalSec: 1, timeoutSec: 30);
    expect(array_map(
        static fn ($document) => $document->getMarkdown(),
        $batchJob->getData(),
    ))->toBe(['batch-1', 'batch-2']);
    expect(recordedUrls($batchHistory)[2])->toBe($expected);
    assertCredentialsStayOnOrigin($batchHistory, $host);

    $monitorHistory = new ArrayObject();
    $monitor = paginationClient($apiUrl, [
        jsonResponse([
            'data' => [
                'id' => 'check-1',
                'pages' => [['url' => 'https://example.com/a']],
            ],
            'next' => $next,
        ]),
        jsonResponse([
            'data' => [
                'pages' => [['url' => 'https://example.com/b']],
            ],
        ]),
    ], $monitorHistory);

    $detail = $monitor->getMonitorCheck('mon-1', 'check-1');
    expect($detail->getPages())->toBe([
        ['url' => 'https://example.com/a'],
        ['url' => 'https://example.com/b'],
    ]);
    expect($detail->getNext())->toBeNull();
    expect(recordedUrls($monitorHistory)[1])->toBe($expected);
    assertCredentialsStayOnOrigin($monitorHistory, $host);
})->with([
    'reverse proxy' => [
        'https://firecrawl.example.com',
        'http://internal:3002/v2/crawl/123?skip=50',
        'https://firecrawl.example.com/v2/crawl/123?skip=50',
    ],
    'foreign host' => [
        'https://firecrawl.example.com',
        'https://evil.example/v2/crawl/123?skip=50',
        'https://firecrawl.example.com/v2/crawl/123?skip=50',
    ],
    'userinfo and fragment' => [
        'https://firecrawl.example.com',
        'https://user:pass@evil.example/v2/crawl/123?skip=50#frag',
        'https://firecrawl.example.com/v2/crawl/123?skip=50',
    ],
    'relative with api prefix' => [
        'https://firecrawl.example.com/api/v1',
        'v2/crawl/123?skip=50',
        'https://firecrawl.example.com/api/v1/v2/crawl/123?skip=50',
    ],
    'root-relative with api prefix' => [
        'https://firecrawl.example.com/api/v1',
        '/v2/crawl/123?skip=50',
        'https://firecrawl.example.com/v2/crawl/123?skip=50',
    ],
    'protocol-relative' => [
        'https://firecrawl.example.com',
        '//evil.example/v2/crawl/123?skip=50',
        'https://firecrawl.example.com/v2/crawl/123?skip=50',
    ],
]);

it('rejects unsafe next urls before sending a follow-up request', function (string $next): void {
    $apiUrl = 'https://firecrawl.example.com';

    $crawlHistory = new ArrayObject();
    $crawl = paginationClient($apiUrl, [
        jsonResponse(['success' => true, 'id' => 'job-1']),
        jsonResponse([
            'status' => 'completed',
            'data' => [['markdown' => 'crawl-1']],
            'next' => $next,
        ]),
        jsonResponse(['status' => 'completed', 'data' => [['markdown' => 'should-not-load']]]),
    ], $crawlHistory);

    expect(fn () => $crawl->crawl('https://example.com', pollIntervalSec: 1, timeoutSec: 30))
        ->toThrow(FirecrawlException::class);
    expect($crawlHistory)->toHaveCount(2);
    assertCredentialsStayOnOrigin($crawlHistory, 'firecrawl.example.com');

    $batchHistory = new ArrayObject();
    $batch = paginationClient($apiUrl, [
        jsonResponse(['success' => true, 'id' => 'batch-1']),
        jsonResponse([
            'status' => 'completed',
            'data' => [['markdown' => 'batch-1']],
            'next' => $next,
        ]),
        jsonResponse(['status' => 'completed', 'data' => [['markdown' => 'should-not-load']]]),
    ], $batchHistory);

    expect(fn () => $batch->batchScrape(['https://example.com'], pollIntervalSec: 1, timeoutSec: 30))
        ->toThrow(FirecrawlException::class);
    expect($batchHistory)->toHaveCount(2);
    assertCredentialsStayOnOrigin($batchHistory, 'firecrawl.example.com');

    $monitorHistory = new ArrayObject();
    $monitor = paginationClient($apiUrl, [
        jsonResponse([
            'data' => ['id' => 'check-1', 'pages' => [['url' => 'https://example.com/a']]],
            'next' => $next,
        ]),
        jsonResponse(['data' => ['pages' => [['url' => 'https://example.com/should-not-load']]]]),
    ], $monitorHistory);

    expect(fn () => $monitor->getMonitorCheck('mon-1', 'check-1'))
        ->toThrow(FirecrawlException::class);
    expect($monitorHistory)->toHaveCount(1);
    assertCredentialsStayOnOrigin($monitorHistory, 'firecrawl.example.com');
})->with([
    'javascript' => ['javascript:alert(1)'],
    'file' => ['file:///etc/passwd'],
    'ftp' => ['ftp://files.example/a'],
    'whitespace' => ['   '],
    'malformed' => ['http://'],
    'embedded space' => ['https://evil.example/v2 crawl/123'],
]);

it('treats an empty next cursor as the end of pagination and sends no follow-up', function (): void {
    $apiUrl = 'https://firecrawl.example.com';

    $crawlHistory = new ArrayObject();
    $crawl = paginationClient($apiUrl, [
        jsonResponse(['success' => true, 'id' => 'job-1']),
        jsonResponse([
            'status' => 'completed',
            'data' => [['markdown' => 'crawl-1']],
            'next' => '',
        ]),
    ], $crawlHistory);

    $crawlJob = $crawl->crawl('https://example.com', pollIntervalSec: 1, timeoutSec: 30);
    expect($crawlJob->getData())->toHaveCount(1);
    expect($crawlHistory)->toHaveCount(2);

    $batchHistory = new ArrayObject();
    $batch = paginationClient($apiUrl, [
        jsonResponse(['success' => true, 'id' => 'batch-1']),
        jsonResponse([
            'status' => 'completed',
            'data' => [['markdown' => 'batch-1']],
            'next' => '',
        ]),
    ], $batchHistory);

    $batch->batchScrape(['https://example.com'], pollIntervalSec: 1, timeoutSec: 30);
    expect($batchHistory)->toHaveCount(2);

    $monitorHistory = new ArrayObject();
    $monitor = paginationClient($apiUrl, [
        jsonResponse([
            'data' => ['id' => 'check-1', 'pages' => [['url' => 'https://example.com/a']]],
            'next' => '',
        ]),
    ], $monitorHistory);

    $detail = $monitor->getMonitorCheck('mon-1', 'check-1');
    expect($detail->getPages())->toHaveCount(1);
    expect($monitorHistory)->toHaveCount(1);
    assertCredentialsStayOnOrigin($crawlHistory, 'firecrawl.example.com');
    assertCredentialsStayOnOrigin($batchHistory, 'firecrawl.example.com');
    assertCredentialsStayOnOrigin($monitorHistory, 'firecrawl.example.com');
});
