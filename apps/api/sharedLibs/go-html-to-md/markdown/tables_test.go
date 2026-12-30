package markdown

import (
	"fmt"
	"strings"
	"testing"

	md "github.com/firecrawl/html-to-markdown"
	"github.com/firecrawl/html-to-markdown/plugin"
)

func TestHeaderRowspan(t *testing.T) {
	const table = `<table><caption>Schedule</caption><colgroup><col span="2"></colgroup><thead>
		<tr><th rowspan="%d"> East </th><th rowspan="%d"> West </th></tr>
		<tr><th> Late </th></tr></thead>
		<tbody><tr><td>3</td><td>5</td></tr></tbody></table>`
	converter := NewConverter()
	for _, tc := range []struct {
		east, west int
		header     string
	}{
		{2, 1, "| East | West / Late |"},
		{1, 2, "| East / Late | West |"},
	} {
		got, err := converter.ConvertString(fmt.Sprintf(table, tc.east, tc.west))
		if err != nil {
			t.Fatal(err)
		}
		if want := tc.header + "\n| --- | --- |\n| 3 | 5 |\n\nSchedule"; got != want {
			t.Errorf("got %q, want %q", got, want)
		}
	}
}

func TestTableSpanFallback(t *testing.T) {
	original := md.NewConverter("", true, nil).Use(plugin.GitHubFlavored(), plugin.RobustCodeBlock())
	converter := NewConverter()
	for name, table := range map[string]string{
		"overlap": `<table><tr><td>A</td><td rowspan="2">B</td></tr><tr><td colspan="2">C</td></tr></table>`,
		"large grid": `<table><tr><td colspan="1000" rowspan="0">A</td></tr>` +
			strings.Repeat("<tr></tr>", 100) + `</table>`,
		"large cell":          `<table><tr><td colspan="1000">` + strings.Repeat("A", 8192) + `</td></tr></table>`,
		"overflowing colspan": `<table><tr><td colspan="2">A</td><td colspan="65536">B</td></tr></table>`,
		"overflowing rowspan": `<table><tr><td colspan="2">A</td><td rowspan="99999999999999999999999">B</td></tr></table>`,
		"nested, outer span":  `<table><tr><td colspan="2"><table><tr><td>A</td></tr></table></td></tr></table>`,
		"nested, inner span":  `<table><tr><td><table><tr><td colspan="2">A</td></tr></table></td></tr></table>`,
	} {
		t.Run(name, func(t *testing.T) {
			want, err := original.ConvertString(table)
			if err != nil {
				t.Fatal(err)
			}
			got, err := converter.ConvertString(table + `<table><tr><td colspan="2">Next</td></tr></table>`)
			if err != nil {
				t.Fatal(err)
			}
			if got != want+"\n\n|     |     |\n| --- | --- |\n| Next | Next |" {
				t.Error("expected the original table followed by an expanded table")
			}
		})
	}
}
