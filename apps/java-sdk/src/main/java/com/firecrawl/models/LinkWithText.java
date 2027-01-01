package com.firecrawl.models;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;

/** A link returned when the links format requests {@code includeText}. */
@JsonIgnoreProperties(ignoreUnknown = true)
public class LinkWithText {

    private String url;
    private String text;

    public String getUrl() { return url; }
    public String getText() { return text; }
}
