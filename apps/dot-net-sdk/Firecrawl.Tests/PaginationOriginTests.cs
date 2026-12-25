using System.Net;
using System.Text;
using System.Text.Json;
using Firecrawl.Exceptions;
using Firecrawl.Models;
using Xunit;

namespace Firecrawl.Tests;

public class PaginationOriginTests
{
    private const string ApiUrl = "https://firecrawl.example.com";
    private const string ApiKey = "fc-test-key";

    private sealed record RecordedRequest(
        string Url,
        string Scheme,
        string Host,
        int Port,
        string UserInfo,
        string Fragment,
        string? Authorization);

    private sealed class RecordingHandler : HttpMessageHandler
    {
        private readonly Queue<string> _bodies;

        public RecordingHandler(params string[] bodies) => _bodies = new Queue<string>(bodies);

        public List<RecordedRequest> Requests { get; } = new();

        protected override Task<HttpResponseMessage> SendAsync(
            HttpRequestMessage request,
            CancellationToken cancellationToken)
        {
            var uri = request.RequestUri ?? throw new InvalidOperationException("Request has no URI.");
            Requests.Add(new RecordedRequest(
                uri.AbsoluteUri,
                uri.Scheme,
                uri.IdnHost,
                uri.Port,
                uri.UserInfo,
                uri.Fragment,
                request.Headers.Authorization?.ToString()));

            if (_bodies.Count == 0)
                throw new InvalidOperationException($"Unexpected request to {uri.AbsoluteUri}.");

            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent(_bodies.Dequeue(), Encoding.UTF8, "application/json"),
            });
        }
    }

    public static IEnumerable<object[]> PinCases()
    {
        yield return Row(
            "https://firecrawl.example.com",
            "http://internal:3002/v2/crawl/123?skip=50",
            "https://firecrawl.example.com/v2/crawl/123?skip=50");
        yield return Row(
            "https://firecrawl.example.com:8443",
            "http://internal:3002/v2/crawl/123?skip=50",
            "https://firecrawl.example.com:8443/v2/crawl/123?skip=50");
        yield return Row(
            "https://firecrawl.example.com",
            "https://evil.example/v2/crawl/123?skip=50",
            "https://firecrawl.example.com/v2/crawl/123?skip=50");
        yield return Row(
            "https://api.firecrawl.dev",
            "https://evil.example/v2/crawl/abc?skip=10#frag",
            "https://api.firecrawl.dev/v2/crawl/abc?skip=10");
        yield return Row(
            "https://api.firecrawl.dev",
            "https://user:pass@evil.example/v2/crawl/abc?skip=10#frag",
            "https://api.firecrawl.dev/v2/crawl/abc?skip=10");
        yield return Row(
            "https://api.firecrawl.dev",
            "//user:pass@evil.example/v2/crawl/abc?skip=10#frag",
            "https://api.firecrawl.dev/v2/crawl/abc?skip=10");
        yield return Row(
            "https://api.firecrawl.dev",
            "https://api.firecrawl.dev:8443/v2/crawl/abc?skip=10",
            "https://api.firecrawl.dev/v2/crawl/abc?skip=10");
        yield return Row(
            "https://api.firecrawl.dev",
            "http://api.firecrawl.dev/v2/crawl/abc?skip=10&limit=5#frag",
            "https://api.firecrawl.dev/v2/crawl/abc?skip=10&limit=5");
        yield return Row(
            "https://api.firecrawl.dev",
            "https://api.firecrawl.dev:443/v2/crawl/abc?skip=10",
            "https://api.firecrawl.dev/v2/crawl/abc?skip=10");
        yield return Row(
            "http://localhost",
            "http://localhost:80/v2/crawl/abc?skip=1",
            "http://localhost/v2/crawl/abc?skip=1");
        yield return Row(
            "http://localhost:3002",
            "https://evil.example:444/v2/batch/scrape/x?skip=5",
            "http://localhost:3002/v2/batch/scrape/x?skip=5");
        yield return Row(
            "https://firecrawl.example.com",
            "/v2/crawl/123?skip=50",
            "https://firecrawl.example.com/v2/crawl/123?skip=50");
        yield return Row(
            "https://firecrawl.example.com",
            "/v2/crawl/123?skip=50#frag",
            "https://firecrawl.example.com/v2/crawl/123?skip=50");
        yield return Row(
            "https://proxy.example/firecrawl",
            "v2/crawl/abc?skip=10",
            "https://proxy.example/firecrawl/v2/crawl/abc?skip=10");
        yield return Row(
            "https://proxy.example/a%2Fb",
            "v2/crawl/abc",
            "https://proxy.example/a%2Fb/v2/crawl/abc");
        yield return Row(
            "https://api.firecrawl.dev",
            "https://evil.example",
            "https://api.firecrawl.dev/");
        yield return Row(
            "https://api.firecrawl.dev",
            "https://evil.example/v2/crawl/abc?q=a%20b&skip=1",
            "https://api.firecrawl.dev/v2/crawl/abc?q=a%20b&skip=1");
        yield return Row(
            "https://Firecrawl.Example.com",
            "http://internal:3002/v2/crawl/123?skip=50",
            "https://firecrawl.example.com/v2/crawl/123?skip=50");
        yield return Row(
            "http://[::1]:3002",
            "https://evil.example/v2/x?skip=1",
            "http://[::1]:3002/v2/x?skip=1");
    }

    public static IEnumerable<object[]> PaginationCases()
    {
        foreach (var kind in new[] { "crawl", "batch", "monitor" })
        {
            yield return new object[] { kind, "http://internal:3002{path}?skip=50" };
            yield return new object[] { kind, "https://evil.example{path}?skip=50" };
            yield return new object[] { kind, "https://user:pass@evil.example{path}?skip=50#frag" };
            yield return new object[] { kind, "//evil.example{path}?skip=50" };
            yield return new object[] { kind, "{path}?skip=50" };
            yield return new object[] { kind, "{path}?skip=50#frag" };
        }
    }

    [Theory]
    [MemberData(nameof(PinCases))]
    public void PinToApiOrigin_RewritesOntoApiOrigin(string apiUrl, string nextUrl, string expected)
    {
        var pinned = FirecrawlHttpClient.PinToApiOrigin(apiUrl, nextUrl);
        var api = new Uri(apiUrl);

        Assert.Equal(expected, pinned.AbsoluteUri);
        Assert.Equal(api.Scheme, pinned.Scheme);
        Assert.Equal(api.IdnHost, pinned.IdnHost);
        Assert.Equal(api.Port, pinned.Port);
        Assert.Equal(string.Empty, pinned.UserInfo);
        Assert.Equal(string.Empty, pinned.Fragment);
    }

    [Theory]
    [InlineData("ftp://evil.example/v2/crawl/abc")]
    [InlineData("file:///etc/passwd")]
    [InlineData("file://evil.example/etc/passwd")]
    [InlineData("javascript:alert(1)")]
    [InlineData(@"\\evil.example/v2/crawl/abc")]
    public void PinToApiOrigin_RejectsNonHttpScheme(string nextUrl)
    {
        var ex = Assert.Throws<FirecrawlException>(() =>
            FirecrawlHttpClient.PinToApiOrigin(ApiUrl, nextUrl));

        Assert.Contains("not supported", ex.Message, StringComparison.OrdinalIgnoreCase);
    }

    [Theory]
    [InlineData("")]
    [InlineData("   ")]
    public void PinToApiOrigin_RejectsEmptyUrl(string nextUrl)
    {
        var ex = Assert.Throws<FirecrawlException>(() =>
            FirecrawlHttpClient.PinToApiOrigin(ApiUrl, nextUrl));

        Assert.Contains("empty", ex.Message, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public void PinToApiOrigin_RejectsMalformedUrl()
    {
        var ex = Assert.Throws<FirecrawlException>(() =>
            FirecrawlHttpClient.PinToApiOrigin(ApiUrl, "https://evil.example:99999/v2/crawl/abc"));

        Assert.Contains("Invalid pagination URL", ex.Message);
    }

    [Theory]
    [InlineData("localhost:3002")]
    [InlineData("/v2")]
    [InlineData("")]
    [InlineData("ftp://files.example/v2")]
    public void PinToApiOrigin_RejectsNonHttpApiUrl(string apiUrl)
    {
        var ex = Assert.Throws<FirecrawlException>(() =>
            FirecrawlHttpClient.PinToApiOrigin(apiUrl, "https://evil.example/v2/crawl/abc"));

        Assert.Contains("absolute http(s) URL", ex.Message);
    }

    [Fact]
    public async Task GetAbsoluteAsync_SendsPinnedUrlWithAuthorization()
    {
        var handler = new RecordingHandler("{\"status\":\"completed\",\"data\":[{\"markdown\":\"two\"}]}");
        var http = new FirecrawlHttpClient(
            ApiKey,
            ApiUrl,
            TimeSpan.FromSeconds(30),
            maxRetries: 0,
            backoffFactor: 0.5,
            httpClient: new HttpClient(handler));

        await http.GetAbsoluteAsync<CrawlJob>("http://internal:3002/v2/crawl/123?skip=50#frag");

        var request = Assert.Single(handler.Requests);
        Assert.Equal("https://firecrawl.example.com/v2/crawl/123?skip=50", request.Url);
        Assert.Equal("https", request.Scheme);
        Assert.Equal("firecrawl.example.com", request.Host);
        Assert.Equal(443, request.Port);
        Assert.Equal(string.Empty, request.UserInfo);
        Assert.Equal(string.Empty, request.Fragment);
        Assert.Equal("Bearer " + ApiKey, request.Authorization);
        Assert.DoesNotContain("internal", request.Url, StringComparison.OrdinalIgnoreCase);
    }

    [Theory]
    [MemberData(nameof(PaginationCases))]
    public async Task ClientPagination_PinsNextUrlToApiOrigin(string kind, string nextTemplate)
    {
        var path = kind switch
        {
            "crawl" => "/v2/crawl/abc",
            "batch" => "/v2/batch/scrape/abc",
            "monitor" => "/v2/monitor/m1/checks/c1",
            _ => throw new ArgumentOutOfRangeException(nameof(kind), kind, "Unknown pagination endpoint.")
        };
        var next = nextTemplate.Replace("{path}", path, StringComparison.Ordinal);
        var handler = new RecordingHandler(FirstBody(kind, next), SecondBody(kind));
        var client = ClientFor(handler);

        switch (kind)
        {
            case "crawl":
                var crawl = await client.GetCrawlStatusAsync("abc");
                Assert.Equal(new[] { "one", "two" }, crawl.Data!.Select(document => document.Markdown));
                Assert.Null(crawl.Next);
                break;
            case "batch":
                var batch = await client.GetBatchScrapeStatusAsync("abc");
                Assert.Equal(new[] { "one", "two" }, batch.Data!.Select(document => document.Markdown));
                Assert.Null(batch.Next);
                break;
            default:
                var check = await client.GetMonitorCheckAsync("m1", "c1");
                Assert.Equal(
                    new[] { "https://a.example", "https://b.example" },
                    check.Pages!.Select(page => page.Url));
                Assert.Null(check.Next);
                break;
        }

        Assert.Equal(2, handler.Requests.Count);
        Assert.Equal(ApiUrl + path, handler.Requests[0].Url);
        Assert.Equal(ApiUrl + path + "?skip=50", handler.Requests[1].Url);
        foreach (var request in handler.Requests)
            AssertStaysOnApiOrigin(request);
    }

    [Fact]
    public async Task GetCrawlStatusAsync_PinsNextUrlOntoExplicitApiPort()
    {
        const string apiUrl = "https://firecrawl.example.com:8443";
        var handler = new RecordingHandler(
            "{\"status\":\"completed\",\"data\":[{\"markdown\":\"one\"}],\"next\":\"http://internal:3002/v2/crawl/abc?skip=50\"}",
            "{\"status\":\"completed\",\"data\":[{\"markdown\":\"two\"}]}");

        var job = await ClientFor(handler, apiUrl).GetCrawlStatusAsync("abc");

        Assert.Equal(new[] { "one", "two" }, job.Data!.Select(document => document.Markdown));
        Assert.Equal(
            new[] { apiUrl + "/v2/crawl/abc", apiUrl + "/v2/crawl/abc?skip=50" },
            handler.Requests.Select(request => request.Url));
        Assert.All(handler.Requests, request =>
        {
            Assert.Equal("firecrawl.example.com", request.Host);
            Assert.Equal(8443, request.Port);
            Assert.Equal("Bearer " + ApiKey, request.Authorization);
        });
    }

    [Theory]
    [InlineData("javascript:alert(1)")]
    [InlineData("file:///etc/passwd")]
    [InlineData("ftp://evil.example/v2/crawl/abc")]
    [InlineData("https://evil.example:99999/v2/crawl/abc")]
    [InlineData("   ")]
    public async Task GetCrawlStatusAsync_RejectsUnsafeNextUrlWithoutSendingIt(string nextUrl)
    {
        var body = "{\"status\":\"completed\",\"completed\":1,\"total\":1,\"next\":"
            + JsonSerializer.Serialize(nextUrl)
            + ",\"data\":[{\"markdown\":\"one\"}]}";
        var handler = new RecordingHandler(body);

        var ex = await Assert.ThrowsAsync<FirecrawlException>(() =>
            ClientFor(handler).GetCrawlStatusAsync("abc"));

        Assert.False(string.IsNullOrWhiteSpace(ex.Message));
        var request = Assert.Single(handler.Requests);
        Assert.Equal(ApiUrl + "/v2/crawl/abc", request.Url);
        Assert.Equal("Bearer " + ApiKey, request.Authorization);
        Assert.Equal("firecrawl.example.com", request.Host);
    }

    private static object[] Row(string apiUrl, string nextUrl, string expected) =>
        new object[] { apiUrl, nextUrl, expected };

    private static FirecrawlClient ClientFor(RecordingHandler handler, string? apiUrl = null) =>
        new(
            apiKey: ApiKey,
            apiUrl: apiUrl ?? ApiUrl,
            maxRetries: 0,
            httpClient: new HttpClient(handler));

    private static string FirstBody(string kind, string next) => kind == "monitor"
        ? "{\"success\":true,\"data\":{\"id\":\"c1\",\"pages\":[{\"url\":\"https://a.example\"}],\"next\":"
            + JsonSerializer.Serialize(next) + "}}"
        : "{\"status\":\"completed\",\"completed\":2,\"total\":2,\"next\":"
            + JsonSerializer.Serialize(next)
            + ",\"data\":[{\"markdown\":\"one\"}]}";

    private static string SecondBody(string kind) => kind == "monitor"
        ? "{\"success\":true,\"data\":{\"id\":\"c1\",\"pages\":[{\"url\":\"https://b.example\"}]}}"
        : "{\"status\":\"completed\",\"completed\":2,\"total\":2,\"data\":[{\"markdown\":\"two\"}]}";

    private static void AssertStaysOnApiOrigin(RecordedRequest request)
    {
        Assert.Equal("https", request.Scheme);
        Assert.Equal("firecrawl.example.com", request.Host);
        Assert.Equal(443, request.Port);
        Assert.Equal(string.Empty, request.UserInfo);
        Assert.Equal(string.Empty, request.Fragment);
        Assert.Equal("Bearer " + ApiKey, request.Authorization);
        Assert.DoesNotContain("evil.example", request.Url, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("internal", request.Url, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("user:pass", request.Url, StringComparison.Ordinal);
    }
}
