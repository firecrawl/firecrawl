import { encoding_for_model } from "@dqbd/tiktoken";
import { describe, expect, it } from "vitest";
import { encodeText } from "./tokenizer";

const RUN = 3000;

function withEncoder(
  model: "gpt-4o-mini" | "gpt-4",
  check: (encoder: ReturnType<typeof encoding_for_model>) => void,
) {
  const encoder = encoding_for_model(model);
  try {
    check(encoder);
  } finally {
    encoder.free();
  }
}

describe.each(["gpt-4o-mini", "gpt-4"] as const)("encodeText (%s)", model => {
  it.each([
    ["ordinary text", "The quick brown fox, 42 times.\n"],
    ["dot leaders", `Total ${".".repeat(RUN)} 12,50 EUR\n`],
    ["mixed punctuation", `a${"-=.".repeat(RUN)}\n\nb`],
    ["spaces", `a${" ".repeat(RUN)}b`],
    ["newlines", `a${"\n".repeat(RUN)}b`],
    ["letters", `x's${"ACGT".repeat(RUN)}'s end`],
    ["letters without spaces", `1 ${"中文字".repeat(RUN)}。`],
    ["multi-byte symbols", `a ${"👍…".repeat(RUN)} b`],
    [
      "whitespace before a run",
      `a\t\t${".".repeat(RUN)}\t \t${"b".repeat(RUN)}`,
    ],
    ["adjacent runs", "a".repeat(RUN) + ".".repeat(RUN) + " ".repeat(RUN)],
  ])("gives tiktoken's tokens for %s", (_name, text) => {
    withEncoder(model, encoder => {
      expect(encodeText(encoder, text)).toEqual(encoder.encode(text));
    });
  });

  it("rejects special tokens like tiktoken does", () => {
    withEncoder(model, encoder => {
      const text = `${".".repeat(RUN)}<|endoftext|>`;
      expect(() => encoder.encode(text)).toThrow();
      expect(() => encodeText(encoder, text)).toThrow();
    });
  });
});

it.each([".", " ", "A"])("encodes a 500,000 character run of %j fast", char => {
  withEncoder("gpt-4o-mini", encoder => {
    const text = char.repeat(500_000);
    const start = Date.now();
    const tokens = encodeText(encoder, text);

    // tiktoken alone takes minutes.
    expect(Date.now() - start).toBeLessThan(10_000);
    expect(new TextDecoder().decode(encoder.decode(tokens))).toBe(text);
  });
});
