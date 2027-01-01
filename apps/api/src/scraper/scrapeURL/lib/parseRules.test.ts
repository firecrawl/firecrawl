import {
  MAX_PARSE_DEPTH,
  MAX_PARSE_EVALUATIONS,
  MAX_PARSE_FIELDS,
  executeParseRules,
  parseFormatWithOptions,
  parseHtmlWithRules,
  parseRulesSchema,
} from "./parseRules";
import type { ParseRule, ParseRuleObject, ParseRules } from "./parseRules";

const list = (selector: string): ParseRuleObject => ({
  selector,
  type: "list",
});

describe("parseRulesSchema", () => {
  it("accepts shorthand string rules and full object rules", () => {
    const input = {
      type: "parse",
      rules: {
        title: "h1",
        heroLink: "a.hero@href",
        emailLinkText: 'a[href*="user@example.com"]',
        emailLinkHref: 'a[href*="user@example.com"]@href',
        description: { selector: "p.desc" },
        bodyHtml: { selector: ".body", output: "html" },
        tags: { selector: ".tag", type: "list", output: "text" },
        items: {
          selector: ".card",
          type: "list",
          output: {
            id: ":scope@data-id",
            name: "h2",
            url: { selector: "a", output: "@href" },
          },
        },
      },
    };

    const parsed = parseFormatWithOptions.parse(input);
    expect(parsed.type).toBe("parse");
    expect(Object.keys(parsed.rules)).toHaveLength(8);
  });

  it("allows nesting up to MAX_PARSE_DEPTH (5 levels)", () => {
    const depth5: ParseRules = {
      l1: {
        selector: ".l1",
        output: {
          l2: {
            selector: ".l2",
            output: {
              l3: {
                selector: ".l3",
                output: {
                  l4: {
                    selector: ".l4",
                    output: {
                      l5: "span",
                    },
                  },
                },
              },
            },
          },
        },
      },
    };

    expect(parseRulesSchema.safeParse(depth5).success).toBe(true);
  });

  it("rejects nesting deeper than MAX_PARSE_DEPTH (depth 6)", () => {
    const depth6: ParseRules = {
      l1: {
        selector: ".l1",
        output: {
          l2: {
            selector: ".l2",
            output: {
              l3: {
                selector: ".l3",
                output: {
                  l4: {
                    selector: ".l4",
                    output: {
                      l5: {
                        selector: ".l5",
                        output: {
                          l6: "span",
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    };

    const result = parseRulesSchema.safeParse(depth6);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.message).toContain(
        `maximum nesting depth of ${MAX_PARSE_DEPTH}`,
      );
    }
  });

  it("allows exactly MAX_PARSE_FIELDS (100) fields and rejects 101", () => {
    const rules100: ParseRules = {};
    for (let i = 0; i < MAX_PARSE_FIELDS; i++) {
      rules100[`f${i}`] = "span";
    }
    expect(parseRulesSchema.safeParse(rules100).success).toBe(true);

    const rules101: ParseRules = { ...rules100, f100: "span" };
    const overFlat = parseRulesSchema.safeParse(rules101);
    expect(overFlat.success).toBe(false);
    if (!overFlat.success) {
      expect(overFlat.error.issues[0]?.message).toContain(
        `cannot exceed ${MAX_PARSE_FIELDS} total fields`,
      );
    }

    // Also count nested fields toward the 100-field cap: 1 parent + 100 children = 101.
    const nestedChildren: ParseRules = {};
    for (let i = 0; i < MAX_PARSE_FIELDS; i++) {
      nestedChildren[`c${i}`] = "span";
    }
    const overNested = parseRulesSchema.safeParse({
      parent: { selector: ".card", output: nestedChildren },
    });
    expect(overNested.success).toBe(false);
  });

  it("rejects invalid selectors, outputs, keys, and empty rule maps", () => {
    const invalidInputs: Array<unknown> = [
      {},
      null,
      [],
      { title: "" },
      { title: "   " },
      { link: "@href" },
      { link: "a@" },
      { link: "a@123invalid" },
      { bad: "div[[[" },
      { bad: "<div>hello</div>" },
      { bad: { selector: "<span>injected</span>" } },
      { bad: "a".repeat(1001) },
      { bad: { selector: "" } },
      { bad: { selector: "div[[[" } },
      { bad: { selector: "h1", type: "array" } },
      { bad: { selector: "h1", output: "markdown" } },
      { bad: { selector: "h1", output: "@" } },
      { bad: { selector: "h1", output: "@123" } },
      { bad: { selector: "h1", output: {} } },
      { bad: { selector: "h1", extra: true } },
      { "": "h1" },
      JSON.parse('{"__proto__": "h1"}'),
      { constructor: "h1" },
      { prototype: "h1" },
    ];

    for (const candidate of invalidInputs) {
      const res = parseRulesSchema.safeParse(candidate);
      expect(res.success).toBe(false);
    }
  });
});

describe("parseHtmlWithRules", () => {
  const catalogHtml = `
    <html>
      <body>
        <main>
          <h1>  Featured   Products\n\t&amp; Deals </h1>
          <a class="cta" href="https://shop.example/deals">Shop\u00A0Now</a>
          <a href="mailto:sales@shop.example">Email Sales</a>
          <div class="rich"><p>Hello <strong>World</strong></p></div>
          <span class="empty">   </span>
          <input class="flag" disabled />
          <section class="products">
            <article class="card" data-id="p-1">
              <h2 class="name">Widget Alpha</h2>
              <span class="price">$19.99</span>
              <a class="link" href="https://shop.example/p-1">View</a>
              <ul class="tags">
                <li data-code="new">New</li>
                <li data-code="sale">Sale</li>
                <li>Featured</li>
              </ul>
              <div class="meta">
                <span class="sku">SKU-001</span>
              </div>
            </article>
            <article class="card" data-id="p-2">
              <h2 class="name">Widget Beta</h2>
              <span class="price">$29.99</span>
              <ul class="tags"></ul>
            </article>
          </section>
        </main>
      </body>
    </html>
  `;

  it("extracts shorthand text, attributes, html, nested lists, and scoped fields", () => {
    const attrRule: ParseRuleObject = {
      selector: ".tags li",
      type: "list",
      output: "@data-code",
    };
    const titleRule: ParseRule = "h1";

    const rules: ParseRules = {
      title: titleRule,
      ctaText: "a.cta",
      ctaHref: "a.cta@href",
      mailtoText: 'a[href*="sales@shop.example"]',
      mailtoHref: 'a[href*="sales@shop.example"]@href',
      richHtml: { selector: ".rich", output: "html" },
      emptyText: ".empty",
      boolAttr: "input.flag@disabled",
      missingText: ".does-not-exist",
      missingAttr: "h1@data-missing",
      missingNested: {
        selector: ".no-section",
        output: { child: "span" },
      },
      missingList: {
        selector: ".no-items",
        type: "list",
      },
      products: {
        selector: "article.card",
        type: "list",
        output: {
          id: ":scope@data-id",
          name: ".name",
          price: ".price",
          url: "a.link@href",
          tagNames: { selector: ".tags li", type: "list" },
          tagCodes: attrRule,
          meta: {
            selector: ".meta",
            output: {
              sku: ".sku",
            },
          },
        },
      },
    };

    const result = parseHtmlWithRules(catalogHtml, rules);

    expect(result).toEqual({
      title: "Featured Products & Deals",
      ctaText: "Shop Now",
      ctaHref: "https://shop.example/deals",
      mailtoText: "Email Sales",
      mailtoHref: "mailto:sales@shop.example",
      richHtml: "<p>Hello <strong>World</strong></p>",
      emptyText: "",
      boolAttr: "disabled",
      missingText: null,
      missingAttr: null,
      missingNested: null,
      missingList: [],
      products: [
        {
          id: "p-1",
          name: "Widget Alpha",
          price: "$19.99",
          url: "https://shop.example/p-1",
          tagNames: ["New", "Sale", "Featured"],
          tagCodes: ["new", "sale"],
          meta: { sku: "SKU-001" },
        },
        {
          id: "p-2",
          name: "Widget Beta",
          price: "$29.99",
          url: null,
          tagNames: [],
          tagCodes: [],
          meta: null,
        },
      ],
    });
  });

  it("supports 5-level nested extraction deterministically", () => {
    const html = `
      <div class="l1">
        <div class="l2">
          <div class="l3">
            <div class="l4">
              <span class="l5" data-v="ok">Deep Value</span>
            </div>
          </div>
        </div>
      </div>
    `;

    const rules: ParseRules = {
      l1: {
        selector: ".l1",
        output: {
          l2: {
            selector: ".l2",
            output: {
              l3: {
                selector: ".l3",
                output: {
                  l4: {
                    selector: ".l4",
                    output: {
                      text: ".l5",
                      val: ".l5@data-v",
                    },
                  },
                },
              },
            },
          },
        },
      },
    };

    expect(parseHtmlWithRules(html, rules)).toEqual({
      l1: {
        l2: {
          l3: {
            l4: {
              text: "Deep Value",
              val: "ok",
            },
          },
        },
      },
    });
  });

  it("handles nested field named 'attr' without colliding with attribute output", () => {
    const html = `<div class="box"><span class="label">Color</span></div>`;
    const result = parseHtmlWithRules(html, {
      box: {
        selector: ".box",
        output: {
          attr: ".label",
        },
      },
    });

    expect(result).toEqual({
      box: { attr: "Color" },
    });
  });

  it("handles CSS escaped '@' in shorthand selectors and case-insensitive HTML attribute names", () => {
    const html = `
      <div class="foo@bar" data-sku="SKU-9">Escaped Class</div>
      <a HREF="https://example.com/go" data-SKU="UPPER">Go</a>
      <svg viewBox="0 0 24 24" class="icon"><path d="M0 0" class="stroke"/></svg>
    `;

    const rules: ParseRules = {
      escapedText: String.raw`div.foo\@bar`,
      escapedAttr: String.raw`div.foo\@bar@data-sku`,
      upperHref: "a@HREF",
      mixedAttr: "a@data-SKU",
      svgViewBox: "svg@viewBox",
      svgWrongCaseClass: "svg@CLASS",
      pathWrongCaseClass: "path@CLASS",
    };

    expect(parseRulesSchema.safeParse(rules).success).toBe(true);
    expect(parseHtmlWithRules(html, rules)).toEqual({
      escapedText: "Escaped Class",
      escapedAttr: "SKU-9",
      upperHref: "https://example.com/go",
      mixedAttr: "UPPER",
      svgViewBox: "0 0 24 24",
      svgWrongCaseClass: null,
      pathWrongCaseClass: null,
    });
  });

  it("matches :nth-* selectors by element position and type", () => {
    const html = `
      <div class="list">
        text <h3>A</h3> <!-- comment --> <p>1</p>
        <p>2</p> <h3>B</h3>
        <p>3 <b>x</b></p>
      </div>
      <div class="list"><p>4</p></div>
    `;
    expect(
      parseHtmlWithRules(html, {
        child: list(".list > :nth-child(2)"),
        range: list(".list > :nth-child(n+2):nth-child(-n+4)"),
        odd: list(".list > :nth-child(odd)"),
        lastChild: list(".list > :nth-last-child(1)"),
        ofType: list(".list > p:nth-of-type(2)"),
        lastOfType: list(".list > :nth-last-of-type(1)"),
        negated: list(".list > p:not(:nth-of-type(1))"),
        every: list("b:nth-child(n)"),
        rootEvery: list("html:nth-child(n)"),
        none: list("p:nth-child(0)"),
        scoped: {
          selector: ".list",
          type: "list",
          output: { second: "p:nth-of-type(2)" },
        },
      }),
    ).toEqual({
      child: ["1"],
      range: ["1", "2", "B"],
      odd: ["A", "2", "3 x", "4"],
      lastChild: ["3 x", "4"],
      ofType: ["2"],
      lastOfType: ["B", "3 x", "4"],
      negated: ["2", "3 x"],
      every: ["x"],
      rootEvery: [],
      none: [],
      scoped: [{ second: "2" }, { second: null }],
    });
  });

  it("evaluates :nth-* selectors on very long lists in linear time", () => {
    const count = 100_000;
    const html = `<ul>${"<li>x</li>".repeat(count)}</ul>`;
    const positions = [
      `li:nth-child(n+${count})`,
      "li:nth-last-child(1)",
      `li:nth-of-type(${count})`,
      "li:nth-last-of-type(-n+1)",
    ];

    const start = performance.now();
    const parsed = parseHtmlWithRules(
      html,
      Object.fromEntries(
        positions.map((selector, i) => [
          `rule${i}`,
          { selector, type: "list" },
        ]),
      ),
    );
    const elapsed = performance.now() - start;

    expect(Object.values(parsed)).toEqual([["x"], ["x"], ["x"], ["x"]]);
    expect(elapsed).toBeLessThan(5000);
  });

  it("bounds evaluation work on combinatorial nested list rules without stalling", () => {
    const nestedDivs = `${"<div>".repeat(50)}leaf${"</div>".repeat(50)}`;
    const rules: ParseRules = {
      a: {
        selector: "div",
        type: "list",
        output: {
          b: {
            selector: "div",
            type: "list",
            output: {
              c: {
                selector: "div",
                type: "list",
                output: {
                  d: {
                    selector: "div",
                    type: "list",
                    output: {
                      e: { selector: "div", type: "list" },
                    },
                  },
                },
              },
            },
          },
        },
      },
    };

    const start = performance.now();
    const result = executeParseRules(nestedDivs, rules, MAX_PARSE_EVALUATIONS);
    const elapsed = performance.now() - start;

    expect(result.truncated).toBe(true);
    expect(elapsed).toBeLessThan(1000);
  });
});
