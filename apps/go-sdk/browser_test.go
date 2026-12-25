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

func browserTestClient(t *testing.T, captured chan<- capturedRequest) *Client {
	t.Helper()
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		captured <- captureRequest(r)
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{"success":true,"id":"session-1"}`))
	}))
	t.Cleanup(server.Close)

	client, err := NewClient(
		option.WithAPIKey("fc-test"),
		option.WithAPIURL(server.URL),
	)
	if err != nil {
		t.Fatalf("NewClient: %v", err)
	}
	return client
}

func TestBrowserSendsLocation(t *testing.T) {
	captured := make(chan capturedRequest, 1)
	client := browserTestClient(t, captured)

	if _, err := client.Browser(context.Background(), &BrowserOptions{
		Location: &BrowserLocation{Country: "GB"},
	}); err != nil {
		t.Fatalf("Browser: %v", err)
	}

	req := <-captured
	if req.path != "/v2/browser" {
		t.Fatalf("path = %q, want /v2/browser", req.path)
	}
	var body map[string]any
	if err := json.Unmarshal([]byte(req.body), &body); err != nil {
		t.Fatalf("decode body: %v", err)
	}
	want := map[string]any{"location": map[string]any{"country": "GB"}}
	if !reflect.DeepEqual(body, want) {
		t.Fatalf("body = %v, want %v", body, want)
	}
}

func TestBrowserOmitsLocationWhenUnset(t *testing.T) {
	captured := make(chan capturedRequest, 1)
	client := browserTestClient(t, captured)

	if _, err := client.Browser(context.Background(), &BrowserOptions{TTL: Int(60)}); err != nil {
		t.Fatalf("Browser: %v", err)
	}

	var body map[string]any
	if err := json.Unmarshal([]byte((<-captured).body), &body); err != nil {
		t.Fatalf("decode body: %v", err)
	}
	if _, ok := body["location"]; ok {
		t.Fatalf("body has location: %v", body)
	}
}

func TestBrowserConnectionURLsSurviveResponseDecoding(t *testing.T) {
	const connectionURLs = `"cdpUrl":"wss://browser.example.test/cdp","liveViewUrl":"https://browser.example.test/view","interactiveLiveViewUrl":"https://browser.example.test/control"`
	tests := []struct {
		name     string
		method   string
		path     string
		response string
		call     func(*Client) (interface{}, error)
	}{
		{
			name:     "create",
			method:   http.MethodPost,
			path:     "/v2/browser",
			response: `{"success":true,"id":"session-1",` + connectionURLs + `}`,
			call: func(client *Client) (interface{}, error) {
				return client.Browser(context.Background(), nil)
			},
		},
		{
			name:     "list",
			method:   http.MethodGet,
			path:     "/v2/browser",
			response: `{"success":true,"sessions":[{"id":"session-1","status":"active",` + connectionURLs + `}]}`,
			call: func(client *Client) (interface{}, error) {
				return client.ListBrowsers(context.Background(), "")
			},
		},
		{
			name:     "execute",
			method:   http.MethodPost,
			path:     "/v2/browser/session-1/execute",
			response: `{"success":true,"stdout":"hello",` + connectionURLs + `}`,
			call: func(client *Client) (interface{}, error) {
				return client.BrowserExecute(context.Background(), "session-1", "print('hello')", nil)
			},
		},
		{
			name:     "interact",
			method:   http.MethodPost,
			path:     "/v2/scrape/job-1/interact",
			response: `{"success":true,"stdout":"hello",` + connectionURLs + `}`,
			call: func(client *Client) (interface{}, error) {
				return client.Interact(context.Background(), "job-1", "console.log('hello')", nil)
			},
		},
		{
			name:     "interact without optional connection URLs",
			method:   http.MethodPost,
			path:     "/v2/scrape/job-1/interact",
			response: `{"success":true,"stdout":"hello","exitCode":0}`,
			call: func(client *Client) (interface{}, error) {
				return client.Interact(context.Background(), "job-1", "console.log('hello')", nil)
			},
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			captured := make(chan capturedRequest, 1)
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				captured <- captureRequest(r)
				w.Header().Set("Content-Type", "application/json")
				_, _ = w.Write([]byte(tc.response))
			}))
			defer server.Close()

			client, err := NewClient(option.WithAPIKey("fc-test"), option.WithAPIURL(server.URL))
			if err != nil {
				t.Fatalf("NewClient: %v", err)
			}
			result, err := tc.call(client)
			if err != nil {
				t.Fatalf("request: %v", err)
			}
			req := <-captured
			if req.method != tc.method || req.path != tc.path {
				t.Fatalf("request = %s %s, want %s %s", req.method, req.path, tc.method, tc.path)
			}
			encoded, err := json.Marshal(result)
			if err != nil {
				t.Fatalf("marshal result: %v", err)
			}
			var got, want map[string]any
			if err := json.Unmarshal(encoded, &got); err != nil {
				t.Fatalf("decode marshaled SDK response: %v", err)
			}
			if err := json.Unmarshal([]byte(tc.response), &want); err != nil {
				t.Fatalf("decode fixture: %v", err)
			}
			if !reflect.DeepEqual(got, want) {
				t.Errorf("decoded SDK response = %s, want %s", encoded, tc.response)
			}
		})
	}
}
