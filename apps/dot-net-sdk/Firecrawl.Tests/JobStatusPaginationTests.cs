using System.Net;
using System.Text;
using Xunit;

namespace Firecrawl.Tests;

public class JobStatusPaginationTests
{
    private sealed class QueueHandler : HttpMessageHandler
    {
        private readonly Queue<string> _bodies;

        public QueueHandler(params string[] bodies) => _bodies = new Queue<string>(bodies);

        public List<string> RequestedUrls { get; } = new();

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            RequestedUrls.Add(request.RequestUri!.ToString());
            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent(_bodies.Dequeue(), Encoding.UTF8, "application/json"),
            });
        }
    }

    private static FirecrawlClient ClientFor(QueueHandler handler) =>
        new(apiKey: "fc-test-key", apiUrl: "http://localhost", maxRetries: 0, httpClient: new HttpClient(handler));

    [Fact]
    public async Task GetCrawlStatusAsync_CompletedJob_FollowsNextToCollectEveryPage()
    {
        var handler = new QueueHandler(
            "{\"status\":\"completed\",\"completed\":2,\"total\":2,\"next\":\"http://localhost/v2/crawl/abc?skip=1\",\"data\":[{\"markdown\":\"one\"}]}",
            "{\"status\":\"completed\",\"completed\":2,\"total\":2,\"data\":[{\"markdown\":\"two\"}]}");

        var job = await ClientFor(handler).GetCrawlStatusAsync("abc");

        Assert.Equal(new[] { "one", "two" }, job.Data!.Select(d => d.Markdown));
        Assert.Null(job.Next);
        Assert.Equal(
            new[] { "http://localhost/v2/crawl/abc", "http://localhost/v2/crawl/abc?skip=1" },
            handler.RequestedUrls);
    }

    [Fact]
    public async Task GetCrawlStatusAsync_RunningJob_ReturnsOnlyTheFirstPage()
    {
        var handler = new QueueHandler(
            "{\"status\":\"scraping\",\"completed\":1,\"total\":5,\"next\":\"http://localhost/v2/crawl/abc?skip=1\",\"data\":[{\"markdown\":\"one\"}]}");

        var job = await ClientFor(handler).GetCrawlStatusAsync("abc");

        Assert.Single(job.Data!);
        Assert.Equal("http://localhost/v2/crawl/abc?skip=1", job.Next);
        Assert.Single(handler.RequestedUrls);
    }

    [Fact]
    public async Task GetCrawlStatusAsync_FailedJob_StopsAtFirstEmptyPage()
    {
        var handler = new QueueHandler(
            "{\"status\":\"failed\",\"next\":\"http://localhost/v2/crawl/abc?skip=1\",\"data\":[{\"markdown\":\"one\"}]}",
            "{\"status\":\"failed\",\"next\":\"http://localhost/v2/crawl/abc?skip=1\",\"data\":[]}");

        var job = await ClientFor(handler).GetCrawlStatusAsync("abc");

        Assert.Single(job.Data!);
        Assert.Null(job.Next);
        Assert.Equal(
            new[] { "http://localhost/v2/crawl/abc", "http://localhost/v2/crawl/abc?skip=1" },
            handler.RequestedUrls);
    }

    [Fact]
    public async Task GetBatchScrapeStatusAsync_CompletedJob_FollowsNextToCollectEveryPage()
    {
        var handler = new QueueHandler(
            "{\"status\":\"completed\",\"next\":\"http://localhost/v2/batch/scrape/abc?skip=1\",\"data\":[{\"markdown\":\"one\"}]}",
            "{\"status\":\"completed\",\"data\":[{\"markdown\":\"two\"}]}");

        var job = await ClientFor(handler).GetBatchScrapeStatusAsync("abc");

        Assert.Equal(new[] { "one", "two" }, job.Data!.Select(d => d.Markdown));
        Assert.Null(job.Next);
        Assert.Equal(
            new[] { "http://localhost/v2/batch/scrape/abc", "http://localhost/v2/batch/scrape/abc?skip=1" },
            handler.RequestedUrls);
    }
}
