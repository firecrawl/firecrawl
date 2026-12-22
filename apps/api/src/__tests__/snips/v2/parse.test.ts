import {
  ALLOW_TEST_SUITE_WEBSITE,
  describeIf,
  HAS_AI,
  itIf,
  TEST_PRODUCTION,
  TEST_SELF_HOST,
  TEST_SUITE_WEBSITE,
} from "../lib";
import crypto from "node:crypto";
import { marked } from "marked";
import type { Identity } from "./lib";
import request, {
  idmux,
  parse,
  parseWithFailure,
  scrapeTimeout,
  TEST_API_URL,
} from "./lib";
import { HAS_JOB_LOG, jobLogRows, waitForJobLogRow } from "../job-log";
import { z } from "zod";
import { config } from "../../../config";
import { jsonRecordSchema } from "../../../lib/json-types";
import type { JsonObject } from "../../../lib/json-types";
import { getRedisConnection } from "../../../services/queue-service";

const DOCX_FIXTURE_BASE64 =
  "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";

const htmlFixture = `
<!DOCTYPE html>
<html>
  <body>
    <h1>Parse HTML Upload Test</h1>
    <p>This is a multipart parse upload test.</p>
  </body>
</html>
`;

let identity: Identity;
let pdfFixture: Buffer | null = null;
const originalParseUploadStorageDriver = config.PARSE_UPLOAD_STORAGE_DRIVER;
const originalEnv = config.ENV;
const parseUploadRefTestRequired =
  process.env.PARSE_UPLOAD_REF_TEST_REQUIRED === "true";
const parseUploadUnparsedWindowMs = 24 * 60 * 60 * 1000;
const keylessRequestsPerDay = Number(process.env.KEYLESS_REQUESTS_PER_DAY);
const keylessCreditsPerDay = Number(process.env.KEYLESS_CREDITS_PER_DAY);
const keylessEnabled =
  Number.isFinite(keylessRequestsPerDay) &&
  keylessRequestsPerDay > 0 &&
  Number.isFinite(keylessCreditsPerDay) &&
  keylessCreditsPerDay > 0;

function getUnparsedUploadRefsKey(teamId: string) {
  return `parse-upload-refs:${teamId}`;
}

const mintedUploadRefSchema = z.object({
  uploadRef: z.string(),
  uploadUrl: z.string(),
  method: z.string(),
  headers: z.record(z.string(), z.string()).optional(),
  fields: z.record(z.string(), z.string()).optional(),
  maxSizeBytes: z.number(),
});

type MintedUploadRef = z.infer<typeof mintedUploadRefSchema>;

const mintedUploadRefEnvelopeSchema = z.object({
  data: mintedUploadRefSchema,
});

const errorCodeBodySchema = z.object({
  code: z.string(),
});

function enableLocalUploadRefAdapter() {
  config.ENV = "test";
  config.PARSE_UPLOAD_STORAGE_DRIVER = "local";
}

async function mintUploadRef(
  owner: Identity,
  filename = "upload-ref.html",
  contentType = "text/html",
): Promise<MintedUploadRef | null> {
  const init = await request(TEST_API_URL)
    .post("/v2/parse/upload-url")
    .set("Authorization", `Bearer ${owner.apiKey}`)
    .set("Content-Type", "application/json")
    .send({
      filename,
      contentType,
    });

  if (init.statusCode === 503) {
    const parsedError = errorCodeBodySchema.safeParse(init.body);
    if (
      parsedError.success &&
      parsedError.data.code.startsWith("PARSE_UPLOAD_")
    ) {
      if (parseUploadRefTestRequired) {
        expect(init.statusCode).toBe(200);
      }
      console.warn(
        `Skipping uploadRef storage-dependent test because ${TEST_API_URL} is not configured for parse upload refs: ${parsedError.data.code}`,
      );
      return null;
    }
  }

  expect(init.statusCode).toBe(200);
  expect(init.body.success).toBe(true);
  expect(init.body.data.uploadRef).toEqual(expect.any(String));
  const parsed = mintedUploadRefEnvelopeSchema.safeParse(init.body);
  if (!parsed.success) {
    throw new Error("Unexpected /v2/parse/upload-url response shape");
  }
  return parsed.data.data;
}

