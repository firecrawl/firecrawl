import { extractEmails, extractPhoneNumbers } from "./extractContacts";

describe("extractEmails", () => {
  it("extracts deduplicated emails from mailto links and visible text", () => {
    const html = `
      <html>
        <body>
          <a href="mailto:Sales@Example.com?subject=Hello">Email Sales</a>
          <a href="MAILTO:alice%2Bpress@sub.example.co.uk,bob@example.org">Multi</a>
          <a href="mailto:Support%20Team%20%3Csupport@example.io%3E">Support</a>
          <p>Contact us at sales@example.com or a@example.dev.</p>
          <table>
            <tr><td>billing@example.com</td><td>Department</td></tr>
          </table>
          <p>Obfuscated: <span>hello</span>@<span>acme.ai</span> and team&#64;acme.org</p>
        </body>
      </html>
    `;

    expect(extractEmails(html)).toEqual([
      "sales@example.com",
      "alice+press@sub.example.co.uk",
      "bob@example.org",
      "support@example.io",
      "a@example.dev",
      "billing@example.com",
      "hello@acme.ai",
      "team@acme.org",
    ]);
  });

  it("skips retina/asset filenames, scripts, invalid TLDs, and URL credentials", () => {
    const html = `
      <html>
        <head>
          <script>const hidden = "secret@example.com";</script>
          <style>.hero { background: url(hero@2x.png); }</style>
        </head>
        <body>
          <img src="/img/logo@2x.png" alt="logo@2x.png" />
          <p>
            Assets: foo@2x.png, hero@3x.webp, icon@1.5x.svg, photo@2x.jpg,
            clip@2x.mov, archive@2x.zip, pkg@v2.zip, bundle@1.2.3.js, style@v2.css, font@2.woff2.
          </p>
          <p>
            Not emails: https://user:pass@example.com/path,
            https://alice@example.com,
            git clone git@github.com:firecrawl/firecrawl.git,
            dev@localhost,
            test@company.notarealtld,
            bad..dots@example.com.
          </p>
          <a href="mailto:hello world@example.com">Bad space</a>
          <a href="mailto:bad()chars@example.com">Bad chars</a>
          <p>Real: real.person@example.com: 9am-5pm, person@example.zip, person@example.mov, team@acme.sh, user@163.com</p>
        </body>
      </html>
    `;

    expect(extractEmails(html)).toEqual([
      "real.person@example.com",
      "person@example.zip",
      "person@example.mov",
      "team@acme.sh",
      "user@163.com",
    ]);
  });

  it("extracts emails from markdown and plaintext content types while stripping code blocks", () => {
    const markdown = [
      String.raw`Email <sales@example.com> or <mailto:info@example.org> or john\_doe@example.com.`,
      "Or use [support](mailto:Support%20Team%20%3Csupport@example.io%3E?subject=Help).",
      "Inline code `fake@example.com` should be ignored.",
      "```bash",
      "echo hidden@example.com",
      "git clone git@github.com:org/repo.git",
      "```",
    ].join("\n");

    expect(extractEmails(markdown, "text/markdown; charset=utf-8")).toEqual([
      "support@example.io",
      "info@example.org",
      "sales@example.com",
      "john_doe@example.com",
    ]);
  });

  it("extracts mailto links whose destinations contain parentheses", () => {
    expect(
      extractEmails(
        "[mail](mailto:Alice%20(Sales)%20%3Calice@example.com%3E)",
        "text/markdown",
      ),
    ).toEqual(["alice@example.com"]);

    expect(
      extractEmails(
        '[mail](mailto:bob@example.com?subject=Hello%20(world) "Write")',
        "text/markdown",
      ),
    ).toEqual(["bob@example.com"]);

    expect(
      extractEmails(
        "[mail](<mailto:carol@example.com?subject=Hello (team)>)",
        "text/markdown",
      ),
    ).toEqual(["carol@example.com"]);
  });

  it("returns an empty array when no valid emails exist", () => {
    expect(extractEmails("<p>No contact addresses here.</p>")).toEqual([]);
  });
});

