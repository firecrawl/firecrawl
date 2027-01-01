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

// Selectors nested in :not() or :is() are relative to the scope, which only
// find() knows, so filter() could read them differently.
function isPlainCompound(tokens: Array<Selector>): boolean {
  return (
    tokens.length > 0 &&
    !tokens.some(
      token =>
        isTraversal(token) ||
        (token.type === SelectorType.Pseudo && Array.isArray(token.data)),
    )
  );
}

/**
 * Same result as `soup(selector)`, or `scope.find(selector)` with a scope, but
 * `A ~ B` takes linear time. The selector library checks every earlier sibling
 * again for each element, which is quadratic on long lists. Here each `A` runs
 * once, and `B` then only looks up whether it follows a match.
 */
export function selectElements(
  soup: CheerioAPI,
  selector: string,
  scope?: Cheerio<AnyNode>,
): Cheerio<AnyNode> {
  const selected = selector.includes("~")
    ? selectBySiblingLookup(soup, selector, scope)
    : undefined;
  return selected ?? (scope ? scope.find(selector) : soup(selector));
}

function selectBySiblingLookup(
  soup: CheerioAPI,
  selector: string,
  scope?: Cheerio<AnyNode>,
): Cheerio<AnyNode> | undefined {
  const root = soup.root();
  const followers: Array<Set<AnyNode>> = [];
  const start = soup((scope ?? root).toArray(), undefined, undefined, {
    pseudos: {
      ...root.options.pseudos,
      [FOLLOWS_MATCH]: (el: AnyNode, index?: string | null) =>
        followers[Number(index)].has(el),
    },
  });
  const run = (tokens: Array<Array<Selector>>) => start.find(stringify(tokens));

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

  try {
    const groups = parse(selector);
    if (isUnsplittable(groups)) {
      return undefined;
    }
    // A selector that starts with `~` or `+` reaches outside its scope, where
    // the lookups do not apply. A plain `~ B` only needs the scope's siblings.
    if (
      groups.some(
        ([first]) =>
          first.type === SelectorType.Sibling ||
          first.type === SelectorType.Adjacent,
      )
    ) {
      const [first, ...compound] = groups[0];
      return scope?.length === 1 &&
        groups.length === 1 &&
        first.type === SelectorType.Sibling &&
        isPlainCompound(compound)
        ? scope.nextAll().filter(stringify([compound]))
        : undefined;
    }
    const rewritten = groups.map(rewrite);
    return followers.length > 0 ? run(rewritten) : undefined;
  } catch {
    // The library decides whether an invalid selector throws or matches nothing.
    return undefined;
  }
}
