import { setTimeout as sleep } from "node:timers/promises";
import { ParseRulesTimeoutError } from "../error";
import { executeParseRules } from "./parseRules";
import type { ParseRules } from "./parseRules";
import { runParseRules } from "./parseRulesThread";

const RULES: ParseRules = {
  title: "h1",
  links: {
    selector: "li",
    type: "list",
    output: {
      text: "a",
      href: "a@href",
      html: { selector: "a", output: "html" },
    },
  },
  missing: ".missing@id",
};
const PAGE =
  "<h1>Tom &amp; Jerry</h1><ul><li><a href='/a'>A &lt;b&gt;</a></li><li><a>é</a></li></ul>";
const LARGE_PAGE = "<ul>" + "<li><a href='/a'>item</a></li>".repeat(60_000);

const never = () => new AbortController().signal;

describe("runParseRules", () => {
  it("returns exactly what executeParseRules returns", async () => {
    for (const html of [PAGE, LARGE_PAGE, ""]) {
      expect(await runParseRules(html, RULES, never())).toEqual(
        executeParseRules(html, RULES),
      );
    }
  });

  it("leaves the event loop free while rules run", async () => {
    let finished = false;
    const running = runParseRules(LARGE_PAGE, RULES, never()).then(() => {
      finished = true;
    });
    await sleep(0);
    expect(finished).toBe(false);
    await running;
    expect(finished).toBe(true);
  });

  it("stops running rules at the time limit and frees their threads", async () => {
    const warmUp = () => runParseRules(PAGE, RULES, never());
    await Promise.all([warmUp(), warmUp()]);

    const page = LARGE_PAGE.repeat(10);
    const results = await Promise.allSettled([
      runParseRules(page, RULES, never(), 200),
      runParseRules(page, RULES, never(), 200),
    ]);
    for (const result of results) {
      expect(result).toMatchObject({
        status: "rejected",
        reason: expect.any(ParseRulesTimeoutError),
      });
    }

    expect(await runParseRules(PAGE, RULES, never())).toEqual(
      executeParseRules(PAGE, RULES),
    );
  });

  it("counts waiting for a thread towards the time limit", async () => {
    const results = await Promise.allSettled([
      runParseRules(LARGE_PAGE, RULES, never()),
      runParseRules(LARGE_PAGE, RULES, never()),
      runParseRules(PAGE, RULES, never(), 1),
      runParseRules(PAGE, RULES, never()),
    ]);
    expect(results.map(r => r.status)).toEqual([
      "fulfilled",
      "fulfilled",
      "rejected",
      "fulfilled",
    ]);
  });

  it("rejects with the abort reason when the scrape is aborted", async () => {
    const reason = new Error("aborted");
    await expect(
      runParseRules(PAGE, RULES, AbortSignal.abort(reason)),
    ).rejects.toBe(reason);

    const controller = new AbortController();
    const pending = runParseRules(LARGE_PAGE, RULES, controller.signal);
    controller.abort(reason);
    await expect(pending).rejects.toBe(reason);
  });
});
