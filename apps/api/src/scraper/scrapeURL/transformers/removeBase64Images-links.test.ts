import { removeBase64Images, stripBase64Images } from "./removeBase64Images";

const png = "data:image/png;base64,iVBORw0KGgo=";

function transform(markdown: string, enabled = true) {
  const meta = { options: { removeBase64Images: enabled } };
  return removeBase64Images(meta, {
    markdown,
    metadata: { statusCode: 200, proxyUsed: "basic" },
  }).markdown;
}

describe("removeBase64Images", () => {
  it("keeps a download link in the next table cell", () => {
    const row = `| ![Logo](logo.png) | [Download](${png}) |`;
    expect(transform(row)).toBe(row);
  });

  it("keeps the destination of a linked thumbnail", () => {
    const thumbnail = `[![Preview](thumb.png)](${png})`;
    expect(transform(thumbnail)).toBe(thumbnail);
  });

  it("removes only the embedded image in a link", () => {
    expect(transform(`[![Map [north]](${png})](${png})`)).toBe(
      `[![Map [north]](<Base64-Image-Removed>)](${png})`,
    );
  });

  it("ignores an escaped image marker and handles the next image", () => {
    expect(transform(`\\![File](${png}) ![Icon](${png})`)).toBe(
      `\\![File](${png}) ![Icon](<Base64-Image-Removed>)`,
    );
  });

  it.each(["\n", "\r\n", "\r"])(
    "strips images with a line break in the label (%j)",
    eol => {
      const alt = `World${eol}map`;
      const link = `[Download](${png})`;
      expect(transform(`![${alt}](${png}) ${link}`)).toBe(
        `![${alt}](<Base64-Image-Removed>) ${link}`,
      );
    },
  );

  it("does not join an unfinished label across paragraphs", () => {
    const text = `![World\n  \nmap](${png})`;
    expect(transform(text)).toBe(text);
  });

  it("preserves an unfinished destination and strips the next line's image", () => {
    const line = "![Draft](data:image/png;base64,abc";
    expect(stripBase64Images(`${line}\n![Icon](${png})`)).toBe(
      `${line}\n![Icon](<Base64-Image-Removed>)`,
    );
  });

  it("keeps an unfinished image separate from a link and a titled image", () => {
    const first = "![Draft](data:image/png;base64,abc";
    const link = `[Download](${png})`;
    expect(transform(`${first} ${link} ![Icon](${png} "Icon")`)).toBe(
      `${first} ${link} ![Icon](<Base64-Image-Removed>)`,
    );
  });

  it("strips the next image after an unfinished one on the same line", () => {
    const first = "![Draft](data:image/png;base64,abc";
    expect(transform(`${first} ![Map](${png})`)).toBe(
      `${first} ![Map](<Base64-Image-Removed>)`,
    );
  });

  it.each(["\n", "\r\n", "\r"])(
    "allows line breaks around an image title (%j)",
    eol => {
      const image = `![Map](${png}${eol}  "World map"${eol})`;
      const link = `[Download](${png})`;
      expect(transform(`${image} ${link}`)).toBe(
        `![Map](<Base64-Image-Removed>) ${link}`,
      );
    },
  );

  it("does not join a title to an image across a blank line", () => {
    const text = `![Map](${png}\n \n"World map")`;
    expect(transform(text)).toBe(text);
  });

  it("leaves embedded images alone when disabled", () => {
    const image = `![Icon](${png})`;
    expect(transform(image, false)).toBe(image);
  });
});
