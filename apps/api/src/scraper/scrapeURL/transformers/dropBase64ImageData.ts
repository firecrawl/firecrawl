const attributesBefore = (name: string) =>
  String.raw`(?:\s+(?!${name}=)[^\s"'<>=]+(?:="[^"]*"|='[^']*')?){0,10000}`;

// The images and the links to images of a page, as the HTML serializer writes
// them. Only data made of characters that mean nothing in markdown is matched,
// so removeBase64Images still finds the same images.
const LINK = String.raw`<a${attributesBefore("href")}\s+href=["']\s*(data:image\/[^"']*?;base64,[\w+/=%-]*)\s*["']${attributesBefore("href")}`;
const IMAGE = String.raw`(<img${attributesBefore("src")}\s+src=["']\s*)((data:image\/[^"']*?;base64,)[\w+/=%-]+)(?=\s*["'])`;
const LINKS_AND_IMAGES = new RegExp(`${LINK}|</a>|${IMAGE}`, "g");

/**
 * Empties the base64 images of a page before it is converted to markdown. They
 * can be most of a page, and removeBase64Images drops them from the result.
 *
 * The converter unwraps an image inside a link to itself, so that one is kept.
 */
export function dropBase64ImageData(html: string): string {
  let link: string | undefined;
  return html.replaceAll(
    LINKS_AND_IMAGES,
    (
      match: string,
      target: string | undefined,
      tag: string | undefined,
      src: string | undefined,
      emptied: string | undefined,
    ) => {
      if (tag === undefined) {
        link = target;
        return match;
      }
      return link !== undefined && (link === src || link === emptied)
        ? match
        : `${tag}${emptied}`;
    },
  );
}
