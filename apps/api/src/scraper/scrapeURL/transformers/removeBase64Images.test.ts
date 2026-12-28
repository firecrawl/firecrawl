import { removeBase64Images } from "./removeBase64Images";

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

  it("leaves embedded images alone when disabled", () => {
    const image = `![Icon](${png})`;
    expect(transform(image, false)).toBe(image);
  });
});
