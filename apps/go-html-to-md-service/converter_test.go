package main

import (
	"fmt"
	"strings"
	"testing"
)

func TestTableSpans(t *testing.T) {
	const headers = `<table><thead>
		<tr><th rowspan="2">Day</th><th colspan="%d">Blue</th><th colspan="%d">Gold</th></tr>
		<tr><th>AM</th><th>Noon</th><th>PM</th></tr></thead>
		<tbody><tr><th>Fri</th><td>2</td><td>7</td><td>3</td></tr></tbody></table>`
	const fares = `<table><tr><th>From</th><th>To</th><th>Fare</th></tr>
		<tr><td rowspan="%d">Oak</td><td rowspan="%d">Pine</td><td>10</td></tr>
		<tr><td>Ash</td><td>20</td></tr></table>`

	converter := NewConverter()
	for _, tc := range []struct {
		name, html, want string
	}{
		{"noon under blue", fmt.Sprintf(headers, 2, 1), `| Day | Blue / AM | Blue / Noon | Gold / PM |
| --- | --- | --- | --- |
| Fri | 2 | 7 | 3 |`},
		{"noon under gold", fmt.Sprintf(headers, 1, 2), `| Day | Blue / AM | Gold / Noon | Gold / PM |
| --- | --- | --- | --- |
| Fri | 2 | 7 | 3 |`},
		{"origin carries down", fmt.Sprintf(fares, 2, 1), `| From | To | Fare |
| --- | --- | --- |
| Oak | Pine | 10 |
| Oak | Ash | 20 |`},
		{"destination carries down", fmt.Sprintf(fares, 1, 2), `| From | To | Fare |
| --- | --- | --- |
| Oak | Pine | 10 |
| Ash | Pine | 20 |`},
		{"implicit headings and inline formatting", `<table>
			<tr><th colspan="2"><strong>Pets</strong></th></tr>
			<tr><th>Cats</th><th align="right">Dogs</th></tr>
			<tr><td colspan="2"><a href="/list">A | B</a></td></tr></table>`, `| **Pets** / Cats | **Pets** / Dogs |
| --- | --: |
| [A \| B](/list) | [A \| B](/list) |`},
		{"rowspan zero ends with its row group", `<table>
			<tbody><tr><th rowspan="0">A</th><td>1</td></tr><tr><td>2</td></tr></tbody>
			<tbody><tr><th>B</th><td>3</td></tr></tbody></table>`, `|     |     |
| --- | --- |
| A | 1 |
| A | 2 |
| B | 3 |`},
		{"combined body spans and footer", `<table>
			<tr><th>First</th><th>Second</th><th>Value</th></tr>
			<tr><td rowspan="2" colspan="2"><code>x|y</code></td><td>1</td></tr>
			<tr><td>2</td></tr><tfoot><tr><td colspan="3">End</td></tr></tfoot></table>`,
			"| First | Second | Value |\n| --- | --- | --- |\n| `x\\|y` | `x\\|y` | 1 |\n| `x\\|y` | `x\\|y` | 2 |\n| End | End | End |"},
		{"unchanged flat table", `<p>Intro</p><table><caption>Sales</caption>
			<thead><tr><th align="right">Region</th><th>Q1</th></tr></thead>
			<tr><td><strong>East</strong></td><td>3 | 4</td></tr></table><p>Done</p>`, `Intro

| Region | Q1 |
| --: | --- |
| **East** | 3 \| 4 |

Sales

Done`},
		{"unchanged flat multi-row header", `<table><thead>
			<tr><th>One</th><th>Two</th></tr><tr><th>Red</th><th>Blue</th></tr>
			</thead><tr><td>1</td><td>2</td></tr></table>`, `| One | Two |
| --- | --- |
| Red | Blue |
| --- | --- |
| 1 | 2 |`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			got, err := converter.ConvertHTMLToMarkdown(tc.html)
			if err != nil {
				t.Fatal(err)
			}
			if got != tc.want {
				t.Errorf("got:\n%s\nwant:\n%s", got, tc.want)
			}
		})
	}
}

func TestInvalidTableSpans(t *testing.T) {
	converter := NewConverter()
	for _, attr := range []string{
		`colspan="0"`, `rowspan="-2"`, `rowspan="oops"`, `colspan="1001"`,
		`rowspan="999999999"`, `colspan="` + strings.Repeat("9", 100) + `"`,
	} {
		got, err := converter.ConvertHTMLToMarkdown(`<table><tr><th ` + attr + `>A</th><th>B</th></tr><tr><td>1</td><td>2</td></tr></table>`)
		if err != nil {
			t.Fatal(err)
		}
		if got != "| A | B |\n| --- | --- |\n| 1 | 2 |" {
			t.Errorf("%s: got %q", attr, got)
		}
	}
}
