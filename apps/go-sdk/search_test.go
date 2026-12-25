package firecrawl

import (
	"context"
	"net/http"
	"net/http/httptest"
	"reflect"
	"testing"

	"github.com/firecrawl/firecrawl/apps/go-sdk/option"
)

func TestSearchResponseMetadata(t *testing.T) {
	for _, tc := range []struct {
		name     string
		response string
		want     *SearchData
	}{
		{
			name:     "metadata and nested results",
			response: `{"success":true,"id":"search-1","creditsUsed":4,"warning":"partial","data":{"web":[{"id":"item-1","title":"Widget"}]}}`,
			want: &SearchData{
				ID: "search-1", CreditsUsed: Float64(4), Warning: "partial",
				Web: []map[string]interface{}{{"id": "item-1", "title": "Widget"}},
			},
		},
		{
			name:     "zero credits with empty results",
			response: `{"success":true,"id":"search-2","creditsUsed":0,"data":{"web":[]}}`,
			want:     &SearchData{ID: "search-2", CreditsUsed: Float64(0), Web: []map[string]interface{}{}},
		},
		{
			name:     "unmetered",
			response: `{"success":true,"id":"search-3","data":{}}`,
			want:     &SearchData{ID: "search-3"},
		},
		{
			name:     "fractional credits",
			response: `{"success":true,"creditsUsed":0.5,"data":{}}`,
			want:     &SearchData{CreditsUsed: Float64(0.5)},
		},
		{
			name:     "malformed results",
			response: `{"success":true,"id":"search-4","creditsUsed":2,"data":{"web":"invalid"}}`,
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				w.Header().Set("Content-Type", "application/json")
				_, _ = w.Write([]byte(tc.response))
			}))
			defer server.Close()

			client, err := NewClient(option.WithAPIKey("fc-test"), option.WithAPIURL(server.URL))
			if err != nil {
				t.Fatalf("NewClient: %v", err)
			}
			got, err := client.Search(context.Background(), "widgets", nil)
			if (err != nil) != (tc.want == nil) || !reflect.DeepEqual(got, tc.want) {
				t.Fatalf("Search = (%+v, %v), want %+v", got, err, tc.want)
			}
		})
	}
}
