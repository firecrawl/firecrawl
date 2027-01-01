import type { Tiktoken } from "@dqbd/tiktoken";
import cl100k from "@dqbd/tiktoken/encoders/cl100k_base";
import o200k from "@dqbd/tiktoken/encoders/o200k_base";

type EncodingData = typeof o200k;

/** Token bytes, as a latin1 string, to rank, which is also the token id. */
type Ranks = ReadonlyMap<string, number>;

type Encoding = {
  splitPattern: RegExp;
  specialTokens: Array<string>;
  ranks: () => Ranks;
};

// Pieces longer than this are merged here instead of in tiktoken, which is
// faster below it. It must stay above the longest token (128 bytes).
const MAX_TIKTOKEN_PIECE_CHARS = 1000;

// The encoding's own split pattern, in syntax that Node 22 accepts. Rust's \s
// is White_Space, which differs from JavaScript's.
function compileSplitPattern(source: string): RegExp {
  return new RegExp(
    source
      .replaceAll(
        "(?i:'s|'t|'re|'ve|'m|'ll|'d)",
        "(?:'(?:[sS\u017F]|[tT]|[rR][eE]|[vV][eE]|[mM]|[lL][lL]|[dD]))",
      )
      .replaceAll(String.raw`\s`, String.raw`\p{White_Space}`)
      .replaceAll(String.raw`\S`, String.raw`\P{White_Space}`),
    "gu",
  );
}

function parseRanks(source: string): Ranks {
  const ranks = new Map<string, number>();
  for (const line of source.split("\n")) {
    const [, offset, ...tokens] = line.split(" ");
    tokens.forEach((token, i) => {
      ranks.set(
        Buffer.from(token, "base64").toString("latin1"),
        Number(offset) + i,
      );
    });
  }
  return ranks;
}

function toEncoding(data: EncodingData): Encoding {
  let ranks: Ranks | undefined;
  return {
    splitPattern: compileSplitPattern(data.pat_str),
    specialTokens: Object.keys(data.special_tokens),
    // Built on first use: it takes about 0.1 s and few pages need it.
    ranks: () => (ranks ??= parseRanks(data.bpe_ranks)),
  };
}

// Every chat model uses one of these two.
const ENCODINGS: ReadonlyMap<string | undefined, Encoding> = new Map([
  ["cl100k_base", toEncoding(cl100k)],
  ["o200k_base", toEncoding(o200k)],
]);

class MinHeap {
  private readonly items: Array<number> = [];

  push(value: number): void {
    const { items } = this;
    let i = items.length;
    items.push(value);
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (items[parent] <= value) {
        break;
      }
      items[i] = items[parent];
      i = parent;
    }
    items[i] = value;
  }

  pop(): number | undefined {
    const { items } = this;
    const top = items[0];
    const last = items.pop();
    if (last === undefined || items.length === 0) {
      return top;
    }
    let i = 0;
    for (;;) {
      let child = 2 * i + 1;
      if (child >= items.length) {
        break;
      }
      if (child + 1 < items.length && items[child + 1] < items[child]) {
        child++;
      }
      if (items[child] >= last) {
        break;
      }
      items[i] = items[child];
      i = child;
    }
    items[i] = last;
    return top;
  }
}

/**
 * Byte pair encoding of one piece. Like tiktoken, it always merges the pair
 * with the lowest rank, leftmost first, but finds it with a heap instead of a
 * scan over the whole piece.
 */
function mergePiece(piece: string, ranks: Ranks): Array<number> {
  const bytes = Buffer.from(piece, "utf8").toString("latin1");
  const length = bytes.length;
  // Parts are linked by start offset: a part ends where the next one starts.
  const next = new Int32Array(length + 1);
  const previous = new Int32Array(length + 1);
  // Rank of a part merged with the one after it, or -1.
  const pairRank = new Int32Array(length + 1).fill(-1);
  for (let i = 0; i <= length; i++) {
    next[i] = i + 1;
    previous[i] = i - 1;
  }

  // Orders by rank, then by offset.
  const heap = new MinHeap();
  const stride = length + 1;
  const rankPair = (start: number) => {
    const middle = next[start];
    const rank =
      middle < length ? ranks.get(bytes.slice(start, next[middle])) : undefined;
    pairRank[start] = rank ?? -1;
    if (rank !== undefined) {
      heap.push(rank * stride + start);
    }
  };
  for (let i = 0; i < length - 1; i++) {
    rankPair(i);
  }

  for (let item = heap.pop(); item !== undefined; item = heap.pop()) {
    const start = item % stride;
    // Skip entries left behind by a merge that changed or removed the pair.
    if (pairRank[start] !== (item - start) / stride) {
      continue;
    }
    const merged = next[start];
    pairRank[merged] = -1;
    next[start] = next[merged];
    previous[next[start]] = start;
    rankPair(start);
    if (start > 0) {
      rankPair(previous[start]);
    }
  }

  const tokens: Array<number> = [];
  for (let start = 0; start < length; start = next[start]) {
    const rank = ranks.get(bytes.slice(start, next[start]));
    if (rank === undefined) {
      throw new Error("Byte missing from encoding");
    }
    tokens.push(rank);
  }
  return tokens;
}

// Encodes text that is followed by a long piece. Whitespace at the end of a
// text splits differently from whitespace before a word, so a stand-in for the
// piece follows it; "." is always a token of its own there.
function encodeBefore(
  encoder: Tiktoken,
  text: string,
  piece: string,
): Uint32Array {
  return /\p{White_Space}$/u.test(text) && !/^\p{White_Space}/u.test(piece)
    ? encoder.encode(text + ".").subarray(0, -1)
    : encoder.encode(text);
}

/**
 * Same tokens as encoder.encode(text), without its quadratic time on long runs
 * of letters, punctuation or whitespace, such as the dot leaders in a PDF.
 * Still synchronous, so callers must bound the length of text.
 */
export function encodeText(encoder: Tiktoken, text: string): Uint32Array {
  const encoding = ENCODINGS.get(encoder.name);
  if (!encoding) {
    return encoder.encode(text);
  }

  const longPieces: Array<{ start: number; piece: string }> = [];
  for (const match of text.matchAll(encoding.splitPattern)) {
    if (match[0].length > MAX_TIKTOKEN_PIECE_CHARS) {
      longPieces.push({ start: match.index, piece: match[0] });
    }
  }
  // encode() rejects text with a special token in it. Splitting the text could
  // hide one, so leave those to it.
  if (
    longPieces.length === 0 ||
    encoding.specialTokens.some(token => text.includes(token))
  ) {
    return encoder.encode(text);
  }

  const ranks = encoding.ranks();
  const chunks: Array<ArrayLike<number>> = [];
  let end = 0;
  for (const { start, piece } of longPieces) {
    if (start > end) {
      chunks.push(encodeBefore(encoder, text.slice(end, start), piece));
    }
    chunks.push(mergePiece(piece, ranks));
    end = start + piece.length;
  }
  if (end < text.length) {
    chunks.push(encoder.encode(text.slice(end)));
  }

  const tokens = new Uint32Array(
    chunks.reduce((total, chunk) => total + chunk.length, 0),
  );
  let offset = 0;
  for (const chunk of chunks) {
    tokens.set(chunk, offset);
    offset += chunk.length;
  }
  return tokens;
}
