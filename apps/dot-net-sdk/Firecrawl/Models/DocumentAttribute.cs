using System.Text.Json.Serialization;

namespace Firecrawl.Models;

/// <summary>
/// Values of one HTML attribute extracted from elements matching a CSS selector.
/// </summary>
public class DocumentAttribute
{
    /// <summary>
    /// CSS selector that matched the elements these values came from.
    /// </summary>
    [JsonPropertyName("selector")]
    public string Selector { get; set; } = string.Empty;

    /// <summary>
    /// Attribute name that was read from each matching element.
    /// </summary>
    [JsonPropertyName("attribute")]
    public string Attribute { get; set; } = string.Empty;

    /// <summary>
    /// Attribute values from each matching element, in document order.
    /// </summary>
    [JsonPropertyName("values")]
    public List<string> Values { get; set; } = [];
}
