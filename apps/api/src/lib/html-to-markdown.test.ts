const mockConfig = vi.hoisted(() => ({
  USE_GO_MARKDOWN_PARSER: true as boolean | undefined,
  HTML_TO_MARKDOWN_SERVICE_URL: undefined as string | undefined,
  GO_MARKDOWN_TIMEOUT_MS: 40,
}));

vi.mock("../config", () => ({ config: mockConfig }));

type GoCallback = (err: Error | null, result: string) => void;
const goCall = vi.hoisted(() => ({
  async: vi.fn<(html: string, callback: GoCallback) => void>(),
}));
vi.mock("koffi", () => ({
  default: {
    load: () => ({ func: () => goCall }),
    disposable: () => ({}),
  },
}));

vi.mock("../natives", () => ({
  HTML_TO_MARKDOWN_PATH: "/tmp/libhtmltomarkdown.so",
}));

const statMock = vi.hoisted(() => ({ stat: vi.fn() }));
vi.mock("node:fs/promises", () => ({ stat: statMock.stat }));

const httpConvert = vi.hoisted(() => ({ convert: vi.fn() }));
vi.mock("./html-to-markdown-client", () => ({
  convertHTMLToMarkdownWithHttpService: httpConvert.convert,
}));

vi.mock("@mendable/firecrawl-rs", () => ({
  postProcessMarkdown: async (markdown: string) => markdown,
  getInnerJson: vi.fn(),
}));

const logStub = vi.hoisted(() => ({
  warn: vi.fn(),
  error: vi.fn(),
  debug: vi.fn(),
  info: vi.fn(),
}));
vi.mock("./logger", () => ({
  logger: { ...logStub, child: () => logStub },
}));

const HTML = "<h1>Hello</h1>";

async function loadParseMarkdown() {
  // The Go converter is a module-level singleton, so each test gets a fresh
  // module graph.
  vi.resetModules();
  const module = await import("./html-to-markdown.js");
  return module.parseMarkdown;
}

beforeEach(() => {
  goCall.async.mockReset();
  statMock.stat.mockReset();
  statMock.stat.mockResolvedValue({ size: 1 });
  httpConvert.convert.mockReset();
  logStub.warn.mockClear();
  logStub.error.mockClear();
  mockConfig.USE_GO_MARKDOWN_PARSER = true;
  mockConfig.HTML_TO_MARKDOWN_SERVICE_URL = undefined;
  mockConfig.GO_MARKDOWN_TIMEOUT_MS = 40;
});

describe("parseMarkdown with the Go parser", () => {
  it("returns the Go parser's markdown", async () => {
    goCall.async.mockImplementation((_html: string, callback: GoCallback) => {
      callback(null, "# from go");
    });

    const parseMarkdown = await loadParseMarkdown();

    await expect(parseMarkdown(HTML)).resolves.toBe("# from go");
  });

  it("falls back to Turndown when the Go parser never answers", async () => {
    goCall.async.mockImplementation(() => {
      // Never calls back: the native call is stuck.
    });

    const parseMarkdown = await loadParseMarkdown();

    const startedAt = Date.now();
    const markdown = await parseMarkdown(HTML);
    const elapsed = Date.now() - startedAt;

    expect(elapsed).toBeGreaterThanOrEqual(30);
    // Turndown renders <h1> as a setext heading.
    expect(markdown).toContain("Hello");
    expect(logStub.warn).toHaveBeenCalledWith(
      "Go markdown parser timed out, falling back to Turndown",
      expect.objectContaining({ event: "go_markdown_timeout", timeout_ms: 40 }),
    );
  });

  it("ignores a Go result that arrives after the timeout", async () => {
    goCall.async.mockImplementation((_html: string, callback: GoCallback) => {
      setTimeout(() => callback(null, "# too late"), 80);
    });

    const parseMarkdown = await loadParseMarkdown();

    const markdown = await parseMarkdown(HTML);

    expect(markdown).toContain("Hello");
    expect(markdown).not.toContain("too late");
  });

  it("falls back to Turndown when the Go parser reports an error", async () => {
    goCall.async.mockImplementation((_html: string, callback: GoCallback) => {
      callback(new Error("conversion blew up"), "");
    });

    const parseMarkdown = await loadParseMarkdown();

    const markdown = await parseMarkdown(HTML);

    expect(markdown).toContain("Hello");
    expect(logStub.error).toHaveBeenCalled();
  });

  it("clears its timer when the native call throws synchronously", async () => {
    vi.useFakeTimers();
    try {
      goCall.async.mockImplementation(() => {
        throw new Error("binding exploded");
      });

      const parseMarkdown = await loadParseMarkdown();
      const markdown = await parseMarkdown(HTML);

      expect(markdown).toContain("Hello");
      // A pending timer here means the executor rejected without clearing it.
      expect(vi.getTimerCount()).toBe(0);
      expect(logStub.error).toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("falls back to Turndown when the shared library is missing", async () => {
    statMock.stat.mockRejectedValue(new Error("ENOENT"));

    const parseMarkdown = await loadParseMarkdown();

    const markdown = await parseMarkdown(HTML);

    expect(markdown).toContain("Hello");
    expect(goCall.async).not.toHaveBeenCalled();
  });

  it("prefers the HTTP service when it is configured", async () => {
    mockConfig.HTML_TO_MARKDOWN_SERVICE_URL = "http://markdown:3000";
    httpConvert.convert.mockResolvedValue("# from http");

    const parseMarkdown = await loadParseMarkdown();

    await expect(parseMarkdown(HTML)).resolves.toBe("# from http");
    expect(goCall.async).not.toHaveBeenCalled();
  });
});
