import { getURLDepth, getAdjustedMaxDepth } from "../maxDepthUtils";

describe("Testing getURLDepth and getAdjustedMaxDepth", () => {
  it("should return 0 for root - mendable.ai", () => {
    const enteredURL = "https://www.mendable.ai/";
    expect(getURLDepth(enteredURL)).toBe(0);
  });

  it("should return 0 for root - scrapethissite.com", () => {
    const enteredURL = "https://scrapethissite.com/";
    expect(getURLDepth(enteredURL)).toBe(0);
  });

  it("should return 1 for scrapethissite.com/pages", () => {
    const enteredURL = "https://scrapethissite.com/pages";
    expect(getURLDepth(enteredURL)).toBe(1);
  });

  it("should return 2 for scrapethissite.com/pages/articles", () => {
    const enteredURL = "https://scrapethissite.com/pages/articles";
    expect(getURLDepth(enteredURL)).toBe(2);
  });

  it("Adjusted maxDepth should return 1 for scrapethissite.com and max depth param of 1", () => {
    const enteredURL = "https://scrapethissite.com";
    expect(getAdjustedMaxDepth(enteredURL, 1)).toBe(1);
  });
  it("Adjusted maxDepth should return 0 for scrapethissite.com and max depth param of 0", () => {
    const enteredURL = "https://scrapethissite.com";
    expect(getAdjustedMaxDepth(enteredURL, 0)).toBe(0);
  });

  it("Adjusted maxDepth should return 0 for mendable.ai and max depth param of 0", () => {
    const enteredURL = "https://mendable.ai";
    expect(getAdjustedMaxDepth(enteredURL, 0)).toBe(0);
  });

  it("Adjusted maxDepth should return 4 for scrapethissite.com/pages/articles and max depth param of 2", () => {
    const enteredURL = "https://scrapethissite.com/pages/articles";
    expect(getAdjustedMaxDepth(enteredURL, 2)).toBe(4);
  });

  it("should return 0 for example.com/Index.HTML", () => {
    const enteredURL = "https://example.com/Index.HTML";
    expect(getURLDepth(enteredURL)).toBe(0);
    expect(getURLDepth(enteredURL)).toBe(
      getURLDepth("https://example.com/index.html"),
    );
  });

  it("should return 0 for example.com/INDEX.PHP", () => {
    const enteredURL = "https://example.com/INDEX.PHP";
    expect(getURLDepth(enteredURL)).toBe(0);
    expect(getURLDepth(enteredURL)).toBe(
      getURLDepth("https://example.com/index.php"),
    );
  });

  it("should return 1 for example.com/foo/index.HTML", () => {
    const enteredURL = "https://example.com/foo/index.HTML";
    expect(getURLDepth(enteredURL)).toBe(1);
    expect(getURLDepth(enteredURL)).toBe(
      getURLDepth("https://example.com/foo/index.html"),
    );
  });

  it("Adjusted maxDepth should match lowercase index documents", () => {
    expect(getAdjustedMaxDepth("https://example.com/Index.HTML", 2)).toBe(
      getAdjustedMaxDepth("https://example.com/index.html", 2),
    );
    expect(getAdjustedMaxDepth("https://example.com/INDEX.PHP", 2)).toBe(
      getAdjustedMaxDepth("https://example.com/index.php", 2),
    );
    expect(getAdjustedMaxDepth("https://example.com/foo/index.HTML", 2)).toBe(
      getAdjustedMaxDepth("https://example.com/foo/index.html", 2),
    );
  });
});
