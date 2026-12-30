package main

import (
	"fmt"
	"strings"
	"sync"
	"testing"
)

func TestLayoutSpacingAndSplitPrices(t *testing.T) {
	converter := NewConverter()

	tests := []struct {
		name string
		html string
		want string
	}{
		{
			name: "inline metadata with whitespace preserved",
			html: `<div class="metadata"><span>Version 4.2.3</span> <time datetime="2026-10-24">Oct 24</time></div>`,
			want: "Version 4.2.3 Oct 24",
		},
		{
			name: "inline metadata without whitespace",
			html: `<div class="metadata"><span>Version 4.2.3</span><time datetime="2026-10-24">Oct 24</time></div>`,
			want: "Version 4.2.3 Oct 24",
		},
		{
			name: "definition list pairs inside divs with whitespace",
			html: `<div><dt>Seller</dt> <dd>Bret Hardman</dd></div><div><dt>Category</dt> <dd>Productivity</dd></div>`,
			want: "Seller\nBret Hardman\n\nCategory\nProductivity",
		},
		{
			name: "definition list without whitespace",
			html: `<dl><dt>Seller</dt><dd>Bret Hardman</dd><dt>Category</dt><dd>Productivity</dd></dl>`,
			want: "Seller\nBret Hardman\n\nCategory\nProductivity",
		},
		{
			name: "definition list multiple definitions per term",
			html: `<dl><dt>Platforms</dt><dd>iOS</dd><dd>macOS</dd></dl>`,
			want: "Platforms\niOS\nmacOS",
		},
		{
			name: "heading with nested span and small badge",
			html: `<h1><span>hermit-abi</span><small>v0.6.0</small></h1>`,
			want: "# hermit-abi v0.6.0",
		},
		{
			name: "heading text with small badge",
			html: `<h1>hermit-abi<small>v0.6.0</small></h1>`,
			want: "# hermit-abi v0.6.0",
		},
		{
			name: "numeric stat followed by label span",
			html: `<div><span>44</span><span>Versions published</span></div>`,
			want: "44 Versions published",
		},
		{
			name: "link with release version and badge span",
			html: `<a href="/releases"><span>v4.6.4</span><span>Latest</span></a>`,
			want: "[v4.6.4 Latest](/releases)",
		},
		{
			name: "link with language name and percentage span",
			html: `<a href="/search"><span>JavaScript</span><span>76.1%</span></a>`,
			want: "[JavaScript 76.1%](/search)",
		},
		{
			name: "link with svg title and comment-separated whitespace",
			html: `<a href="/models"><svg><title>framework-icon</title></svg><!--]--> <!--[-1--> <!--[-1--><span>TensorFlow</span></a>`,
			want: "[framework-icon TensorFlow](/models)",
		},
		{
			name: "link with decorative empty svg and whitespace",
			html: `<a href="/models"><svg><path d="M0 0"/></svg><!--]--> <span>TensorFlow</span></a>`,
			want: "[TensorFlow](/models)",
		},
		{
			name: "label colon and value separated by comments and whitespace",
			html: `<span>License:</span><!--]--> <!--[-1--><span>cc-by-4.0</span>`,
			want: "License: cc-by-4.0",
		},
		{
			name: "label colon and value without whitespace",
			html: `<span>License:</span><span>cc-by-4.0</span>`,
			want: "License: cc-by-4.0",
		},
		{
			name: "strong display name and at-handle without whitespace",
			html: `<strong>News Desk</strong><span>@news@example.social</span>`,
			want: "**News Desk** @news@example.social",
		},
		{
			name: "strong display name and at-handle with whitespace",
			html: `<strong>News Desk</strong> <span>@news@example.social</span>`,
			want: "**News Desk** @news@example.social",
		},
		{
			name: "link with count and label spans",
			html: `<a href="/boosts"><span>0</span><span>boosts</span></a>`,
			want: "[0 boosts](/boosts)",
		},
		{
			name: "link with strong count and label span",
			html: `<a href="/boosts"><strong>0</strong><span>boosts</span></a>`,
			want: "[**0** boosts](/boosts)",
		},
		{
			name: "flex container lowercase siblings",
			html: `<div style="display:flex;gap:8px"><span>open</span><span>issues</span></div>`,
			want: "open issues",
		},
		{
			name: "html5 sectioning elements do not glue",
			html: `<header>Site Title</header><main><section>Body copy</section></main><footer>Copyright</footer>`,
			want: "Site Title\n\nBody copy\n\nCopyright",
		},
		{
			name: "details summary does not glue to body",
			html: `<details><summary>Compatibility</summary>Requires v18.0</details>`,
			want: "Compatibility\n\nRequires v18.0",
		},
		{
			name: "inline code separated by whitespace stays spaced",
			html: `<p>Two variables <code>A</code> <code>B</code></p>`,
			want: "Two variables `A` `B`",
		},
		{
			name: "strong followed by inline code with whitespace",
			html: `<p><strong>Run</strong> <code>npm test</code></p>`,
			want: "**Run** `npm test`",
		},
		{
			name: "split price plain sup",
			html: `<p>$319<sup>34</sup></p>`,
			want: "$319.34",
		},
		{
			name: "split price wrapped sup inside span",
			html: `<p>$319<span><sup>34</sup></span></p>`,
			want: "$319.34",
		},
		{
			name: "split price separate currency and integer spans",
			html: `<p><span>$</span><span>319</span><sup>34</sup></p>`,
			want: "$319.34",
		},
		{
			name: "split price pretty-printed multi-line spans",
			html: "<p>\n  <span>$</span>\n  <span>319</span>\n  <sup>34</sup>\n</p>",
			want: "$319.34",
		},
		{
			name: "split price superscript currency symbol",
			html: `<p><sup>$</sup>319<sup>34</sup></p>`,
			want: "$319.34",
		},
		{
			name: "split price with thousands separator",
			html: `<p>$1,299<sup>99</sup></p>`,
			want: "$1,299.99",
		},
		{
			name: "split price euro and pound",
			html: `<p>€49<sup>95</sup> and £19<sup>00</sup></p>`,
			want: "€49.95 and £19.00",
		},
		{
			name: "split price trailing euro currency",
			html: `<p>49<sup>95</sup>€</p>`,
			want: "49.95€",
		},
		{
			name: "split price country prefix and ISO code",
			html: `<p>CA$129<sup>99</sup> or USD 319<sup>34</sup></p>`,
			want: "CA$129.99 or USD 319.34",
		},
		{
			name: "split price negative amount",
			html: `<p>-$12<sup>50</sup></p>`,
			want: "-$12.50",
		},
		{
			name: "split price already has decimal dot before sup",
			html: `<p>$319.<sup>34</sup> and <span>$319.</span><sup>34</sup> and $319<sup>.34</sup></p>`,
			want: "$319.34 and $319.34 and $319.34",
		},
		{
			name: "split price inside table cell",
			html: `<table><tr><th>Item</th><th>Price</th></tr><tr><td>Widget</td><td><span>$</span><span>319</span><sup>34</sup></td></tr></table>`,
			want: "| Item | Price |\n| --- | --- |\n| Widget | $319.34 |",
		},
		{
			name: "negative: mid-word bold formatting stays attached",
			html: `<p><b>un</b>believable and un<b>believ</b>able</p>`,
			want: "**un**believable and un**believ**able",
		},
		{
			name: "negative: mid-word span formatting stays attached",
			html: `<p><span>un</span>believable and un<span>believable</span></p>`,
			want: "unbelievable and unbelievable",
		},
		{
			name: "negative: per-letter spans stay attached",
			html: `<p><span>H</span><span>e</span><span>l</span><span>l</span><span>o</span></p>`,
			want: "Hello",
		},
		{
			name: "negative: code followed by dot member access",
			html: `<p><code>foo</code>.bar</p>`,
			want: "`foo`.bar",
		},
		{
			name: "negative: link followed by comma",
			html: `<p><a href="https://example.com">link</a>, next</p>`,
			want: "[link](https://example.com), next",
		},
		{
			name: "negative: emphasis followed by exclamation mark",
			html: `<p><em>word</em>!</p>`,
			want: "_word_!",
		},
		{
			name: "negative: split currency without superscript stays attached",
			html: `<p><span>$</span><span>319</span> and <span>76.1</span><span>%</span></p>`,
			want: "$319 and 76.1%",
		},
		{
			name: "negative: parenthesized spans stay attached",
			html: `<p><span>(</span><span>edit</span><span>)</span></p>`,
			want: "(edit)",
		},
		{
			name: "negative: math exponents untouched",
			html: `<p>x<sup>2</sup>, m<sup>2</sup>, 10<sup>6</sup>, 10<sup>12</sup>, <var>E</var>=<var>m</var><var>c</var><sup>2</sup></p>`,
			want: "x2, m2, 106, 1012, E=mc2",
		},
		{
			name: "negative: footnotes and ordinals untouched",
			html: `<p>text<sup>1</sup> ref<sup>12</sup> 1<sup>st</sup> 2<sup>nd</sup> $50<sup>1</sup> $50<sup><a href="#fn12">12</a></sup> $50<sup role="doc-noteref">12</sup> $319.50<sup>12</sup></p>`,
			want: "text1 ref12 1st 2nd $501 $50[12](#fn12) $5012 $319.5012",
		},
		{
			name: "negative: sup does not cross block boundary",
			html: `<p>$319</p><p><sup>34</sup></p>`,
			want: "$319\n\n34",
		},
		{
			name: "negative: code block tokens are not mutated",
			html: `<pre><code class="language-go"><span>fmt</span><span>.</span><span>Println</span><span>(</span><span>10</span><span>)</span></code></pre>`,
			want: "```go\nfmt.Println(10)\n```",
		},
		{
			name: "nested ordered list inside main preserves indentation",
			html: `<main><ol><li>First<ol><li>Nested</li></ol></li></ol></main>`,
			want: "1. First\n   1. Nested",
		},
		{
			name: "multi-paragraph list item inside article preserves indentation",
			html: `<article><ul><li><p>First para</p><p>Second para</p></li></ul></article>`,
			want: "- First para\n\n  Second para",
		},
		{
			name: "heavily indented multi-byte currency split price",
			html: "<p>\n  <span>      €</span>\n  <span>49</span>\n  <sup>95</sup>\n</p>",
			want: "€49.95",
		},
		{
			name: "heavily indented dollar split price",
			html: "<p><span>$</span>\n                  <span>319</span>\n                  <sup>34</sup></p>",
			want: "$319.34",
		},
		{
			name: "heavily indented trailing euro split price",
			html: "<p>49<sup>95</sup>\n                  €</p>",
			want: "49.95\n€",
		},
		{
			name: "split price with space or newline before sup",
			html: "<p>$319 <sup>34</sup> and $319\n<sup>34</sup> and 49 <sup>95</sup> €</p>",
			want: "$319.34 and $319.34 and 49.95 €",
		},
		{
			name: "split price after formatted bold or link integer",
			html: `<p><strong>$319</strong><sup>34</sup> and <a href="/buy">$319</a><sup>34</sup></p>`,
			want: "**$319**.34 and [$319](/buy).34",
		},
		{
			name: "split price followed by unit or currency spans",
			html: `<p>$319<sup>34</sup><span>per month</span>, $319<sup>34</sup><span>USD</span>, 49<sup>95</sup><span>€</span>, 49<span><sup>95</sup></span><span>€</span></p>`,
			want: "$319.34 per month, $319.34 USD, 49.95€, 49.95€",
		},
		{
			name: "split price 3-letter currency prefix and footnote id guard",
			html: `<p>USD$129<sup>99</sup> and $50<sup id="fnref:12">12</sup></p>`,
			want: "USD$129.99 and $5012",
		},
		{
			name: "whitespace preserved after image or icon-only link before formatted element",
			html: `<p><img src="a.png" alt="Logo"> <a href="/home">Home</a> <img src="b.png" alt="B"> <strong>Caption</strong></p><nav><a href="/x" aria-label="One"><svg><path d="M0 0"/></svg></a> <a href="/y" aria-label="Two"><svg><path d="M0 0"/></svg></a></nav>`,
			want: "![Logo](a.png) [Home](/home) ![B](b.png) **Caption**\n\n[One](/x) [Two](/y)",
		},
		{
			name: "consecutive dt elements stay grouped without blank line",
			html: `<dl><dt>Term 1</dt><dt>Term 2</dt><dd>Def</dd></dl>`,
			want: "Term 1\nTerm 2\nDef",
		},
		{
			name: "heading inside link followed by parenthesized badge",
			html: `<a href="/post"><h3>Title</h3> <span>(new)</span></a>`,
			want: "[**Title** (new)](/post)",
		},
		{
			name: "negative: obfuscated email, times, namespaces, URI schemes, brands, short versions, CJK dates",
			html: `<p><span>alice</span><span>@example.com</span>, <span>12:</span><span>30</span>, <span>std::</span><span>vector</span>, <span>mailto:</span><span>a@b.com</span>, <span>ssh:</span><span>git@host</span>, <span>git:</span><span>repo</span>, <span>urn:</span><span>isbn:123</span>, <span>Git</span><span>Hub</span>, <span>v</span><span>2</span>, <span>1</span><span>st</span>, <span>HTTP</span><span>2</span>, <span>2026</span><span>年</span><span>12</span><span>月</span></p>`,
			want: "alice@example.com, 12:30, std::vector, mailto:a@b.com, ssh:git@host, git:repo, urn:isbn:123, GitHub, v2, 1st, HTTP2, 2026年12月",
		},
		{
			name: "negative: anchor-wrapped fragment footnote and code-embedded currency sup untouched",
			html: `<p>$50<a href="#fn12"><sup>12</sup></a> and <a href="/buy">$319<sup>34</sup></a> and <code>$19<sup>99</sup></code></p>`,
			want: "$50 [12](#fn12) and [$319.34](/buy) and `$1999`",
		},
		{
			name: "negative: drop-cap, span-adjacent, and comment-separated intraword bold",
			html: `<p><b>U</b>nbelievable, <span>un</span><b>believ</b><span>able</span>, <b>un</b><!-- c -->believable</p>`,
			want: "**U**nbelievable, un**believ**able, **un**believable",
		},
		{
			name: "negative: zero margin style does not insert space",
			html: `<p><span style="margin-left: 0">foo</span><span>bar</span></p>`,
			want: "foobar",
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			got, err := converter.ConvertHTMLToMarkdown(tc.html)
			if err != nil {
				t.Fatalf("ConvertHTMLToMarkdown returned error: %v", err)
			}
			if got != tc.want {
				t.Errorf("got %q, want %q", got, tc.want)
			}
		})
	}
}

