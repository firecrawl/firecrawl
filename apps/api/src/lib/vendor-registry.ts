// Keep this file free of imports so plain node can load it without a build.

type VendorRegion = "us";

export interface Vendor {
  id: string;
  name: string;
  hostedBy: "operator" | "third-party";
  regions: "any" | ReadonlyArray<VendorRegion>;
}

/** External services the API can send request data to. */
export const VENDORS = {
  openai: {
    id: "openai",
    name: "OpenAI-compatible API",
    hostedBy: "third-party",
    regions: [],
  },
  ollama: {
    id: "ollama",
    name: "Ollama",
    hostedBy: "operator",
    regions: "any",
  },
  "wikimedia-enterprise": {
    id: "wikimedia-enterprise",
    name: "Wikimedia Enterprise",
    hostedBy: "third-party",
    regions: ["us"],
  },
  duckduckgo: {
    id: "duckduckgo",
    name: "DuckDuckGo",
    hostedBy: "third-party",
    regions: [],
  },
  "google-redirects": {
    id: "google-redirects",
    name: "Google Search redirects",
    hostedBy: "third-party",
    regions: [],
  },
  searxng: {
    id: "searxng",
    name: "SearXNG",
    hostedBy: "operator",
    regions: "any",
  },
} as const satisfies Record<string, Vendor>;

export type VendorId = keyof typeof VENDORS;
