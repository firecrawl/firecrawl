import { stripBase64Images } from "./removeBase64Images";

const PNG = "data:image/png;base64,iVBORw0KGgo=";
const REMOVED = "<Base64-Image-Removed>";

describe("stripBase64Images", () => {
  it("replaces base64 images and keeps their alt text", () => {
    expect(stripBase64Images(`a ![alt](${PNG}) b ![](${PNG})`)).toBe(
      `a ![alt](${REMOVED}) b ![](${REMOVED})`,
    );
  });

  it("handles brackets in alt text, titles and images inside links", () => {
    expect(
      stripBase64Images(
        `![a [b] c](${PNG}) ![t](${PNG} "title") [![n](${PNG})](https://example.com)`,
      ),
    ).toBe(
      `![a [b] c](${REMOVED}) ![t](${REMOVED}) [![n](${REMOVED})](https://example.com)`,
    );
  });

  it("keeps text between a URL-encoded image and a base64 one", () => {
    const svg = "![no](data:image/svg+xml,%3Csvg%3E)";
    expect(stripBase64Images(`| ${svg} No | ![yes](${PNG}) Yes |`)).toBe(
      `| ${svg} No | ![yes](${REMOVED}) Yes |`,
    );
  });

  it("leaves other images, links and unclosed data URIs alone", () => {
    const markdown = [
      "![remote](https://example.com/a.png)",
      `[file](${PNG})`,
      "![svg](data:image/svg+xml,%3Csvg%3E)",
      `![cut](${PNG}`,
      "after",
    ].join("\n");
    expect(stripBase64Images(markdown)).toBe(markdown);
  });

  it("does not carry an image over a line break of any kind", () => {
    for (const eol of ["\n", "\r", "\r\n"]) {
      const markdown = `![open${eol}[file](${PNG})`;
      expect(stripBase64Images(markdown)).toBe(markdown);
    }
  });

  it("stays fast on megabytes of images on a single line", () => {
    const line =
      "[![Info](https://example.com/info.gif)](https://example.com/a) Title ";
    const markdown = line.repeat(40_000) + `![x](${PNG})`;
    const start = performance.now();
    const result = stripBase64Images(markdown);
    expect(performance.now() - start).toBeLessThan(2000);
    expect(result).toBe(line.repeat(40_000) + `![x](${REMOVED})`);
  });
});
