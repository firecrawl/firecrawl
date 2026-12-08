package com.firecrawl.models;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.annotation.JsonValue;

/**
 * Video format for extracting the video file from supported video URLs.
 */
@JsonInclude(JsonInclude.Include.NON_NULL)
public class VideoFormat {

    /** Maximum rendition height. */
    public enum MaxResolution {
        P144("144p"),
        P240("240p"),
        P360("360p"),
        P480("480p"),
        P720("720p"),
        P1080("1080p"),
        P1440("1440p"),
        P2160("2160p");

        private final String value;

        MaxResolution(String value) {
            this.value = value;
        }

        @JsonValue
        public String getValue() {
            return value;
        }
    }

    private final String type = "video";
    private MaxResolution maxResolution;

    private VideoFormat() {}

    public String getType() { return type; }
    public MaxResolution getMaxResolution() { return maxResolution; }

    public static Builder builder() { return new Builder(); }

    public static final class Builder {
        private MaxResolution maxResolution;

        private Builder() {}

        /** Caps the rendition height. Leave it unset for best quality. */
        public Builder maxResolution(MaxResolution maxResolution) { this.maxResolution = maxResolution; return this; }

        public VideoFormat build() {
            VideoFormat f = new VideoFormat();
            f.maxResolution = this.maxResolution;
            return f;
        }
    }
}
