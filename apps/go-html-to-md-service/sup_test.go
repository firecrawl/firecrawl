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

func TestConvertHTMLToMarkdownSuperscriptStripsAttributes(t *testing.T) {
	c := NewConverter()
	cases := []struct {
		name string
		html string
		want string
	}{
		{"event handler and class", `<p>a<sup onclick="alert(1)" class="foo">1</sup></p>`, "a<sup>1</sup>"},
		{"attribute containing markup", "<p>a<sup onmouseover='x' data-x=\"<b>\">1</sup></p>", "a<sup>1</sup>"},
		{"uppercase tag and attribute", "<p><SUP CLASS=x>2</SUP></p>", "<sup>2</sup>"},
		{"nested superscripts", "<p><sup>a<sup>b</sup></sup></p>", "<sup>a<sup>b</sup></sup>"},
		{"empty superscript", "<p><sup></sup>x</p>", "x"},
		{"whitespace-only superscript", "<p><sup> </sup>x</p>", "x"},
		{"inline markup inside superscript", "<p>x<sup><em>2</em></sup></p>", "x<sup>_2_</sup>"},
		{"superscript in table cell", "<table><tr><td>x<sup>2</sup></td></tr></table>", "|     |\n| --- |\n| x<sup>2</sup> |"},
		{"sub is unaffected", "<p>x<sup>2</sup></p><p>y<sub>1</sub></p>", "x<sup>2</sup>\n\ny1"},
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
