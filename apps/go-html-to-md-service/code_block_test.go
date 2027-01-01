package main

import "testing"

func TestConvertHTML_CodeBlockIndentation(t *testing.T) {
	testCases := []struct {
		name           string
		html           string
		expectedOutput string
	}{
		{
			name:           "Code after a list item with YAML",
			html:           "<div><ul><li>x<pre>- a</pre></li></ul><pre>jobs:\n  build:\n    steps: 1</pre></div>",
			expectedOutput: "- x\n\n```\n- a\n```\n\n\n```\njobs:\n  build:\n    steps: 1\n```",
		},
		{
			name:           "Code in a list item",
			html:           "<div><ol><li>x<pre>def f():\n    return 1</pre></li><li>y</li></ol></div>",
			expectedOutput: "1. x\n\n```\ndef f():\n    return 1\n```\n\n2. y",
		},
		{
			name:           "YAML in a list item without a wrapper",
			html:           "<ul><li>x<pre>on:\n  - push\njobs:\n  build: 1</pre></li></ul>",
			expectedOutput: "- x\n\n  ```\n  on:\n    - push\n  jobs:\n    build: 1\n  ```",
		},
		{
			name:           "Code that contains a fence",
			html:           "<div><pre>  a\n```\n  b</pre><pre>x:\n  y: 1</pre></div>",
			expectedOutput: "````\n  a\n```\n  b\n````\n\n```\nx:\n  y: 1\n```",
		},
	}

	converter := NewConverter()
	for _, tc := range testCases {
		t.Run(tc.name, func(t *testing.T) {
			for _, layoutSpacing := range []bool{false, true} {
				output, err := converter.ConvertHTMLToMarkdownWithOptions(tc.html, layoutSpacing)
				if err != nil {
					t.Fatal(err)
				}
				if output != tc.expectedOutput {
					t.Errorf("layoutSpacing=%t got:\n%s\n\nwant:\n%s", layoutSpacing, output, tc.expectedOutput)
				}
			}
		})
	}
}