async function mintRequiredUploadRef(
  owner: Identity,
  filename = "upload-ref.html",
  contentType = "text/html",
): Promise<MintedUploadRef> {
  const init = await request(TEST_API_URL)
    .post("/v2/parse/upload-url")
    .set("Authorization", `Bearer ${owner.apiKey}`)
    .set("Content-Type", "application/json")
    .send({
      filename,
      contentType,
    });

  expect(init.statusCode, JSON.stringify(init.body)).toBe(200);
  expect(init.body.success).toBe(true);
  expect(init.body.data.uploadRef).toEqual(expect.any(String));
  const parsed = mintedUploadRefEnvelopeSchema.safeParse(init.body);
  if (!parsed.success) {
    throw new Error("Unexpected /v2/parse/upload-url response shape");
  }
  return parsed.data.data;
}

async function uploadToMintedTarget(
  init: NonNullable<Awaited<ReturnType<typeof mintUploadRef>>>,
  content: string,
  filename = "upload-ref.html",
  contentType = "text/html",
) {
  if (init.method === "POST" && init.fields) {
    const form = new FormData();
    for (const key of Object.keys(init.fields).sort()) {
      form.append(key, init.fields[key]);
    }
    form.append("file", new Blob([content], { type: contentType }), filename);
    return await fetch(init.uploadUrl, {
      method: "POST",
      body: form,
    });
  }

  return await fetch(init.uploadUrl, {
    method: init.method || "PUT",
    headers: init.headers,
    body: content,
  });
}

function getLocalUploadRefSecret() {
  if (!config.PARSE_UPLOAD_REF_SECRET) {
    throw new Error(
      "PARSE_UPLOAD_REF_SECRET is required for uploadRef test signing",
    );
  }
  return config.PARSE_UPLOAD_REF_SECRET;
}

function resignUploadRefPayload(payload: JsonObject) {
  const encodedPayload = Buffer.from(JSON.stringify(payload)).toString(
    "base64url",
  );
  const signature = crypto
    .createHmac("sha256", getLocalUploadRefSecret())
    .update(encodedPayload)
    .digest("base64url");

  return `${encodedPayload}.${signature}`;
}

function decodeUploadRefPayload(uploadRef: string): JsonObject {
  const [encodedPayload] = uploadRef.split(".");
  const parsed = jsonRecordSchema.safeParse(
    JSON.parse(Buffer.from(encodedPayload, "base64url").toString("utf8")),
  );
  if (!parsed.success) {
    throw new Error("Expected JSON object in uploadRef payload");
  }
  return parsed.data;
}

function withUploadRefPayload(
  uploadRef: string,
  mutate: (payload: JsonObject) => void,
) {
  const payload = decodeUploadRefPayload(uploadRef);
  mutate(payload);
  return resignUploadRefPayload(payload);
}

function tamperUploadRefSignature(uploadRef: string) {
  const [encodedPayload, signature] = uploadRef.split(".");
  const replacement = signature.endsWith("A") ? "B" : "A";
  return `${encodedPayload}.${signature.slice(0, -1)}${replacement}`;
}

async function waitForSingleRow<T>(
  fetcher: () => Promise<T | null>,
  timeoutMs: number = 10_000,
  intervalMs: number = 250,
): Promise<T | null> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const row = await fetcher();
    if (row) {
      return row;
    }
    await new Promise<void>(resolve => {
      setTimeout(resolve, intervalMs);
    });
  }
  return null;
}

afterEach(() => {
  config.PARSE_UPLOAD_STORAGE_DRIVER = originalParseUploadStorageDriver;
  config.ENV = originalEnv;
});

beforeAll(async () => {
  identity = await idmux({
    name: "parse",
    concurrency: 100,
    credits: 1_000_000,
  });

  if (ALLOW_TEST_SUITE_WEBSITE) {
    const response = await fetch(`${TEST_SUITE_WEBSITE}/example.pdf`);
    pdfFixture = Buffer.from(await response.arrayBuffer());
  }
}, 10_000 + scrapeTimeout);

