using System.Text.Json.Serialization;

namespace Firecrawl.Models;

/// <summary>
/// Current concurrency usage information.
/// </summary>
public class ConcurrencyCheck
{
    [JsonPropertyName("concurrency")]
    public int Current { get; set; }

    /// <summary>
    /// Maximum allowed concurrency, or <see langword="null"/> when the team
    /// has no concurrency limit (for example, self-hosted deployments).
    /// </summary>
    [JsonPropertyName("maxConcurrency")]
    public int? MaxConcurrency { get; set; }
}
