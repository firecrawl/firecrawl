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

    private static readonly HashSet<string> SupportedResolutions = new()
    {
        Resolution144p, Resolution240p, Resolution360p, Resolution480p,
        Resolution720p, Resolution1080p, Resolution1440p, Resolution2160p
    };

    private string? _maxResolution;

    /// <summary>
    /// Caps the rendition height, one of the Resolution constants. Leave it null for best quality.
    /// </summary>
    /// <exception cref="ArgumentException">The value is not a supported preset.</exception>
    [JsonPropertyName("maxResolution")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? MaxResolution
    {
        get => _maxResolution;
        set
        {
            if (value != null && !SupportedResolutions.Contains(value))
                throw new ArgumentException(
                    $"Unsupported video maxResolution '{value}'. Use one of: {string.Join(", ", SupportedResolutions)}.",
                    nameof(MaxResolution));
            _maxResolution = value;
        }
    }
}