describe("/v2/parse", () => {
  it(
    "parses an uploaded HTML file into markdown",
    async () => {
      const result = await parse(
        {
          options: {
            formats: ["markdown"],
          },
          file: {
            content: htmlFixture,
            filename: "upload.html",
            contentType: "text/html",
          },
        },
        identity,
      );

      expect(result.markdown).toContain("Parse HTML Upload Test");
      if (TEST_PRODUCTION) {
        expect(result.metadata.creditsUsed).toBe(1);
      } else {
        expect(result.metadata.creditsUsed).toBeUndefined();
      }
      expect(result.metadata.sourceURL).toBe("upload.html");
    },
    scrapeTimeout,
  );

  itIf(config.USE_GO_MARKDOWN_PARSER === true)(
    "preserves merged HTML cells in one Markdown table",
    async () => {
      const result = await parse(
        {
          options: { formats: ["markdown"] },
          file: {
            content: `<table>
              <thead><tr><th rowspan="2">Room</th><th colspan="2">Weekend</th></tr>
                <tr><th>Sat</th><th>Sun</th></tr></thead>
              <tbody><tr><th rowspan="2">Hall</th><td>4</td><td>6</td></tr>
                <tr><td colspan="2">Closed</td></tr></tbody>
            </table>`,
            filename: "schedule.html",
            contentType: "text/html",
          },
        },
        identity,
      );

      const tables = marked
        .lexer(result.markdown ?? "")
        .filter(token => token.type === "table");
      expect(tables).toMatchObject([
        {
          header: [
            { text: "Room" },
            { text: "Weekend / Sat" },
            { text: "Weekend / Sun" },
          ],
          rows: [
            [{ text: "Hall" }, { text: "4" }, { text: "6" }],
            [{ text: "Hall" }, { text: "Closed" }, { text: "Closed" }],
          ],
        },
      ]);
    },
    scrapeTimeout,
  );

  it(
    "parses an upload-ref HTML file into markdown",
    async () => {
      const init = await mintUploadRef(identity);
      if (!init) {
        return;
      }

      expect(init.maxSizeBytes).toBe(50 * 1024 * 1024);

      const upload = await uploadToMintedTarget(init, htmlFixture);
      expect([200, 201, 204]).toContain(upload.status);

      const result = await request(TEST_API_URL)
        .post("/v2/parse")
        .set("Authorization", `Bearer ${identity.apiKey}`)
        .set("Content-Type", "application/json")
        .send({
          uploadRef: init.uploadRef,
          formats: ["markdown"],
        });

      expect(result.statusCode, JSON.stringify(result.body)).toBe(200);
      expect(result.body.success).toBe(true);
      expect(result.body.data.markdown).toContain("Parse HTML Upload Test");
      expect(result.body.data.metadata.sourceURL).toBe("upload-ref.html");
    },
    scrapeTimeout,
  );

  it(
    "rejects oversized declared upload-ref sizes before signing",
    async () => {
      enableLocalUploadRefAdapter();

      const failure = await request(TEST_API_URL)
        .post("/v2/parse/upload-url")
        .set("Authorization", `Bearer ${identity.apiKey}`)
        .set("Content-Type", "application/json")
        .send({
          filename: "too-large.pdf",
          contentType: "application/pdf",
          declaredSizeBytes: 50 * 1024 * 1024 + 1,
        });

      expect(failure.statusCode).toBe(400);
      expect(failure.body.success).toBe(false);
    },
    scrapeTimeout,
  );

  it(
    "limits each team to 10 unparsed upload refs from the last 24 hours",
    async () => {
      enableLocalUploadRefAdapter();

      const capIdentity = await idmux({
        name: `parse-upload-ref-cap-${Date.now()}`,
        concurrency: 100,
        credits: 1_000_000,
      });
      const key = getUnparsedUploadRefsKey(capIdentity.teamId);
      await getRedisConnection().del(key);

      try {
        const oldScore = Date.now() - parseUploadUnparsedWindowMs - 1000;
        await getRedisConnection().zadd(
          key,
          ...Array.from({ length: 10 }).flatMap((_, i) => [
            oldScore,
            `old-${i}`,
          ]),
        );

        const first = await mintRequiredUploadRef(capIdentity, "cap-0.html");

        const refs = [first];
        for (let i = 1; i < 10; i++) {
          const init = await mintRequiredUploadRef(
            capIdentity,
            `cap-${i}.html`,
          );
          refs.push(init);
        }

        const rejected = await request(TEST_API_URL)
          .post("/v2/parse/upload-url")
          .set("Authorization", `Bearer ${capIdentity.apiKey}`)
          .set("Content-Type", "application/json")
          .send({
            filename: "cap-rejected.html",
            contentType: "text/html",
          });

        expect(rejected.statusCode).toBe(429);
        expect(rejected.body.success).toBe(false);
        expect(rejected.body.code).toBe("PARSE_UPLOAD_UNPARSED_LIMIT_REACHED");

        const upload = await uploadToMintedTarget(
          refs[0],
          htmlFixture,
          "cap-0.html",
        );
        expect([200, 201, 204]).toContain(upload.status);

        const parsed = await request(TEST_API_URL)
          .post("/v2/parse")
          .set("Authorization", `Bearer ${capIdentity.apiKey}`)
          .set("Content-Type", "application/json")
          .send({
            uploadRef: refs[0].uploadRef,
            formats: ["markdown"],
          });

        expect(parsed.statusCode, JSON.stringify(parsed.body)).toBe(200);
        expect(parsed.body.success).toBe(true);

        const acceptedAfterParse = await waitForSingleRow(async () => {
          const init = await request(TEST_API_URL)
            .post("/v2/parse/upload-url")
            .set("Authorization", `Bearer ${capIdentity.apiKey}`)
            .set("Content-Type", "application/json")
            .send({
              filename: "cap-accepted-after-parse.html",
              contentType: "text/html",
            });

          return init.statusCode === 200 ? init : null;
        });

        expect(acceptedAfterParse?.body.success).toBe(true);
      } finally {
        await getRedisConnection().del(key);
      }
    },
    scrapeTimeout,
  );

  it(
    "handles upload-ref signing without authentication according to keyless config",
    async () => {
      if (TEST_SELF_HOST) {
        console.warn(
          "Skipping unauthenticated uploadRef signing test in self-hosted mode",
        );
        return;
      }

      enableLocalUploadRefAdapter();

      const response = await request(TEST_API_URL)
        .post("/v2/parse/upload-url")
        .set("Content-Type", "application/json")
        .send({
          filename: "upload-ref-keyless.html",
          contentType: "text/html",
        });

      if (!keylessEnabled) {
        expect(response.statusCode).not.toBe(200);
        expect(response.body.success).toBe(false);
        return;
      }

      expect(response.statusCode, JSON.stringify(response.body)).toBe(200);
      expect(response.body.success).toBe(true);
      expect(response.body.data.uploadRef).toEqual(expect.any(String));
      expect(response.body.data.uploadUrl).toEqual(expect.any(String));

      const upload = await uploadToMintedTarget(
        response.body.data,
        htmlFixture,
        "upload-ref-keyless.html",
      );
      expect([200, 201, 204]).toContain(upload.status);

      const parsed = await request(TEST_API_URL)
        .post("/v2/parse")
        .set("Content-Type", "application/json")
        .send({
          uploadRef: response.body.data.uploadRef,
          formats: ["markdown"],
        });

      expect(parsed.statusCode, JSON.stringify(parsed.body)).toBe(200);
      expect(parsed.body.success).toBe(true);
      expect(parsed.body.data.markdown).toContain("Parse HTML Upload Test");
    },
    scrapeTimeout,
  );

  it(
    "rejects upload refs owned by another team",
    async () => {
      const init = await mintUploadRef(identity);
      if (!init) {
        return;
      }

      const canUseRealSecondTeam = !!process.env.IDMUX_URL && !TEST_SELF_HOST;
      const otherIdentity = canUseRealSecondTeam
        ? await idmux({
            name: "parse-upload-ref-other-team",
            concurrency: 100,
            credits: 1_000_000,
          })
        : identity;

      if (canUseRealSecondTeam) {
        expect(otherIdentity.teamId).not.toBe(identity.teamId);
      }

      const uploadRef = canUseRealSecondTeam
        ? init.uploadRef
        : withUploadRefPayload(init.uploadRef, payload => {
            payload.teamId = "parse-upload-ref-other-team";
          });

      const failure = await request(TEST_API_URL)
        .post("/v2/parse")
        .set("Authorization", `Bearer ${otherIdentity.apiKey}`)
        .set("Content-Type", "application/json")
        .send({
          uploadRef,
          formats: ["markdown"],
        });

      expect(failure.statusCode).toBe(403);
      expect(failure.body.success).toBe(false);
      expect(failure.body.error).toMatch(/authenticated team/i);
    },
    scrapeTimeout,
  );

  it(
    "rejects tampered upload refs",
    async () => {
      const init = await mintUploadRef(identity);
      if (!init) {
        return;
      }

      const failure = await request(TEST_API_URL)
        .post("/v2/parse")
        .set("Authorization", `Bearer ${identity.apiKey}`)
        .set("Content-Type", "application/json")
        .send({
          uploadRef: tamperUploadRefSignature(init.uploadRef),
          formats: ["markdown"],
        });

      expect(failure.statusCode).toBe(400);
      expect(failure.body.success).toBe(false);
      expect(failure.body.error).toMatch(/signature/i);
    },
    scrapeTimeout,
  );

  it(
    "rejects expired upload refs",
    async () => {
      const init = await mintUploadRef(identity);
      if (!init) {
        return;
      }

      const payload = decodeUploadRefPayload(init.uploadRef);
      if (payload.driver !== "local" && !config.PARSE_UPLOAD_REF_SECRET) {
        console.warn(
          "Skipping uploadRef expiry test because the configured server signing secret is not available to this test process",
        );
        return;
      }

      const expiredUploadRef = withUploadRefPayload(init.uploadRef, payload => {
        payload.expiresAt = Date.now() - 1000;
      });

      const failure = await request(TEST_API_URL)
        .post("/v2/parse")
        .set("Authorization", `Bearer ${identity.apiKey}`)
        .set("Content-Type", "application/json")
        .send({
          uploadRef: expiredUploadRef,
          formats: ["markdown"],
        });

      expect(failure.statusCode).toBe(400);
      expect(failure.body.success).toBe(false);
      expect(failure.body.error).toMatch(/expired/i);
    },
    scrapeTimeout,
  );

  it(
    "mints upload refs for xhtml files accepted by parse",
    async () => {
      const init = await mintUploadRef(
        identity,
        "upload-ref.xhtml",
        "application/xhtml+xml",
      );
      if (!init) {
        return;
      }

      expect(init.uploadRef).toEqual(expect.any(String));
    },
    scrapeTimeout,
  );

  it(
    "parses an uploaded DOCX file into markdown",
    async () => {
      const result = await parse(
        {
          options: {
            formats: ["markdown"],
          },
          file: {
            content: Buffer.from(DOCX_FIXTURE_BASE64, "base64"),
            filename: "upload.docx",
            contentType:
              "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          },
        },
        identity,
      );

      const markdown = result.markdown!;
      expect(markdown).toContain("Parse DOCX Upload Test Header");
      expect(markdown).toContain("Parse DOCX Upload Test Body");
      expect(markdown).toContain("Parse DOCX Upload Test Footer");
      expect(markdown.indexOf("Header")).toBeLessThan(markdown.indexOf("Body"));
      expect(markdown.indexOf("Body")).toBeLessThan(markdown.indexOf("Footer"));
      if (TEST_PRODUCTION) {
        expect(result.metadata.creditsUsed).toBe(1);
      } else {
        expect(result.metadata.creditsUsed).toBeUndefined();
      }
    },
    scrapeTimeout,
  );

  describeIf(ALLOW_TEST_SUITE_WEBSITE)("PDF upload parser", () => {
    it(
      "parses an uploaded PDF file",
      async () => {
        expect(pdfFixture).not.toBeNull();

        const result = await parse(
          {
            options: {
              formats: ["markdown"],
              parsers: ["pdf"],
            },
            file: {
              content: pdfFixture!,
              filename: "upload.pdf",
              contentType: "application/pdf",
            },
          },
          identity,
        );

        expect(result.markdown).toContain("PDF Test File");
        expect(result.metadata.numPages).toBeGreaterThan(0);
      },
      scrapeTimeout * 2,
    );
  });

  it(
    "returns a validation error when file is missing",
    async () => {
      const failure = await parseWithFailure(
        {
          options: {
            formats: ["markdown"],
          },
        },
        identity,
      );

      expect(failure.code).toBe("BAD_REQUEST");
      expect(failure.error).toContain("Missing file upload");
    },
    scrapeTimeout,
  );

  it(
    "returns a validation error for invalid options JSON",
    async () => {
      const failure = await parseWithFailure(
        {
          rawOptions: "{invalid_json",
          file: {
            content: htmlFixture,
            filename: "upload.html",
            contentType: "text/html",
          },
        },
        identity,
      );

      expect(failure.code).toBe("BAD_REQUEST");
      expect(failure.error).toContain("Invalid JSON");
    },
    scrapeTimeout,
  );

  it(
    "returns unsupported file type errors",
    async () => {
      const failure = await parseWithFailure(
        {
          options: {
            formats: ["markdown"],
          },
          file: {
            content: Buffer.from("not-a-document"),
            filename: "upload.exe",
            contentType: "application/x-msdownload",
          },
        },
        identity,
      );

      expect(failure.code).toBe("UNSUPPORTED_FILE_TYPE");
      expect(failure.error).toContain("Unsupported upload type");
    },
    scrapeTimeout,
  );

  it(
    "logs parse metadata into the parses table",
    async () => {
      if (TEST_SELF_HOST || !HAS_JOB_LOG) {
        return;
      }

      const filename = `parse-log-${Date.now()}.html`;
      await parse(
        {
          options: {
            formats: ["markdown"],
          },
          file: {
            content: htmlFixture,
            filename,
            contentType: "text/html",
          },
        },
        identity,
      );

      const requestLog = await waitForJobLogRow<{ id: string }>(
        "requests",
        "team_id = {teamId: UUID} AND kind = 'parse' AND target_hint = {filename: String}",
        { teamId: identity.teamId, filename },
      );

      expect(requestLog).not.toBeNull();

      const parseLog = await waitForJobLogRow<{
        request_id: string;
        url: string;
      }>("parses", "request_id = {requestId: UUID}", {
        requestId: requestLog!.id,
      });

      expect(parseLog).not.toBeNull();
      expect(parseLog!.request_id).toBe(requestLog!.id);
      expect(parseLog!.url).toContain(
        `https://parse.firecrawl.dev/uploads/${encodeURIComponent(filename)}`,
      );

      const scrapeRows = await jobLogRows<{ id: string }>(
        "scrapes",
        "request_id = {requestId: UUID}",
        { requestId: requestLog!.id },
        { limit: 1 },
      );
      expect(scrapeRows).toHaveLength(0);
    },
    scrapeTimeout,
  );

  it(
    "rejects parse-only unsupported options",
    async () => {
      const failure = await parseWithFailure(
        {
          options: {
            formats: ["markdown"],
            actions: [{ type: "wait", milliseconds: 250 }],
          },
          file: {
            content: htmlFixture,
            filename: "upload.html",
            contentType: "text/html",
          },
        },
        identity,
      );

      expect(failure.code).toBe("PARSE_UNSUPPORTED_OPTIONS");
      expect(failure.error).toContain("do not support actions");
    },
    scrapeTimeout,
  );

  itIf(TEST_PRODUCTION)(
    "rejects changeTracking format for parse uploads",
    async () => {
      const failure = await parseWithFailure(
        {
          options: {
            formats: ["markdown", { type: "changeTracking" }],
          },
          file: {
            content: htmlFixture,
            filename: "upload.html",
            contentType: "text/html",
          },
        },
        identity,
      );

      expect(failure.code).toBe("PARSE_UNSUPPORTED_OPTIONS");
      expect(failure.error).toContain("do not support change tracking");
    },
    scrapeTimeout,
  );

  it(
    "rejects waitFor option for parse uploads",
    async () => {
      const failure = await parseWithFailure(
        {
          options: {
            formats: ["markdown"],
            waitFor: 1000,
          },
          file: {
            content: htmlFixture,
            filename: "upload.html",
            contentType: "text/html",
          },
        },
        identity,
      );

      expect(failure.code).toBe("PARSE_UNSUPPORTED_OPTIONS");
      expect(failure.error).toContain("do not support waitFor");
    },
    scrapeTimeout,
  );

  it(
    "rejects location option for parse uploads",
    async () => {
      const failure = await parseWithFailure(
        {
          options: {
            formats: ["markdown"],
            location: { country: "US" },
          },
          file: {
            content: htmlFixture,
            filename: "upload.html",
            contentType: "text/html",
          },
        },
        identity,
      );

      expect(failure.code).toBe("PARSE_UNSUPPORTED_OPTIONS");
      expect(failure.error).toContain("do not support location");
    },
    scrapeTimeout,
  );

  it(
    "rejects mobile option for parse uploads",
    async () => {
      const failure = await parseWithFailure(
        {
          options: {
            formats: ["markdown"],
            mobile: true,
          },
          file: {
            content: htmlFixture,
            filename: "upload.html",
            contentType: "text/html",
          },
        },
        identity,
      );

      expect(failure.code).toBe("PARSE_UNSUPPORTED_OPTIONS");
      expect(failure.error).toContain("do not support mobile");
    },
    scrapeTimeout,
  );

  itIf(TEST_PRODUCTION)(
    "rejects non-basic/auto proxy for parse uploads",
    async () => {
      const failure = await parseWithFailure(
        {
          options: {
            formats: ["markdown"],
            proxy: "stealth",
          },
          file: {
            content: htmlFixture,
            filename: "upload.html",
            contentType: "text/html",
          },
        },
        identity,
      );

      expect(failure.code).toBe("PARSE_UNSUPPORTED_OPTIONS");
      expect(failure.error).toContain("proxy");
    },
    scrapeTimeout,
  );

  it(
    "rejects screenshot format for parse uploads",
    async () => {
      const failure = await parseWithFailure(
        {
          options: {
            formats: ["markdown", { type: "screenshot" }],
          },
          file: {
            content: htmlFixture,
            filename: "upload.html",
            contentType: "text/html",
          },
        },
        identity,
      );

      expect(failure.code).toBe("PARSE_UNSUPPORTED_OPTIONS");
      expect(failure.error).toContain("do not support screenshot");
    },
    scrapeTimeout,
  );

  itIf(TEST_PRODUCTION)(
    "rejects branding format for parse uploads",
    async () => {
      const failure = await parseWithFailure(
        {
          options: {
            formats: ["markdown", { type: "branding" }],
          },
          file: {
            content: htmlFixture,
            filename: "upload.html",
            contentType: "text/html",
          },
        },
        identity,
      );

      expect(failure.code).toBe("PARSE_UNSUPPORTED_OPTIONS");
      expect(failure.error).toContain("do not support branding");
    },
    scrapeTimeout,
  );

  describeIf(TEST_PRODUCTION || HAS_AI)("AI format parse tests", () => {
    it(
      "parses with json format (LLM extraction)",
      async () => {
        const result = await parse(
          {
            options: {
              formats: [
                "markdown",
                {
                  type: "json",
                  prompt: "Extract the heading text",
                  schema: {
                    type: "object",
                    properties: {
                      heading: { type: "string" },
                    },
                    required: ["heading"],
                  },
                },
              ],
            },
            file: {
              content: htmlFixture,
              filename: "upload.html",
              contentType: "text/html",
            },
          },
          identity,
        );

        expect(result.json).toBeDefined();
        expect(result.json).not.toBeNull();
      },
      scrapeTimeout,
    );

    it(
      "parses with summary format",
      async () => {
        const result = await parse(
          {
            options: {
              formats: ["markdown", { type: "summary" }],
            },
            file: {
              content: htmlFixture,
              filename: "upload.html",
              contentType: "text/html",
            },
          },
          identity,
        );

        expect(result.summary).toBeDefined();
        expect(typeof result.summary).toBe("string");
      },
      scrapeTimeout,
    );
  });
});
