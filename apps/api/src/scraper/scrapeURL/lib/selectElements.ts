import type { Cheerio, CheerioAPI } from "cheerio";
import { isTraversal, parse, SelectorType, stringify } from "css-what";
import type { Selector } from "css-what";
import type { AnyNode } from "domhandler";

const FOLLOWS_MATCH = "follows-match";

// These depend on the order elements were found in, or on where the query
// started, so splitting a selector around them could change its result. A
// caller's own use of the internal name has to stay an unknown pseudo-class.
const UNSPLITTABLE_PSEUDOS = new Set([
  "first",
  "last",
  "eq",
  "nth",
  "gt",
  "lt",
  "even",
  "odd",
  "scope",
  FOLLOWS_MATCH,
]);

function isUnsplittable(groups: Array<Array<Selector>>): boolean {
  return groups.some(tokens =>
    tokens.some(
      token =>
        token.type === SelectorType.Pseudo &&
        (UNSPLITTABLE_PSEUDOS.has(token.name) ||
          (Array.isArray(token.data) && isUnsplittable(token.data))),
    ),
  );
}

/**
 * Same result as `soup(selector)`, but `A ~ B` takes linear time. The selector
 * library checks every earlier sibling again for each element, which is
 * quadratic on long lists. Here each `A` runs once, and `B` then only looks up
 * whether it follows a match.
 */
export function selectElements(
  soup: CheerioAPI,
  selector: string,
): Cheerio<AnyNode> {
  if (!selector.includes("~")) {
    return soup(selector);
  }

  let groups: Array<Array<Selector>>;
  try {
    groups = parse(selector);
  } catch {
    return soup(selector);
  }
  if (isUnsplittable(groups)) {
    return soup(selector);
  }

  const followers: Array<Set<AnyNode>> = [];
  const pseudos = {
    [FOLLOWS_MATCH]: (el: AnyNode, index?: string | null) =>
      followers[Number(index)].has(el),
  };
  const run = (tokens: Array<Array<Selector>>) =>
    soup(stringify(tokens), undefined, undefined, { pseudos });

  const addFollowers = (matches: Cheerio<AnyNode>): number => {
    const found = new Set<AnyNode>();
    matches.each((_, el) => {
      let next = el.nextSibling;
      while (next && !found.has(next)) {
        found.add(next);
        next = next.nextSibling;
      }
    });
    return followers.push(found) - 1;
  };

  const rewrite = (tokens: Array<Selector>): Array<Selector> => {
    const at = tokens.map(t => t.type).lastIndexOf(SelectorType.Sibling);
    const rest = tokens.slice(at + 1).map(token =>
      // A selector inside :has() is relative to the element being tested.
      token.type === SelectorType.Pseudo &&
      token.name !== "has" &&
      Array.isArray(token.data)
        ? { ...token, data: token.data.map(rewrite) }
        : token,
    );
    if (at < 1) {
      return at === 0 ? tokens : rest;
    }
    const index = addFollowers(run([rewrite(tokens.slice(0, at))]));
    const compoundEnd = rest.findIndex(isTraversal);
    rest.splice(compoundEnd === -1 ? rest.length : compoundEnd, 0, {
      type: SelectorType.Pseudo,
      name: FOLLOWS_MATCH,
      data: String(index),
    });
    return rest;
  };

  const rewritten = groups.map(rewrite);
  return followers.length > 0 ? run(rewritten) : soup(selector);
}