describe("extractPhoneNumbers", () => {
  it("extracts and normalizes tel: links and international/NANP visible text to E.164", () => {
    const html = `
      <html>
        <body>
          <a href="tel:+1-415-555-0199">(415) 555-0199</a>
          <a href="tel:+ 44 20 7946 0958;ext=42">UK Office Spaced</a>
          <a href="tel:+44%2020%207946%200958;ext=42">UK Office</a>
          <a href="tel:02079460959;phone-context=+44">UK Context</a>
          <a href="tel:0033142685300">Paris</a>
          <a href="tel:020-7946-0999">Unresolved local</a>
          <p>US Toll Free: 1-800-555-0199 or (800) 555-0199</p>
          <p>Direct: 212.555.0144 and (650)555-0188</p>
          <p>London trunk zero: +44 (0) 20 7946 0958</p>
          <p>Berlin: +49 30 901820, Tokyo: +81 3-1234-5678, Budapest: +36 1 234 5678</p>
          <p>Hours: (+1 310 555 0177) available +1 (415) 555-0199 24/7</p>
          <p>Support line +44 20 7946 0960 24/7 or 09:00</p>
          <p>Call +44 20 7946 0961 (24/7) or +44 20 7946 0962 (12)</p>
          <p>Sentence break: +44 20 7946 0963. 12 hours daily</p>
        </body>
      </html>
    `;

    expect(extractPhoneNumbers(html)).toEqual([
      "+14155550199",
      "+442079460958",
      "+442079460959",
      "+33142685300",
      "+18005550199",
      "+12125550144",
      "+16505550188",
      "+4930901820",
      "+81312345678",
      "+3612345678",
      "+13105550177",
      "+442079460960",
      "+442079460961",
      "+442079460962",
      "+442079460963",
    ]);
  });

  it("rejects dates, IPs, versions, ISBNs, bare integers, URLs, and invalid NANP/E.164", () => {
    const html = `
      <html>
        <body>
          <script>const phone = "+1 415 555 0199";</script>
          <p>Date: 2026-12-15 10:30:00 and 12/15/2026</p>
          <p>IP: 192.168.1.1, version v1.415.555.0199</p>
          <p>Bare timestamp: 1700000000 and bare digits: 4155550199</p>
          <p>ISBN: 978-3-16-148410-0</p>
          <p>Invalid NANP: 123-456-7890, 415-123-4567, +1 123 456 7890</p>
          <p>Invalid intl: +0 123 456 789, +44 0000 000000, +999 123 4567</p>
          <p>Rejected intl must not leak NANP tail: +999 415-555-0198 and +0 415-555-0197</p>
          <p>URL digits: https://example.com/item/415-555-0199</p>
          <table>
            <tr><td>+1 415 555 0199</td><td>2026</td></tr>
          </table>
          <p>Intl with US-shaped subscriber: +44 415-555-0199</p>
        </body>
      </html>
    `;

    expect(extractPhoneNumbers(html)).toEqual([
      "+14155550199",
      "+444155550199",
    ]);
  });

  it("extracts phone numbers from markdown and plaintext content types while stripping code blocks", () => {
    const markdown = [
      "Call [UK](tel:+44%2020%207946%200958) or <tel:+442079460959>.",
      "US desk: (415) 555-0199.",
      "Inline code `+1 212 555 0100` should be ignored.",
      "```",
      "+49 30 901820",
      "```",
    ].join("\n");

    expect(extractPhoneNumbers(markdown, "text/markdown")).toEqual([
      "+442079460958",
      "+442079460959",
      "+14155550199",
    ]);
  });

  it("extracts tel markdown links whose destinations contain parentheses", () => {
    expect(
      extractPhoneNumbers("[call](tel:+1(415)5550199)", "text/markdown"),
    ).toEqual(["+14155550199"]);

    expect(
      extractPhoneNumbers("[call](tel:+44(20)79460958)", "text/markdown"),
    ).toEqual(["+442079460958"]);

    expect(
      extractPhoneNumbers("[call](<tel:+44(20)79460958>)", "text/markdown"),
    ).toEqual(["+442079460958"]);

    expect(
      extractPhoneNumbers("[call](<tel:+1 (415) 555-0199>)", "text/markdown"),
    ).toEqual(["+14155550199"]);

    expect(
      extractPhoneNumbers(
        "[call](tel:+44(20)79460958 'London')",
        "text/markdown",
      ),
    ).toEqual(["+442079460958"]);
  });

  it("handles pathological repeated punctuation in linear time without backtracking", () => {
    const evil = `<p>+1${"(".repeat(5000)}x +44${" ".repeat(5000)}y</p>`;
    const start = performance.now();
    const result = extractPhoneNumbers(evil);
    const elapsed = performance.now() - start;

    expect(result).toEqual([]);
    expect(elapsed).toBeLessThan(1000);

    const markdown = `[call](<tel:+1${"(".repeat(8000)}x>) [uk](tel:+44${"()".repeat(4000)})`;
    const markdownStart = performance.now();
    const markdownResult = extractPhoneNumbers(markdown, "text/markdown");
    const markdownElapsed = performance.now() - markdownStart;

    expect(markdownResult).toEqual([]);
    expect(markdownElapsed).toBeLessThan(1000);
  });
});
