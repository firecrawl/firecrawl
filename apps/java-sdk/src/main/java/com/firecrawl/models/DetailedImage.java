package com.firecrawl.models;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;

/** An image returned by the detailed images format, with optional enrichment fields. */
@JsonIgnoreProperties(ignoreUnknown = true)
public class DetailedImage {

    private String url;
    private String alt;
    private Integer width;
    private Integer height;
    private String classification;
    private String fileUrl;

    public String getUrl() { return url; }
    public String getAlt() { return alt; }
    public Integer getWidth() { return width; }
    public Integer getHeight() { return height; }
    public String getClassification() { return classification; }
    public String getFileUrl() { return fileUrl; }
}
