package main

import "testing"

func TestConvertHTMLToMarkdownSpacingAndSplitPrices(t *testing.T) {
	tests := []struct {
		name string
		html string
		want string
	}{
		{
			name: "inline metadata with and without space",
			html: `<div><span>Version 4.2.3</span><time>Oct 24</time></div><div><span>Version 4.2.3</span> <time>Oct 24</time></div>`,
			want: "Version 4.2.3 Oct 24\n\nVersion 4.2.3 Oct 24",
		},
		{
			name: "definition list",
			html: `<dl><dt>Seller</dt><dd>Bret Hardman</dd><dt>Category</dt><dd>Productivity</dd></dl>`,
			want: "Seller\nBret Hardman\n\nCategory\nProductivity",
		},
		{
			name: "heading badge and stat spans",
			html: `<h1><span>hermit-abi</span><small>v0.6.0</small></h1><div><span>44</span><span>Versions published</span></div>`,
			want: "# hermit-abi v0.6.0\n\n44 Versions published",
		},
		{
			name: "links with adjacent badges and counts",
			html: `<a href="/releases"><span>v4.6.4</span><span>Latest</span></a> <a href="/search"><span>JavaScript</span><span>76.1%</span></a> <a href="/boosts"><span>0</span><span>boosts</span></a>`,
			want: "[v4.6.4 Latest](/releases) [JavaScript 76.1%](/search) [0 boosts](/boosts)",
		},
		{
			name: "svg title with sibling span and bold handle",
			html: `<a href="/models"><svg><title>google-tensorflow</title></svg> <span>TensorFlow</span></a><p><strong>News Desk</strong><span>@news@example.social</span></p>`,
			want: "[google-tensorflow TensorFlow](/models)\n\n**News Desk** @news@example.social",
		},
		{
			name: "split prices with sup",
			html: `<p>$319<sup>34</sup> / $319<span><sup>34</sup></span> / <span>$</span><span>319</span><sup>34</sup> / €49<sup>95</sup> / $319.<sup>34</sup></p>`,
			want: "$319.34 / $319.34 / $319.34 / €49.95 / $319.34",
		},
		{
			name: "negative inline typography exponents and footnotes",
			html: `<p><b>un</b>believable <span>un</span>believable <code>foo</code>.bar <a href="https://example.com">link</a>, <em>word</em>! x<sup>2</sup> 10<sup>6</sup> text<sup>1</sup></p>`,
			want: "**un**believable unbelievable `foo`.bar [link](https://example.com), _word_! x2 106 text1",
		},
		{
			name: "negative code block and table",
			html: `<pre><code class="language-ts"><span>const</span> x = 1;</code></pre><table><tr><th>Plan</th><th>Price</th></tr><tr><td>Pro</td><td>$19<sup>99</sup></td></tr></table>`,
			want: "```ts\nconst x = 1;\n```\n\n| Plan | Price |\n| --- | --- |\n| Pro | $19.99 |",
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			got := convertHTMLToMarkdown(tc.html)
			if got != tc.want {
				t.Errorf("got %q, want %q", got, tc.want)
			}
		})
	}
}
