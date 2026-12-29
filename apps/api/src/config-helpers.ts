import { z } from "zod";

export const emptyStringAsUndefined = <T extends z.ZodTypeAny>(schema: T) =>
  z.preprocess(value => (value === "" ? undefined : value), schema.optional());

/**
 * An http(s) endpoint. The scheme is matched case-insensitively because a URL
 * scheme is, and an operator writing HTTPS:// should not stop the API booting.
 */
export const httpUrl = () =>
  z
    .string()
    .url()
    .refine(value => /^https?:\/\//i.test(value), {
      message: "must be an http(s) URL",
    });
