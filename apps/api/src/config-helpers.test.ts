import { httpUrl } from "./config-helpers";

describe("httpUrl", () => {
  it.each(["http://ocr.internal:8000/ocr", "https://ocr.internal/ocr"])(
    "accepts %s",
    value => {
      expect(httpUrl().safeParse(value).success).toBe(true);
    },
  );

  it.each(["HTTPS://ocr.internal/ocr", "Http://ocr.internal/ocr"])(
    "accepts %s, because a URL scheme is case-insensitive",
    value => {
      expect(httpUrl().safeParse(value).success).toBe(true);
    },
  );

  it.each(["ftp://ocr.internal/ocr", "ocr.internal:8000/ocr", "not a url", ""])(
    "rejects %s",
    value => {
      expect(httpUrl().safeParse(value).success).toBe(false);
    },
  );
});
