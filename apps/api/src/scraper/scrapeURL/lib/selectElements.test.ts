import { load } from "cheerio";
import { selectElements } from "./selectElements";

const HTML = `
  <section>
    <h2 class="title">One</h2>
    <p>a</p>
    <p class="note" data-x="a ~ b">b</p>
    <h2 class="title">Two (2)</h2>
    <p>c</p>
    <div><p>d</p><span>e</span><p>f</p></div>
    <h2 class="title">Three</h2>
    <p>g</p>
  </section>
  <section><p>h</p><div><h2>One</h2></div><p>i</p></section>
`;

function select(find: () => { toArray(): Array<unknown> }) {
  try {
    return find().toArray();
  } catch {
    return "invalid";
  }
}

describe("selectElements", () => {
  it.each([
    "h2:contains('One') ~ p",
    "h2:contains('One') ~ p:not(h2:contains('Three') ~ p)",
    "h2:contains('Two (2)') ~ *",
    "h2 ~ p ~ div > p ~ span",
    "h2 ~ div p, section ~ section p",
    "*:has(> h2) ~ p",
    "section:has(h2 ~ div)",
    "section:has(> h2 ~ div) p",
    ":is(h2, div) ~ p.note",
    "h2:first ~ p",
    "h2:eq(1) ~ p",
    "p ~ h2:last",
    '[data-x="a ~ b"]',
    '[class~="note"] ~ p',
    "h2 + p ~ h2",
    "table ~ p",
  ])("selects the same elements as cheerio for %s", selector => {
    const soup = load(HTML);
    expect(selectElements(soup, selector).toArray()).toEqual(
      soup(selector).toArray(),
    );
  });

  it.each([
    "~ p",
    "~ p.note",
    "~ p:not(h2 ~ p)",
    "~ p ~ h2",
    "~ div p, ~ h2",
    "+ p, h2 ~ p",
    "+ p ~ h2",
    "h2 ~ p",
    "p ~ span",
    "p:not(p ~ p)",
    "section p ~ p",
    "p ~ p:unknown",
  ])("selects the same elements as cheerio inside a scope for %s", selector => {
    const soup = load(HTML);
    for (const element of soup("body, body *").toArray()) {
      const scope = soup(element);
      expect(select(() => selectElements(soup, selector, scope))).toEqual(
        select(() => scope.find(selector)),
      );
    }
  });

  it("rejects the same selectors as cheerio", () => {
    const soup = load(HTML);
    expect(() => selectElements(soup, "h2:unknown ~ p")).toThrow();
    expect(() => selectElements(soup, "h2 ~ p[")).toThrow();
    expect(() => selectElements(soup, "h2 ~ p:follows-match(0)")).toThrow();
  });

  it("handles sibling selectors on very long lists in linear time", () => {
    const soup = load(
      `<h2>Start</h2>${"<p class='row'>x</p>".repeat(50_000)}<h2>End</h2><p>last</p>`,
    );

    const start = performance.now();
    const selected = selectElements(
      soup,
      "p.row:contains('missing') ~ p, h2:contains('End') ~ p:not(p.row:contains('missing') ~ p)",
    );
    const elapsed = performance.now() - start;

    expect(selected.text()).toBe("last");
    expect(elapsed).toBeLessThan(5000);
  });
});
