import type { Meta } from "..";

export function hasCustomRequestContext(
  options: Pick<Meta["options"], "headers" | "actions"> & {
    profile?: unknown;
  },
): boolean {
  return (
    Object.keys(options.headers ?? {}).length > 0 ||
    (options.actions?.length ?? 0) > 0 ||
    options.profile !== undefined
  );
}

export function hasCustomRenderingOptions(
  options: Pick<
    Meta["options"],
    | "viewport"
    | "colorScheme"
    | "waitFor"
    | "dismissCookies"
    | "dismissPopups"
    | "includeFrames"
  >,
): boolean {
  return (
    options.viewport !== undefined ||
    options.colorScheme !== undefined ||
    typeof options.waitFor === "string" ||
    options.dismissCookies === true ||
    options.dismissPopups === true ||
    options.includeFrames !== undefined
  );
}
