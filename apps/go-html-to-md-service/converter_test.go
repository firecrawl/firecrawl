package main

import (
	"strings"
	"testing"
)

func TestSupNumericConversion(t *testing.T) {
	c := NewConverter()
	cases := []struct {
		name string
		html string
		want string
	}{
		{
			name: "positive exponent",
			html: "<p>2.7 x 10<sup>6</sup> people</p>",
			want: "2.7 x 10^6 people",
		},
		{
			name: "negative exponent",
			html: "<p>5 x 10<sup>-7</sup> m</p>",
			want: "5 x 10^-7 m",
		},
		{
			name: "footnote in price",
			html: "<table><tr><th>Price</th></tr><tr><td>$1,200<sup>1</sup></td></tr></table>",
			want: "$1,200^1",
		},
		{
			name: "ordinal suffix unchanged",
			html: "<p>5<sup>th</sup> of May</p>",
			want: "5th of May",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got, err := c.ConvertHTMLToMarkdown(tc.html)
			if err != nil {
				t.Fatalf("ConvertHTMLToMarkdown failed: %v", err)
			}
			if !strings.Contains(got, tc.want) {
				t.Fatalf("ConvertHTMLToMarkdown(%q) = %q, want substring %q", tc.html, got, tc.want)
			}
		})
	}
}
