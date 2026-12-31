package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/PuerkitoBio/goquery"
	"golang.org/x/net/html"
)

func TestConvertHTMLToMarkdownDefaultOffMatchesLegacy(t *testing.T) {
	t.Setenv("HTML_TO_MARKDOWN_LAYOUT_SPACING", "")
	if defaultLayoutSpacingEnabled() {
		t.Fatal("expected defaultLayoutSpacingEnabled() to be false when env var is unset")
	}

	cases := []struct {
		html string
		want string
	}{
		{
			html: `<div><span>Version 4.2.3</span> <time>Oct 24</time></div>`,
			want: "Version 4.2.3Oct 24",
		},
		{
			html: `<dl><dt>Seller</dt><dd>Bret Hardman</dd></dl>`,
			want: "SellerBret Hardman",
		},
		{
			html: `<p>$319<sup>34</sup></p>`,
			want: "$31934",
		},
	}

	for _, tc := range cases {
		if got := convertHTMLToMarkdown(tc.html, false); got != tc.want {
			t.Errorf("layoutSpacing=false for %q: got %q, want %q", tc.html, got, tc.want)
		}
	}

	t.Setenv("HTML_TO_MARKDOWN_LAYOUT_SPACING", "true")
	if !defaultLayoutSpacingEnabled() {
		t.Fatal("expected defaultLayoutSpacingEnabled() to be true when env var is true")
	}
}

func TestConvertHTMLToMarkdownSpacingAndSplitPrices(t *testing.T) {
	tests := []struct {
		name string
		html string
		want string
	}{
		{
			name: "inline metadata whitespace preserved",
			html: `<div><span>Version 4.2.3</span> <time>Oct 24</time></div>`,
			want: "Version 4.2.3 Oct 24",
		},
		{
			name: "definition list",
			html: `<dl><dt>Seller</dt><dd>Bret Hardman</dd><dt>Category</dt><dd>Productivity</dd></dl>`,
			want: "Seller\nBret Hardman\n\nCategory\nProductivity",
		},
		{
			name: "heading badge and stat spans with html whitespace",
			html: `<h1><span>hermit-abi</span> <small>v0.6.0</small></h1><div><span>44</span> <span>Versions published</span></div>`,
			want: "# hermit-abi v0.6.0\n\n44 Versions published",
		},
		{
			name: "svg title with comment-separated whitespace and bold handle",
			html: `<a href="/models"><svg><title>google-tensorflow</title></svg><!--]--> <span>TensorFlow</span></a><p><bdi><strong>News Desk</strong></bdi> <span>@news@example.social</span></p>`,
			want: "[google-tensorflow TensorFlow](/models)\n\n**News Desk** @news@example.social",
		},
		{
			name: "split prices with sup",
			html: `<p>$319<sup>34</sup> / $319<span><sup>34</sup></span> / <span>$</span><span>319</span><sup>34</sup> / €49<sup>95</sup> / $319.<sup>34</sup></p>`,
			want: "$319.34 / $319.34 / $319.34 / €49.95 / $319.34",
		},
		{
			name: "negative inline typography exponents ordinals and footnotes",
			html: `<p><span>un</span>believable <code>foo</code>.bar <a href="https://example.com">link</a>, <em>word</em>! x<sup>2</sup> 10<sup>6</sup> 1<sup>st</sup> foo$129<sup>99</sup> $50<sup>1</sup> $50<sup role="doc-noteref">12</sup> $50<sup><a href="#fn12">12</a></sup> $50<a href="#fn12"><sup>12</sup></a></p>`,
			want: "unbelievable `foo`.bar [link](https://example.com), _word_! x2 106 1st foo$12999 $501 $5012 $50[12](#fn12) $50 [12](#fn12)",
		},
		{
			name: "negative code block with currency sup and table with split price",
			html: `<pre><code class="language-ts"><span>const</span> price = "$19<sup>99</sup>";</code></pre><p><code>$19<sup>99</sup></code></p><table><tr><th>Plan</th><th>Price</th></tr><tr><td>Pro</td><td>$19<sup>99</sup></td></tr></table>`,
			want: "```ts\nconst price = \"$1999\";\n```\n\n`$1999`\n\n| Plan | Price |\n| --- | --- |\n| Pro | $19.99 |",
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			got := convertHTMLToMarkdown(tc.html, true)
			if got != tc.want {
				t.Errorf("got %q, want %q", got, tc.want)
			}
		})
	}
}

