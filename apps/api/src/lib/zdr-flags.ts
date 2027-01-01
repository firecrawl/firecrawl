import { z } from "zod";

type ZdrSurface = "scrape" | "search" | "alexandria" | (string & {});

const flagsRecordSchema = z.record(z.string(), z.unknown());

const FORCED_SEARCH_ZDR_MODES: ReadonlySet<unknown> = new Set([
  "forced",
  "forced-zdr",
  "forced-anon",
]);

type FlagsRecord = z.infer<typeof flagsRecordSchema>;

function flagsRecord(flags: unknown): FlagsRecord {
  const parsed = flagsRecordSchema.safeParse(flags);
  return parsed.success ? parsed.data : {};
}

/**
 * The team-level zero data retention setting that applies to every surface.
 * Absent or null is off, "allowed" lets each request opt in, and any other
 * value reads as "forced" so a malformed setting fails closed. The
 * zdrMalformed marker alone is not a setting: it only accompanies a stored
 * value, which already reads as "forced".
 */
export function zdrUmbrella(flags: unknown): "forced" | "allowed" | null {
  const value = flagsRecord(flags).zdr;
  if (value === undefined || value === null) {
    return null;
  }
  return value === "allowed" ? "allowed" : "forced";
}

/**
 * Whether zero data retention is forced for one surface. forceZDR forces every
 * surface. A present per-surface key (scrapeZDR, searchZDR, alexandriaZDR,
 * <surface>ZDR) decides on its own, otherwise the team-level setting applies.
 */
export function isZdrForced(flags: unknown, surface: ZdrSurface): boolean {
  const record = flagsRecord(flags);
  if (record.forceZDR === true) {
    return true;
  }
  const value = record[`${surface}ZDR`];
  if (value !== undefined && value !== null) {
    return surface === "search"
      ? FORCED_SEARCH_ZDR_MODES.has(value)
      : value === "forced";
  }
  return zdrUmbrella(record) === "forced";
}
