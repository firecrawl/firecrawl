import { logger } from "./logger";
import type { MapDocument } from "../controllers/v2/types";

function cosineSimilarity(vec1: Array<number>, vec2: Array<number>): number {
  const dotProduct = vec1.reduce((sum, val, i) => sum + val * vec2[i], 0);
  const magnitude1 = Math.sqrt(vec1.reduce((sum, val) => sum + val * val, 0));
  const magnitude2 = Math.sqrt(vec2.reduce((sum, val) => sum + val * val, 0));
  if (magnitude1 === 0 || magnitude2 === 0) {
    return 0;
  }
  return dotProduct / (magnitude1 * magnitude2);
}

// Splitting on \W+ leaves empty strings whenever the query starts or ends with
// a non-word character ("blog/", " pricing", "café"). An empty pattern matches
// at every position, so it used to add a dimension worth ~1.0 to every vector
// and drown out the real terms. Only non-empty \w+ tokens are kept, which also
// means every token is safe to use as a regex source without escaping.
function tokenize(query: string): Array<string> {
  return query
    .toLowerCase()
    .split(/\W+/)
    .filter(word => word.length > 0);
}

// Orders items by how closely their text matches the query terms. Items with
// equal scores keep their original relative order (Array.prototype.sort is
// stable). A query with no word characters leaves the order unchanged.
function rankBySimilarity<T>(
  items: Array<T>,
  searchQuery: string,
  getText: (item: T) => string,
): Array<T> {
  const words = tokenize(searchQuery);
  if (words.length === 0 || items.length === 0) {
    return items;
  }
  const patterns = words.map(word => new RegExp(word, "g"));

  const textToVector = (text: string): Array<number> => {
    const lower = text.toLowerCase();
    if (lower.length === 0) {
      return patterns.map(() => 0);
    }
    return patterns.map(
      pattern => (lower.match(pattern)?.length ?? 0) / lower.length,
    );
  };

  const searchVector = textToVector(searchQuery);
  return items
    .map(item => ({
      item,
      score: cosineSimilarity(textToVector(getText(item)), searchVector),
    }))
    .sort((a, b) => b.score - a.score)
    .map(({ item }) => item);
}

export function performCosineSimilarity(
  links: Array<string>,
  searchQuery: string,
): Array<string> {
  try {
    return rankBySimilarity(links, searchQuery, link => link);
  } catch (error) {
    logger.error(`Error performing cosine similarity: ${error}`);
    return links;
  }
}

export function performCosineSimilarityV2(
  links: Array<MapDocument>,
  searchQuery: string,
): Array<MapDocument> {
  try {
    // TODO: we can use title/description here as well!
    return rankBySimilarity(links, searchQuery, link => link.url);
  } catch (error) {
    logger.error(`Error performing cosine similarity: ${error}`);
    return links;
  }
}
