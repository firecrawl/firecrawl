import { transformIframeSelector } from "./iframe-selector";

const DIV = 'div[data-original-tag="iframe"]';

describe("transformIframeSelector", () => {
  it.each([
    ["iframe", DIV],
    ["iframe.video", `${DIV}.video`],
    ["iframe#player", `${DIV}#player`],
    ['iframe[src*="youtube.com"]', `${DIV}[src*="youtube.com"]`],
    ["iframe:first-child", `${DIV}:first-child`],
    ["div iframe", `div ${DIV}`],
    ["iframe, iframe.video", `${DIV}, ${DIV}.video`],
    ["div > iframe", `div > ${DIV}`],
    ["div + iframe", `div + ${DIV}`],
    ["div ~ iframe", `div ~ ${DIV}`],
    ["iframe > div", `${DIV} > div`],
    ["iframe ~ p", `${DIV} ~ p`],
  ])("rewrites %s", (selector, expected) => {
    expect(transformIframeSelector(selector)).toBe(expected);
  });

  it.each([
    ["div>iframe", `div>${DIV}`],
    ["div+iframe", `div+${DIV}`],
    ["div~iframe", `div~${DIV}`],
    ["ul>li>iframe.embed", `ul>li>${DIV}.embed`],
    ["iframe>p", `${DIV}>p`],
    ["iframe+p", `${DIV}+p`],
    ["iframe~p", `${DIV}~p`],
    ["div,iframe", `div,${DIV}`],
    ["IFRAME", DIV],
  ])(
    "rewrites %s without whitespace around the combinator",
    (selector, expected) => {
      expect(transformIframeSelector(selector)).toBe(expected);
    },
  );

  it.each([
    ["div:not(iframe)", `div:not(${DIV})`],
    ["div:has(iframe)", `div:has(${DIV})`],
    ["div:has(> iframe)", `div:has(> ${DIV})`],
    ["div:is(p, iframe)", `div:is(p, ${DIV})`],
    ["div:where(iframe.a,iframe.b)", `div:where(${DIV}.a,${DIV}.b)`],
    ["div:matches(iframe)", `div:matches(${DIV})`],
  ])(
    "rewrites iframe inside the functional pseudo-class in %s",
    (selector, expected) => {
      expect(transformIframeSelector(selector)).toBe(expected);
    },
  );

  it.each([
    "div.iframe-container",
    "iframe-wrapper",
    "my-iframe",
    ".iframe",
    "#iframe",
    "div#iframe-1",
    "a[href='/iframe']",
    'a[title="open iframe"]',
    'div[data-name="the iframe, again"]',
    "p:contains(iframe)",
    "p:contains(an iframe)",
    'p:contains("a) iframe b")',
    "p:contains('a) iframe b')",
    'p:contains( "a) iframe b" )',
  ])("leaves %s alone", selector => {
    expect(transformIframeSelector(selector)).toBe(selector);
  });
});
