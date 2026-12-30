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
			name: "inline metadata whitespace preserved",
			html: `<div class="metadata"><span>Version 4.2.3</span> <time datetime="2026-10-24">Oct 24</time></div>`,
			want: "Version 4.2.3 Oct 24",
		},
		{
			name: "definition list pairs inside divs",
			html: `<div><dt>Seller</dt> <dd>Bret Hardman</dd></div><div><dt>Category</dt> <dd>Productivity</dd></div>`,
			want: "Seller\nBret Hardman\n\nCategory\nProductivity",
		},
		{
			name: "definition list without whitespace",
			html: `<dl><dt>Seller</dt><dd>Bret Hardman</dd><dt>Category</dt><dd>Productivity</dd></dl>`,
			want: "Seller\nBret Hardman\n\nCategory\nProductivity",
		},
		{
			name: "definition list consecutive terms and definitions",
			html: `<dl><dt>Term 1</dt><dt>Term 2</dt><dd>Def A</dd><dd>Def B</dd></dl>`,
			want: "Term 1\nTerm 2\nDef A\nDef B",
		},
		{
			name: "heading with spaced small badge and stat spans",
			html: `<h1><span>hermit-abi</span> <small><button>v0.6.0</button></small></h1><div><span>44</span> <span>Versions published</span></div>`,
			want: "# hermit-abi v0.6.0\n\n44 Versions published",
		},
		{
			name: "comment-separated whitespace between spans and svg",
			html: `<a href="/models"><svg><title>framework-icon</title></svg><!--]--> <!--[-1--> <!--[-1--><span>TensorFlow</span></a><p><span>License:</span><!--]--> <!--[-1--><span>cc-by-4.0</span></p>`,
			want: "[framework-icon TensorFlow](/models)\n\nLicense: cc-by-4.0",
		},
		{
			name: "decorative empty svg with whitespace does not emit leading space",
			html: `<a href="/models"><svg><path d="M0 0"/></svg><!--]--> <span>TensorFlow</span></a>`,
			want: "[TensorFlow](/models)",
		},
		{
			name: "bold display name and spaced at-handle",
			html: `<span class="display-name"><bdi><strong>News Desk</strong></bdi> <span>@news@example.social</span></span>`,
			want: "**News Desk** @news@example.social",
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
			name: "nested ordered list and multi-paragraph list item inside sectioning tags",
			html: `<main><ol><li>First<ol><li>Nested</li></ol></li></ol></main><article><ul><li><p>First para</p><p>Second para</p></li></ul></article>`,
			want: "1. First\n   1. Nested\n\n- First para\n\n  Second para",
		},
		{
			name: "inline code separated by whitespace stays spaced",
			html: `<p>Two variables <code>A</code> <code>B</code> and <strong>Run</strong> <code>npm test</code></p>`,
			want: "Two variables `A` `B` and **Run** `npm test`",
		},
		{
			name: "whitespace preserved after image or icon-only link before formatted element",
			html: `<p><img src="a.png" alt="Logo"> <a href="/home">Home</a> <img src="b.png" alt="B"> <strong>Caption</strong></p><nav><a href="/x" aria-label="One"><svg><path d="M0 0"/></svg></a> <a href="/y" aria-label="Two"><svg><path d="M0 0"/></svg></a></nav>`,
			want: "![Logo](a.png) [Home](/home) ![B](b.png) **Caption**\n\n[One](/x) [Two](/y)",
		},
		{
			name: "heading inside link followed by spaced parenthesized badge",
			html: `<a href="/post"><h3>Title</h3> <span>(new)</span></a>`,
			want: "[**Title** (new)](/post)",
		},
		{
			name: "script style textarea template stripped while noscript preserved",
			html: `<p><span>a <style>.x{}</style></span> <a href="/x">b</a><template>hidden</template><noscript>fallback</noscript></p>`,
			want: "a [b](/x) fallback",
		},
		{
			name: "split price plain, wrapped, split-span, thousands, multi-currency, negative",
			html: `<p>$319<sup>34</sup>, $319<span><sup>34</sup></span>, <span>$</span><span>319</span><sup>34</sup>, <sup>$</sup>319<sup>34</sup>, $1,299<sup>99</sup>, €49<sup>95</sup>, £19<sup>00</sup>, CA$129<sup>99</sup>, -$12<sup>50</sup></p>`,
			want: "$319.34, $319.34, $319.34, $319.34, $1,299.99, €49.95, £19.00, CA$129.99, -$12.50",
		},
		{
			name: "split price with whitespace or newline before sup and after bold integer",
			html: "<p>$319 <sup>34</sup>, $319\n<sup>34</sup>, <strong>$319</strong><sup>34</sup></p>",
			want: "$319.34, $319.34, **$319**.34",
		},
		{
			name: "split price already has decimal separator",
			html: `<p>$319.<sup>34</sup>, <span>$319.</span><sup>34</sup>, $319<sup>.34</sup>, $319.50<sup>12</sup></p>`,
			want: "$319.34, $319.34, $319.34, $319.5012",
		},
		{
			name: "split price inside table cell",
			html: `<table><tr><th>Item</th><th>Price</th></tr><tr><td>Widget</td><td><span>$</span><span>319</span><sup>34</sup></td></tr></table>`,
			want: "| Item | Price |\n| --- | --- |\n| Widget | $319.34 |",
		},
		{
			name: "negative: zero-whitespace inline spans and punctuation stay attached",
			html: `<p><span>un</span>believable, un<span>believable</span>, <span>H</span><span>e</span><span>l</span><span>l</span><span>o</span>, <code>foo</code>.bar, <a href="https://example.com">link</a>, <em>word</em>!, <span>$</span><span>319</span>, <span>alice</span><span>@example.com</span></p>`,
			want: "unbelievable, unbelievable, Hello, `foo`.bar, [link](https://example.com), _word_!, $319, alice@example.com",
		},
		{
			name: "negative: math exponents, ordinals, and linked footnotes untouched",
			html: `<p>x<sup>2</sup>, m<sup>2</sup>, 10<sup>6</sup>, 10<sup>12</sup>, <var>E</var>=<var>m</var><var>c</var><sup>2</sup>, 1<sup>st</sup>, text<sup>1</sup>, foo$129<sup>99</sup>, $50<sup>1</sup>, $50<sup role="doc-noteref">12</sup>, $50<sup><a href="#fn12">12</a></sup>, $50<a href="#fn12"><sup>12</sup></a></p>`,
			want: "x2, m2, 106, 1012, E=mc2, 1st, text1, foo$12999, $501, $5012, $50[12](#fn12), $50 [12](#fn12)",
		},
		{
			name: "negative: sup does not cross block boundary or rewrite inside code",
			html: `<p>$319</p><p><sup>34</sup></p><pre><code class="language-go"><span>fmt</span><span>.</span><span>Println</span>("$19<sup>99</sup>")</code></pre><p><code>$19<sup>99</sup></code></p>`,
			want: "$319\n\n34\n\n```go\nfmt.Println(\"$1999\")\n```\n\n`$1999`",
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
		`<div><span>Version 4.2.3</span> <time>Oct 24</time></div>`,
		`<p><span>$</span><span>319</span><sup>34</sup></p>`,
		`<dl><dt>Seller</dt><dd>Acme</dd></dl>`,
		`<p><span>un</span>believable <code>foo</code>.bar</p>`,
	}
	wants := []string{
		"Version 4.2.3 Oct 24",
		"$319.34",
		"Seller\nAcme",
		"unbelievable `foo`.bar",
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
		b.WriteString("<span>Item</span> <span>42</span> ")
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
