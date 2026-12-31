// The src of an <img>, as the HTML serializer writes it. Only data made of
// characters that mean nothing in markdown is matched, so removeBase64Images
// still finds the same images.
const IMAGE =
  /(<img(?:\s+(?!src=)[^\s"'<>=]+(?:="[^"]*"|='[^']*')?){0,200}\s+src=["']\s*)((data:image\/[^"']*?;base64,)[\w+/=%-]+)(?=\s*["'])/g;
const LINK = /\shref=["']\s*(data:image\/[^"']*?;base64,[\w+/=%-]*)/g;

/**
 * Empties the base64 images of a page before it is converted to markdown. They
 * can be most of a page, and removeBase64Images drops them from the result.
 *
 * The converter unwraps an image that links to itself, so an image that is also
 * the target of a link is kept.
 */
export function dropBase64ImageData(html: string): string {
  const linked = new Set(Array.from(html.matchAll(LINK), match => match[1]));
  return html.replaceAll(
    IMAGE,
    (match, tag: string, src: string, emptied: string) =>
      linked.size > 0 && (linked.has(src) || linked.has(emptied))
        ? match
        : tag + emptied,
  );
}
