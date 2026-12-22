import { beforeEach, describe, expect, it, vi } from "vitest";

const mockConfig = vi.hoisted(() => ({
  JSON_GROUNDING_PROMPT: undefined as boolean | undefined,
  JSON_GROUNDING_PROMPT_TEAM_IDS: undefined as Array<string> | undefined,
  JSON_GROUNDING_PROMPT_ROLLOUT_PERCENT: 0,
}));

vi.mock("../../../config", () => ({ config: mockConfig }));

import { jsonGroundingPromptEnabled } from "./jsonGroundingPrompt";

describe("jsonGroundingPromptEnabled", () => {
  beforeEach(() => {
    mockConfig.JSON_GROUNDING_PROMPT = undefined;
    mockConfig.JSON_GROUNDING_PROMPT_TEAM_IDS = undefined;
    mockConfig.JSON_GROUNDING_PROMPT_ROLLOUT_PERCENT = 0;
  });

  it("is off by default", () => {
    expect(jsonGroundingPromptEnabled("team-a")).toBe(false);
  });

  it("is on for every team when JSON_GROUNDING_PROMPT is set", () => {
    mockConfig.JSON_GROUNDING_PROMPT = true;
    expect(jsonGroundingPromptEnabled("team-a")).toBe(true);
  });

  it("is on only for listed teams", () => {
    mockConfig.JSON_GROUNDING_PROMPT_TEAM_IDS = ["team-a"];
    expect(jsonGroundingPromptEnabled("team-a")).toBe(true);
    expect(jsonGroundingPromptEnabled("team-b")).toBe(false);
  });

  it("follows the rollout percent", () => {
    mockConfig.JSON_GROUNDING_PROMPT_ROLLOUT_PERCENT = 100;
    expect(jsonGroundingPromptEnabled("team-a")).toBe(true);
  });
});
