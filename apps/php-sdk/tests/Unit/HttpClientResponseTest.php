<?php

declare(strict_types=1);

use Firecrawl\Client\FirecrawlHttpClient;
use Firecrawl\Exceptions\FirecrawlException;
use GuzzleHttp\Client;
use GuzzleHttp\Handler\MockHandler;
use GuzzleHttp\HandlerStack;
use GuzzleHttp\Psr7\Response;

/**
 * @param list<Response> $responses
 */
function mockFirecrawlHttpClient(array $responses): FirecrawlHttpClient
{
    $stack = HandlerStack::create(new MockHandler($responses));

    return new FirecrawlHttpClient(
        apiKey: 'fc-test',
        baseUrl: 'https://api.firecrawl.dev',
        timeoutSeconds: 30,
        maxRetries: 0,
        backoffFactor: 0,
        httpClient: new Client(['handler' => $stack, 'http_errors' => false]),
    );
}

it('throws FirecrawlException with the HTTP status for non-array JSON success bodies', function (string $body): void {
    $client = mockFirecrawlHttpClient([
        new Response(200, [], $body),
    ]);

    try {
        $client->get('/v2/example');
        $this->fail('Expected FirecrawlException');
    } catch (FirecrawlException $e) {
        expect($e)->not->toBeInstanceOf(\TypeError::class);
        expect($e->getStatusCode())->toBe(200);
        expect($e->getPrevious())->not->toBeInstanceOf(\TypeError::class);
    }
})->with([
    'null' => ['null'],
    'true' => ['true'],
    'number' => ['123'],
    'string' => ['"ok"'],
]);

it('throws FirecrawlException with the HTTP status for malformed success bodies', function (string $body): void {
    $client = mockFirecrawlHttpClient([
        new Response(200, [], $body),
    ]);

    try {
        $client->get('/v2/example');
        $this->fail('Expected FirecrawlException');
    } catch (FirecrawlException $e) {
        expect($e->getStatusCode())->toBe(200);
        expect($e->getPrevious())->toBeInstanceOf(\JsonException::class);
    }
})->with([
    'html' => ['<html><body>nope</body></html>'],
    'malformed json' => ['{not json'],
]);

it('decodes a JSON object prefixed with a UTF-8 BOM', function (): void {
    $payload = ['success' => true, 'data' => ['id' => 'job_123']];
    $client = mockFirecrawlHttpClient([
        new Response(200, [], "\xEF\xBB\xBF" . json_encode($payload, JSON_THROW_ON_ERROR)),
    ]);

    expect($client->get('/v2/example'))->toBe($payload);
});

it('preserves empty-body and JSON object success responses', function (string $body, array $expected): void {
    $client = mockFirecrawlHttpClient([
        new Response(200, [], $body),
    ]);

    expect($client->get('/v2/example'))->toBe($expected);
})->with([
    'empty body' => ['', []],
    'empty object' => ['{}', []],
    'json object' => [
        '{"success":true,"data":{"ok":true}}',
        ['success' => true, 'data' => ['ok' => true]],
    ],
    'bom empty object' => ["\xEF\xBB\xBF{}", []],
]);