func TestConverterConcurrency(t *testing.T) {
	converter := NewConverter()
	inputs := []string{
		`<div><span>Version 4.2.3</span><time>Oct 24</time></div>`,
		`<p><span>$</span><span>319</span><sup>34</sup></p>`,
		`<dl><dt>Seller</dt><dd>Acme</dd></dl>`,
		`<p><b>un</b>believable <code>foo</code>.bar</p>`,
	}
	wants := []string{
		"Version 4.2.3 Oct 24",
		"$319.34",
		"Seller\nAcme",
		"**un**believable `foo`.bar",
	}

	var wg sync.WaitGroup
	errs := make(chan error, 32)
	for g := 0; g < 8; g++ {
		wg.Add(1)
		go func(id int) {
			defer wg.Done()
			for i := 0; i < 20; i++ {
				idx := (id + i) % len(inputs)
				got, err := converter.ConvertHTMLToMarkdown(inputs[idx])
				if err != nil {
					errs <- err
					return
				}
				if got != wants[idx] {
					errs <- fmt.Errorf("input %d: got %q, want %q", idx, got, wants[idx])
					return
				}
			}
		}(g)
	}
	wg.Wait()
	close(errs)
	for err := range errs {
		t.Fatal(err)
	}
}

func TestLargeSiblingSpanList(t *testing.T) {
	converter := NewConverter()
	const count = 2000
	var b strings.Builder
	b.WriteString("<div>")
	for i := 0; i < count; i++ {
		b.WriteString("<span>Item</span><span>42</span> ")
	}
	b.WriteString("</div>")

	out, err := converter.ConvertHTMLToMarkdown(b.String())
	if err != nil {
		t.Fatalf("ConvertHTMLToMarkdown failed: %v", err)
	}
	want := strings.TrimSpace(strings.Repeat("Item 42 ", count))
	if out != want {
		t.Fatalf("output mismatch for %d sibling pairs: got len=%d, want len=%d", count, len(out), len(want))
	}
}
