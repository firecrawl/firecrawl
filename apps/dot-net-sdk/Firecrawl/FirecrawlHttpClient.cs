using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using Firecrawl.Exceptions;

namespace Firecrawl;

/// <summary>
/// Internal HTTP client for making authenticated requests to the Firecrawl API.
/// Handles retry logic with exponential backoff.
/// </summary>
internal class FirecrawlHttpClient
{
    private readonly HttpClient _httpClient;
    private readonly string? _apiKey;
    private readonly string _baseUrl;
    private readonly int _maxRetries;
    private readonly double _backoffFactor;

    // Null when there is no timeout: infinite, or a caller-supplied HttpClient whose own Timeout applies.
    private readonly TimeSpan? _timeout;

    internal static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
        PropertyNameCaseInsensitive = true
    };

    internal FirecrawlHttpClient(
        string? apiKey,
        string baseUrl,
        TimeSpan timeout,
        int maxRetries,
        double backoffFactor,
        HttpClient? httpClient = null)
    {
        _apiKey = apiKey;
        _baseUrl = baseUrl.TrimEnd('/');
        _maxRetries = maxRetries;
        _backoffFactor = backoffFactor;

        if (httpClient != null)
        {
            _httpClient = httpClient;
        }
        else
        {
            _httpClient = new HttpClient { Timeout = System.Threading.Timeout.InfiniteTimeSpan };
            _timeout = timeout == System.Threading.Timeout.InfiniteTimeSpan ? null : timeout;
        }
    }

    /// <param name="minimumTimeout">Raises the configured timeout for this request when it is shorter.
    /// Has no effect on a caller-supplied HttpClient.</param>
    internal async Task<T> PostAsync<T>(
        string path,
        object body,
        Dictionary<string, string>? extraHeaders = null,
        CancellationToken cancellationToken = default,
        TimeSpan? minimumTimeout = null)
    {
        var url = _baseUrl + path;
        var json = JsonSerializer.Serialize(body, JsonOptions);

        HttpRequestMessage BuildRequest()
        {
            var content = new StringContent(json, Encoding.UTF8, "application/json");
            var request = new HttpRequestMessage(HttpMethod.Post, url) { Content = content };
            ApplyStandardHeaders(request);

            if (extraHeaders != null)
            {
                foreach (var header in extraHeaders)
                {
                    request.Headers.TryAddWithoutValidation(header.Key, header.Value);
                }
            }

            return request;
        }

        return await ExecuteWithRetryAsync<T>(BuildRequest, cancellationToken, minimumTimeout);
    }

    internal async Task<T> PostMultipartAsync<T>(
        string path,
        Dictionary<string, string> fields,
        string fileField,
        string fileName,
        string fileContentType,
        byte[] fileContent,
        Dictionary<string, string>? extraHeaders = null,
        CancellationToken cancellationToken = default)
    {
        var url = _baseUrl + path;

        HttpRequestMessage BuildRequest()
        {
            var content = new MultipartFormDataContent();

            foreach (var kv in fields)
            {
                var fieldContent = new StringContent(kv.Value, Encoding.UTF8);
                fieldContent.Headers.ContentType = null;
                content.Add(fieldContent, kv.Key);
            }

            var fileBytes = new ByteArrayContent(fileContent);
            fileBytes.Headers.ContentType =
                MediaTypeHeaderValue.Parse(string.IsNullOrWhiteSpace(fileContentType)
                    ? "application/octet-stream"
                    : fileContentType);
            content.Add(fileBytes, fileField, fileName);

            var request = new HttpRequestMessage(HttpMethod.Post, url) { Content = content };
            ApplyStandardHeaders(request);

            if (extraHeaders != null)
            {
                foreach (var header in extraHeaders)
                {
                    request.Headers.TryAddWithoutValidation(header.Key, header.Value);
                }
            }

            return request;
        }

        return await ExecuteWithRetryAsync<T>(BuildRequest, cancellationToken);
    }

    internal async Task<T> GetAsync<T>(string path, CancellationToken cancellationToken = default)
    {
        var url = _baseUrl + path;

        HttpRequestMessage BuildRequest()
        {
            var request = new HttpRequestMessage(HttpMethod.Get, url);
            ApplyStandardHeaders(request);
            return request;
        }

        return await ExecuteWithRetryAsync<T>(BuildRequest, cancellationToken);
    }

    internal async Task<T> PatchAsync<T>(
        string path,
        object body,
        CancellationToken cancellationToken = default)
    {
        var url = _baseUrl + path;
        var json = JsonSerializer.Serialize(body, JsonOptions);

        HttpRequestMessage BuildRequest()
        {
            var content = new StringContent(json, Encoding.UTF8, "application/json");
            var request = new HttpRequestMessage(HttpMethod.Patch, url) { Content = content };
            ApplyStandardHeaders(request);
            return request;
        }

        return await ExecuteWithRetryAsync<T>(BuildRequest, cancellationToken);
    }

    /// <summary>
    /// GETs a pagination <paramref name="nextUrl"/>, rewritten onto the configured API origin
    /// so the Authorization header never leaves <c>apiUrl</c>.
    /// </summary>
    internal async Task<T> GetAbsoluteAsync<T>(string nextUrl, CancellationToken cancellationToken = default)
    {
        var pinned = PinToApiOrigin(_baseUrl, nextUrl);

        HttpRequestMessage BuildRequest()
        {
            var request = new HttpRequestMessage(HttpMethod.Get, pinned);
            ApplyStandardHeaders(request);
            return request;
        }

        return await ExecuteWithRetryAsync<T>(BuildRequest, cancellationToken);
    }

    /// <summary>
    /// Rewrites a pagination <paramref name="nextUrl"/> onto <paramref name="apiUrl"/>'s scheme, host,
    /// and port so credentials never leave the configured API origin. The next URL's path and query
    /// are preserved; its fragment and userinfo are dropped. Relative and protocol-relative URLs are
    /// resolved against <paramref name="apiUrl"/>.
    /// </summary>
    /// <exception cref="FirecrawlException">
    /// Thrown when <paramref name="apiUrl"/> is not an absolute http(s) URL, or when
    /// <paramref name="nextUrl"/> is empty, malformed, or uses a scheme other than http or https.
    /// </exception>
    internal static Uri PinToApiOrigin(string apiUrl, string nextUrl)
    {
        if (string.IsNullOrWhiteSpace(apiUrl) ||
            !Uri.TryCreate(apiUrl, UriKind.Absolute, out var baseUri) ||
            !IsHttp(baseUri) ||
            string.IsNullOrEmpty(baseUri.Host))
        {
            throw new FirecrawlException($"apiUrl must be an absolute http(s) URL, got '{apiUrl}'.");
        }

        if (string.IsNullOrWhiteSpace(nextUrl))
            throw new FirecrawlException("Pagination URL must not be empty.");

        nextUrl = nextUrl.Trim();
        if (!Uri.TryCreate(nextUrl, UriKind.RelativeOrAbsolute, out var parsed))
            throw new FirecrawlException($"Invalid pagination URL '{nextUrl}'.");

        // Absolute non-http(s) URLs (file:, ftp:, javascript:, ...) are rejected rather than
        // rewritten, so a cursor can never be followed outside HTTP.
        if (parsed.IsAbsoluteUri && !IsHttp(parsed))
        {
            throw new FirecrawlException(
                $"Pagination URL scheme '{parsed.Scheme}' is not supported. Only http and https URLs can be followed.");
        }

        Uri resolved;
        if (parsed.IsAbsoluteUri)
        {
            resolved = parsed;
        }
        else if (!Uri.TryCreate(WithDirectoryPath(baseUri), nextUrl, out var relative))
        {
            throw new FirecrawlException($"Invalid pagination URL '{nextUrl}'.");
        }
        else
        {
            resolved = relative;
        }

        var pathAndQuery = resolved.GetComponents(UriComponents.PathAndQuery, UriFormat.UriEscaped);
        if (string.IsNullOrEmpty(pathAndQuery))
            pathAndQuery = "/";
        else if (pathAndQuery[0] != '/')
            pathAndQuery = "/" + pathAndQuery;

        var origin = baseUri.GetComponents(
            UriComponents.Scheme | UriComponents.Host | UriComponents.Port,
            UriFormat.UriEscaped);

        if (!Uri.TryCreate(origin + pathAndQuery, UriKind.Absolute, out var pinned) || !IsPinnedTo(baseUri, pinned))
            throw new FirecrawlException($"Invalid pagination URL '{nextUrl}'.");

        return pinned;
    }

    private static bool IsHttp(Uri uri) =>
        uri.Scheme.Equals(Uri.UriSchemeHttp, StringComparison.OrdinalIgnoreCase) ||
        uri.Scheme.Equals(Uri.UriSchemeHttps, StringComparison.OrdinalIgnoreCase);

    /// <summary>
    /// RFC 3986 resolves a non-slash relative reference against the last path segment.
    /// Give the base a trailing slash first so <c>v2/crawl/id</c> is appended to an API
    /// path prefix instead of replacing that prefix.
    /// </summary>
    private static Uri WithDirectoryPath(Uri apiUrl)
    {
        if (apiUrl.AbsolutePath.EndsWith('/'))
            return apiUrl;

        var prefix = apiUrl.GetComponents(
            UriComponents.Scheme | UriComponents.Host | UriComponents.Port | UriComponents.Path,
            UriFormat.UriEscaped);
        if (!Uri.TryCreate(prefix + "/" + apiUrl.Query, UriKind.Absolute, out var directory))
            throw new FirecrawlException($"apiUrl must be an absolute http(s) URL, got '{apiUrl}'.");

        return directory;
    }

    private static bool IsPinnedTo(Uri apiUrl, Uri candidate) =>
        IsHttp(candidate) &&
        string.Equals(candidate.Scheme, apiUrl.Scheme, StringComparison.OrdinalIgnoreCase) &&
        string.Equals(candidate.IdnHost, apiUrl.IdnHost, StringComparison.OrdinalIgnoreCase) &&
        candidate.Port == apiUrl.Port &&
        string.IsNullOrEmpty(candidate.UserInfo) &&
        string.IsNullOrEmpty(candidate.Fragment);

    internal async Task<T> DeleteAsync<T>(string path, CancellationToken cancellationToken = default)
    {
        var url = _baseUrl + path;

        HttpRequestMessage BuildRequest()
        {
            var request = new HttpRequestMessage(HttpMethod.Delete, url);
            ApplyStandardHeaders(request);
            return request;
        }

        return await ExecuteWithRetryAsync<T>(BuildRequest, cancellationToken);
    }

    private void ApplyStandardHeaders(HttpRequestMessage request)
    {
        // Omit the Authorization header entirely when no key is set so that
        // scrape/search can use the keyless free tier.
        if (!string.IsNullOrEmpty(_apiKey))
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", _apiKey);
        request.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
    }

    private async Task<T> ExecuteWithRetryAsync<T>(
        Func<HttpRequestMessage> requestBuilder,
        CancellationToken cancellationToken,
        TimeSpan? minimumTimeout = null)
    {
        TimeSpan? timeout = _timeout is { } configured && minimumTimeout > configured
            ? minimumTimeout
            : _timeout;

        var attempt = 0;

        while (true)
        {
            // Build a fresh request for each attempt (HttpRequestMessage can only be sent once,
            // and multipart content is not cheaply cloneable).
            using var request = requestBuilder();
            using var timeoutCts = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
            if (timeout.HasValue)
                timeoutCts.CancelAfter(timeout.Value);

            HttpResponseMessage? response = null;
            try
            {
                response = await _httpClient.SendAsync(request, timeoutCts.Token);
                var bodyStr = await response.Content.ReadAsStringAsync(timeoutCts.Token);

                if (response.IsSuccessStatusCode)
                {
                    return JsonSerializer.Deserialize<T>(bodyStr, JsonOptions)
                        ?? throw new FirecrawlException("Failed to deserialize response");
                }

                var code = (int)response.StatusCode;
                var errorMessage = ExtractErrorMessage(bodyStr, code);
                var errorCode = ExtractErrorCode(bodyStr);

                // Non-retryable client errors
                if (code == 401)
                    throw new AuthenticationException(errorMessage, errorCode);
                if (code == 429)
                    throw new RateLimitException(errorMessage, errorCode);
                if (code >= 400 && code < 500 && code != 408 && code != 409)
                    throw new FirecrawlException(errorMessage, code, errorCode, null);

                // Retryable errors: 408, 409, 502, 5xx
                if (attempt < _maxRetries)
                {
                    attempt++;
                    await SleepWithBackoffAsync(attempt, cancellationToken);
                    continue;
                }

                throw new FirecrawlException(errorMessage, code, errorCode, null);
            }
            catch (FirecrawlException)
            {
                throw;
            }
            catch (OperationCanceledException ex) when (timeout.HasValue && !cancellationToken.IsCancellationRequested)
            {
                throw new TaskCanceledException(
                    $"The request was canceled due to the configured timeout of {timeout.Value.TotalSeconds} seconds elapsing.",
                    new TimeoutException(ex.Message, ex));
            }
            catch (OperationCanceledException)
            {
                throw;
            }
            catch (HttpRequestException ex)
            {
                if (attempt < _maxRetries)
                {
                    attempt++;
                    await SleepWithBackoffAsync(attempt, cancellationToken);
                    continue;
                }

                throw new FirecrawlException($"Request failed: {ex.Message}", ex);
            }
            finally
            {
                response?.Dispose();
            }
        }
    }

    private static string ExtractErrorMessage(string body, int statusCode)
    {
        try
        {
            using var doc = JsonDocument.Parse(body);
            var root = doc.RootElement;

            if (root.TryGetProperty("error", out var errorProp))
                return errorProp.GetString() ?? $"HTTP {statusCode} error";
            if (root.TryGetProperty("message", out var messageProp))
                return messageProp.GetString() ?? $"HTTP {statusCode} error";
        }
        catch
        {
            // ignored
        }

        return $"HTTP {statusCode} error";
    }

    private static string? ExtractErrorCode(string body)
    {
        try
        {
            using var doc = JsonDocument.Parse(body);
            if (doc.RootElement.TryGetProperty("code", out var codeProp))
                return codeProp.GetString();
        }
        catch
        {
            // ignored
        }

        return null;
    }

    private async Task SleepWithBackoffAsync(int attempt, CancellationToken cancellationToken)
    {
        var delayMs = (int)(_backoffFactor * 1000 * Math.Pow(2, attempt - 1));
        await Task.Delay(delayMs, cancellationToken);
    }
}
