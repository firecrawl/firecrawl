package firecrawl

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"reflect"
	"testing"

	"github.com/firecrawl/firecrawl/apps/go-sdk/option"
)

func TestScrapeExtractionResults(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"success":true,"data":{
			"parsed":{"items":[{"title":"Docs","price":null}],"tags":[]},
			"emails":["info@example.com"],
			"phoneNumbers":["+12025550123"],
			"links":["https://example.com/docs"],
			"linksWithText":[{"url":"https://example.com/docs","text":"Docs"}]
		}}`))
	}))
	defer server.Close()

	client, err := NewClient(option.WithAPIKey("fc-test"), option.WithAPIURL(server.URL))
	if err != nil {
		t.Fatal(err)
	}
	doc, err := client.Scrape(context.Background(), "https://example.com", &ScrapeOptions{
		FormatOptions: []interface{}{
			"emails", "phoneNumbers",
			map[string]interface{}{"type": "links", "includeText": true},
			map[string]interface{}{"type": "parse", "rules": map[string]interface{}{
				"items": map[string]interface{}{
					"selector": "article",
					"type":     "list",
					"output":   map[string]string{"title": "h2", "price": ".price"},
				},
				"tags": map[string]string{"selector": ".tag", "type": "list"},
			}},
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	want := &Document{
		Parsed: map[string]interface{}{
			"items": []interface{}{map[string]interface{}{"title": "Docs", "price": nil}},
			"tags":  []interface{}{},
		},
		Emails:        []string{"info@example.com"},
		PhoneNumbers:  []string{"+12025550123"},
		Links:         []string{"https://example.com/docs"},
		LinksWithText: []LinkWithText{{URL: "https://example.com/docs", Text: "Docs"}},
	}
	if !reflect.DeepEqual(doc, want) {
		t.Errorf("document = %+v, want %+v", doc, want)
	}
}

func TestDocumentPlainLinks(t *testing.T) {
	var doc Document
	if err := json.Unmarshal([]byte(`{"links":["https://example.com"]}`), &doc); err != nil {
		t.Fatal(err)
	}
	if len(doc.Links) != 1 || doc.Links[0] != "https://example.com" || doc.LinksWithText != nil {
		t.Errorf("unexpected links: %+v", doc)
	}
}

func TestDocumentRejectsMalformedExtractionResults(t *testing.T) {
	for _, raw := range []string{`{"parsed":"invalid"}`, `{"linksWithText":["invalid"]}`} {
		var doc Document
		if err := json.Unmarshal([]byte(raw), &doc); err == nil {
			t.Errorf("expected an error decoding %s", raw)
		}
	}
}
