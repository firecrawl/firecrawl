package firecrawl

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/firecrawl/firecrawl/apps/go-sdk/option"
)

// utf8BOMTestPrefix is spelled independently of stripUTF8BOM so these tests
// still fail if the client strips the wrong bytes.
var utf8BOMTestPrefix = []byte{0xEF, 0xBB, 0xBF}

func writeJSONWithBOM(w http.ResponseWriter, status int, body string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_, _ = w.Write(append(append([]byte{}, utf8BOMTestPrefix...), body...))
}

func TestScrapeDecodesJSONWithLeadingUTF8BOM(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v2/scrape" {
			t.Errorf("unexpected path %s", r.URL.Path)
		}
		writeJSONWithBOM(w, http.StatusOK, `{"success":true,"data":{"markdown":"# Hello"}}`)
	}))
	defer server.Close()

	client, err := NewClient(option.WithAPIKey("fc-test"), option.WithAPIURL(server.URL))
	if err != nil {
		t.Fatalf("NewClient: %v", err)
	}

	doc, err := client.Scrape(context.Background(), "https://example.com", nil)
	if err != nil {
		t.Fatalf("Scrape: %v", err)
	}
	if doc == nil {
		t.Fatal("expected document, got nil")
	}
	if doc.Markdown != "# Hello" {
		t.Errorf("Markdown = %q, want # Hello", doc.Markdown)
	}
}

func TestScrapePreservesStructuredErrorWithLeadingUTF8BOM(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		writeJSONWithBOM(w, http.StatusBadRequest, `{"success":false,"error":"URL is invalid","code":"SCRAPE_INVALID_URL","requiresAction":{"type":"accept_terms","terms":"acme","version":"2","url":"https://example.com/terms"}}`)
	}))
	defer server.Close()

	client, err := NewClient(option.WithAPIKey("fc-test"), option.WithAPIURL(server.URL))
	if err != nil {
		t.Fatalf("NewClient: %v", err)
	}

	doc, err := client.Scrape(context.Background(), "https://example.com", nil)
	if doc != nil {
		t.Errorf("expected nil document, got %+v", doc)
	}
	var fe *FirecrawlError
	if !errors.As(err, &fe) {
		t.Fatalf("expected *FirecrawlError, got %T: %v", err, err)
	}
	if fe.StatusCode != http.StatusBadRequest {
		t.Errorf("StatusCode = %d, want %d", fe.StatusCode, http.StatusBadRequest)
	}
	if fe.Message != "URL is invalid" {
		t.Errorf("Message = %q, want %q", fe.Message, "URL is invalid")
	}
	if fe.ErrorCode != "SCRAPE_INVALID_URL" {
		t.Errorf("ErrorCode = %q, want SCRAPE_INVALID_URL", fe.ErrorCode)
	}
	if fe.RequiresAction == nil {
		t.Fatal("RequiresAction is nil")
	}
	action := fe.RequiresAction
	if action.Type != "accept_terms" || action.Terms != "acme" || action.Version != "2" || action.URL != "https://example.com/terms" {
		t.Errorf("RequiresAction = %+v", action)
	}
}

func TestParseDecodesMultipartJSONWithLeadingUTF8BOM(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost || r.URL.Path != "/v2/parse" {
			t.Errorf("unexpected request: %s %s", r.Method, r.URL.Path)
		}
		if ct := r.Header.Get("Content-Type"); !strings.HasPrefix(ct, "multipart/form-data") {
			t.Errorf("Content-Type = %q, want multipart/form-data", ct)
		}
		writeJSONWithBOM(w, http.StatusOK, `{"success":true,"data":{"markdown":"# Parsed"}}`)
	}))
	defer server.Close()

	client, err := NewClient(option.WithAPIKey("fc-test"), option.WithAPIURL(server.URL))
	if err != nil {
		t.Fatalf("NewClient: %v", err)
	}

	doc, err := client.Parse(context.Background(), NewParseFileFromBytes("upload.html", []byte("<html>hi</html>")), nil)
	if err != nil {
		t.Fatalf("Parse: %v", err)
	}
	if doc == nil {
		t.Fatal("expected document, got nil")
	}
	if doc.Markdown != "# Parsed" {
		t.Errorf("Markdown = %q, want # Parsed", doc.Markdown)
	}
}
