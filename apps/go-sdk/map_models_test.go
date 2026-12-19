package firecrawl

import (
	"encoding/json"
	"testing"
)

func TestMapDataUnmarshalLinkForms(t *testing.T) {
	const object = `{"links":[{"url":"https://example.test/old","title":"Old title","description":"Old description"}]}`
	const plain = `{"links":["https://example.test/current"]}`

	for _, tt := range []struct {
		name      string
		snapshots []string
		want      LinkResult
	}{
		{"fresh object", []string{object}, LinkResult{URL: "https://example.test/old", Title: "Old title", Description: "Old description"}},
		{"fresh string", []string{plain}, LinkResult{URL: "https://example.test/current"}},
		{"object followed by string", []string{object, plain}, LinkResult{URL: "https://example.test/current"}},
	} {
		t.Run(tt.name, func(t *testing.T) {
			var data MapData
			for _, snapshot := range tt.snapshots {
				if err := json.Unmarshal([]byte(snapshot), &data); err != nil {
					t.Fatalf("Unmarshal MapData: %v", err)
				}
			}
			if len(data.Links) != 1 || data.Links[0] != tt.want {
				t.Fatalf("links = %#v, want one link %#v", data.Links, tt.want)
			}
		})
	}
}
