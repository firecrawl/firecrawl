using System.Net;
using System.Net.Http.Headers;
using System.Text;
using Firecrawl.Exceptions;
using Xunit;

namespace Firecrawl.Tests;

public class HttpSuccessDeserializationTests
{
    private sealed class Payload
    {
        public bool Success { get; set; }
        public string? Message { get; set; }
    }

    private sealed class StubHandler : HttpMessageHandler
    {
        private readonly Func<HttpContent> _content;

        public StubHandler(Func<HttpContent> content) => _content = content;

        protected override Task<HttpResponseMessage> SendAsync(
            HttpRequestMessage request,
            CancellationToken cancellationToken)
            => Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = _content(),
            });
    }

    private static HttpContent JsonContent(string body)
        => new StringContent(body, Encoding.UTF8, "application/json");

    private static HttpContent JsonContent(byte[] body)
    {
        var content = new ByteArrayContent(body);
        content.Headers.ContentType = new MediaTypeHeaderValue("application/json")
        {
            CharSet = "utf-8",
        };
        return content;
    }

    private static FirecrawlHttpClient ClientReturning(Func<HttpContent> content)
        => new(
            apiKey: "fc-test-key",
            baseUrl: "http://localhost",
            timeout: TimeSpan.FromSeconds(30),
            maxRetries: 0,
            backoffFactor: 0,
            httpClient: new HttpClient(new StubHandler(content)));

    private static byte[] Utf8JsonWithLeadingBom(string json)
    {
        var bom = new byte[] { 0xEF, 0xBB, 0xBF };
        var payload = Encoding.UTF8.GetBytes(json);
        // ReadAsStringAsync consumes one leading UTF-8 BOM. A second BOM stays in the
        // string as U+FEFF, which is the "\uFEFF{...}" body the deserializer must accept.
        return bom.Concat(bom).Concat(payload).ToArray();
    }

    [Theory]
    [InlineData("<html><body>Bad Gateway</body></html>")]
    [InlineData("{not-json")]
    public async Task GetAsync_Http200NonJsonBody_ThrowsFirecrawlExceptionWithStatusCode(string body)
    {
        var client = ClientReturning(() => JsonContent(body));

        var ex = await Assert.ThrowsAsync<FirecrawlException>(() => client.GetAsync<Payload>("/v2/test"));

        Assert.Equal(200, ex.StatusCode);
        Assert.Contains("JSON", ex.Message, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public async Task GetAsync_Http200EmptyBody_ThrowsFirecrawlExceptionWithStatusCode()
    {
        var client = ClientReturning(() => JsonContent(""));

        var ex = await Assert.ThrowsAsync<FirecrawlException>(() => client.GetAsync<Payload>("/v2/test"));

        Assert.Equal(200, ex.StatusCode);
        Assert.Contains("JSON", ex.Message, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public async Task GetAsync_Http200LeadingUtf8Bom_DeserializesBody()
    {
        var bytes = Utf8JsonWithLeadingBom("{\"success\":true,\"message\":\"ok\"}");

        using (var probe = JsonContent(bytes))
        {
            var body = await probe.ReadAsStringAsync();
            Assert.StartsWith("\uFEFF{", body, StringComparison.Ordinal);
        }

        var client = ClientReturning(() => JsonContent(bytes));
        var result = await client.GetAsync<Payload>("/v2/test");

        Assert.True(result.Success);
        Assert.Equal("ok", result.Message);
    }

    [Fact]
    public async Task GetAsync_Http200Json_DeserializesBody()
    {
        var client = ClientReturning(() => JsonContent("{\"success\":true,\"message\":\"ok\"}"));

        var result = await client.GetAsync<Payload>("/v2/test");

        Assert.True(result.Success);
        Assert.Equal("ok", result.Message);
    }
}
