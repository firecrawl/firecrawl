import { config } from "../../../config";
import { sampled } from "../../../lib/rollout";

/** Default system prompt for the json scrape format. */
export const JSON_GROUNDING_SYSTEM_PROMPT = `You extract structured data from one web page. The page is in the user message.

Fill each field only with what the page states:
- Copy values from the page. Do not use outside knowledge, and do not infer, guess or complete a value the page does not give.
- When the page does not state a value for a field, leave the field empty: an empty string for text, an empty list for a list, null where the schema allows it. Never write a placeholder such as "N/A", "unknown", "none" or "not specified".
- When the page is an error page, a sign-in or consent page, a captcha or has no real content, leave every field empty.`;

/**
 * Whether a team's json format extractions send JSON_GROUNDING_SYSTEM_PROMPT.
 * JSON_GROUNDING_PROMPT turns it on for every team,
 * JSON_GROUNDING_PROMPT_TEAM_IDS for listed teams, and
 * JSON_GROUNDING_PROMPT_ROLLOUT_PERCENT for a stable share of teams.
 */
export function jsonGroundingPromptEnabled(teamId: string): boolean {
  if (config.JSON_GROUNDING_PROMPT) {
    return true;
  }
  if (config.JSON_GROUNDING_PROMPT_TEAM_IDS?.includes(teamId)) {
    return true;
  }
  return sampled(
    `json-grounding-prompt:${teamId}`,
    config.JSON_GROUNDING_PROMPT_ROLLOUT_PERCENT,
  );
}