func TestLayoutSpacingParityWithService(t *testing.T) {
	servicePath := filepath.Join("..", "..", "..", "go-html-to-md-service", "spacing.go")
	serviceBytes, err := os.ReadFile(servicePath)
	if os.IsNotExist(err) {
		t.Skip("go-html-to-md-service sibling not present in standalone build context")
	}
	if err != nil {
		t.Fatalf("read service spacing.go: %v", err)
	}
	libBytes, err := os.ReadFile("html-to-markdown.go")
	if err != nil {
		t.Fatalf("read html-to-markdown.go: %v", err)
	}
	const marker = "currencyPriceRe"
	serviceIdx := strings.Index(string(serviceBytes), marker)
	libIdx := strings.Index(string(libBytes), marker)
	if serviceIdx < 0 || libIdx < 0 {
		t.Fatalf("missing shared plugin marker %q", marker)
	}
	if string(serviceBytes)[serviceIdx:] != string(libBytes)[libIdx:] {
		t.Fatal("layoutSpacingPlugin in html-to-markdown.go drifted from apps/go-html-to-md-service/spacing.go")
	}
}

func TestHasContentMedia(t *testing.T) {
	if hasContent(nil) {
		t.Fatal("nil node has content")
	}
	cases := []struct {
		name, markup string
		want         bool
	}{
		{"text", "<span>Hello</span>", true},
		{"empty", "<span> </span>", false},
		{"image", "<img src='a.png'>", true},
		{"missing src", "<img>", false},
		{"empty src", "<img src=''>", false},
		{"whitespace src", "<img src=' '>", true},
		{"empty iframe src", "<iframe src=''></iframe>", false},
		{"whitespace iframe src", "<iframe src=' '></iframe>", true},
		{"missing iframe src", "<iframe></iframe>", false},
		{"nested iframe", "<span><iframe src='/video'></iframe></span>", true},
		{"title", "<a href='/page' title='Go'></a>", true},
		{"aria", "<a href='/page' aria-label='Go'></a>", true},
		{"hash", "<a href='#' title='Go'></a>", false},
		{"empty href", "<a href='' title='Go'></a>", false},
		{"empty title", "<a href='/page' title=''></a>", false},
		{"missing href", "<a title='Go'></a>", false},
		{"missing title and aria", "<a href='/page'></a>", false},
		{"empty aria label", "<a href='/page' aria-label=''></a>", false},
		{"whitespace title", "<a href='/page' title=' '></a>", true},
		{"whitespace aria label", "<a href='/page' aria-label=' '></a>", true},
		{"whitespace href", "<a href=' ' title='Go'></a>", true},
		{"empty then valid nested", "<span><img src=''><span><img src='a.png'></span></span>", true},
		{"decorative svg", "<svg><path></path></svg>", false},
		{"line break", "<br>", true},
		{"rule", "<hr>", true},
		{"multiple", "<span><img src='a.png'><img src='b.png'></span>", true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			root, err := goquery.NewDocumentFromReader(strings.NewReader(tc.markup))
			if err != nil {
				t.Fatal(err)
			}
			node := root.Find("body").Children().First().Get(0)
			if got := hasContent(node); got != tc.want {
				t.Errorf("hasContent(%s) = %t, want %t", tc.markup, got, tc.want)
			}
		})
	}
	if hasContent(&html.Node{Type: html.CommentNode, Data: " "}) {
		t.Fatal("empty comment has content")
	}
}
