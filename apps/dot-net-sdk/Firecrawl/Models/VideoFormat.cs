using System.Text.Json.Serialization;

namespace Firecrawl.Models;

/// <summary>
/// Video format specification for use in ScrapeOptions.Formats.
/// </summary>
public class VideoFormat
{
    public const string Resolution144p = "144p";
    public const string Resolution240p = "240p";
    public const string Resolution360p = "360p";
    public const string Resolution480p = "480p";
    public const string Resolution720p = "720p";
    public const string Resolution1080p = "1080p";
    public const string Resolution1440p = "1440p";
    public const string Resolution2160p = "2160p";

    [JsonPropertyName("type")]
    public string Type { get; } = "video";

    /// <summary>
    /// Caps the rendition height, one of the Resolution constants. Leave it null for best quality.
    /// </summary>
    [JsonPropertyName("maxResolution")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? MaxResolution { get; set; }
}
