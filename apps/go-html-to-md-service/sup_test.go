package main

import (
	"testing"
)

func TestConvertHTMLToMarkdownPreservesSuperscript(t *testing.T) {
	c := NewConverter()
	cases := []struct {
		name string
		html string
		want string
	}{
		{"numeric exponent", "<p>10<sup>6</sup></p>", "10<sup>6</sup>"},
		{"multiple exponents", "<p>x<sup>2</sup> + y<sup>2</sup></p>", `x<sup>2</sup> \+ y<sup>2</sup>`},
		{"negative exponent", "<p>10<sup>−3</sup></p>", "10<sup>−3</sup>"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got, err := c.ConvertHTMLToMarkdown(tc.html)
			if err != nil {
				t.Fatalf("ConvertHTMLToMarkdown returned error: %v", err)
			}
			if got != tc.want {
				t.Fatalf("got %q, want %q", got, tc.want)
			}
		})
	}
}
