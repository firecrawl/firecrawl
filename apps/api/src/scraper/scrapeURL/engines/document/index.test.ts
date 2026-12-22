import path from "node:path";
import { readFileSync } from "node:fs";
import { convertDocument } from ".";
import { UnsupportedFileError } from "../../error";

const sample = (file: string) =>
  readFileSync(path.join(process.cwd(), "samples", file));

describe("convertDocument", () => {
  it("converts a supported document", async () => {
    const markdown = await convertDocument(
      sample("sample.docx"),
      null,
      null,
      true,
    );
    expect(markdown).toContain("DOCX file to test the Firecrawl");
  });

  it("rejects an unrecognized document format with UnsupportedFileError", async () => {
    const conversion = convertDocument(
      sample("sample.hwpx"),
      null,
      "application/x-download",
      true,
    );
    await expect(conversion).rejects.toBeInstanceOf(UnsupportedFileError);
    await expect(conversion).rejects.toThrow(
      "cannot process: unrecognized document format (content type: application/x-download)",
    );
  });

  it("keeps the converter error when the file was not known to be a document", async () => {
    const conversion = convertDocument(
      sample("sample.hwpx"),
      null,
      null,
      false,
    );
    await expect(conversion).rejects.not.toBeInstanceOf(UnsupportedFileError);
    await expect(conversion).rejects.toThrow(/^unsupported input:/);
  });
});
