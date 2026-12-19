import { describe, test, expect, vi } from "vitest";
import { scrape } from "../../../v2/methods/scrape";

describe("JS SDK v2 branding format", () => {
  function makeHttp(postImpl: (url: string, data: any) => any) {
    return { post: vi.fn(async (u: string, d: any) => postImpl(u, d)) } as any;
  }

  test("scrape with branding format returns branding data", async () => {
    const mockResponse = {
      status: 200,
      data: {
        success: true,
        data: {
          markdown: "# Example",
          branding: {
            colorScheme: "light",
            colors: {
              primary: "#E11D48",
              secondary: "#3B82F6",
              accent: "#F59E0B"
            },
            typography: {
              fontFamilies: {
                primary: "Inter",
                heading: "Poppins"
              },
              fontSizes: {
                h1: "2.5rem",
                body: "1rem"
              }
            },
            spacing: {
              baseUnit: 8
            },
            components: {
              buttonPrimary: {
                background: "#E11D48",
                textColor: "#FFFFFF",
                borderRadius: "0.5rem"
              }
            }
          }
        }
      }
    };

    const http = makeHttp(() => mockResponse);
    const result = await scrape(http, "https://example.com", { formats: ["branding"] });

    expect(result.branding).toBeDefined();
    expect(result.branding?.colorScheme).toBe("light");
    expect(result.branding?.colors?.primary).toBe("#E11D48");
    expect(result.branding?.typography?.fontFamilies?.primary).toBe("Inter");
    expect(result.branding?.spacing?.baseUnit).toBe(8);
    expect(result.branding?.components?.buttonPrimary?.background).toBe("#E11D48");
  });

  test("scrape with branding and markdown formats returns both", async () => {
    const mockResponse = {
      status: 200,
      data: {
        success: true,
        data: {
          markdown: "# Example Content",
          branding: {
            colorScheme: "dark",
            colors: {
              primary: "#10B981"
            },
            typography: {
              fontFamilies: {
                primary: "Roboto"
              }
            }
          }
        }
      }
    };

    const http = makeHttp(() => mockResponse);
    const result = await scrape(http, "https://example.com", { formats: ["markdown", "branding"] });

    expect(result.markdown).toBe("# Example Content");
    expect(result.branding).toBeDefined();
    expect(result.branding?.colorScheme).toBe("dark");
    expect(result.branding?.colors?.primary).toBe("#10B981");
  });

  test("scrape without branding format does not return branding", async () => {
    const mockResponse = {
      status: 200,
      data: {
        success: true,
        data: {
          markdown: "# Example"
        }
      }
    };

    const http = makeHttp(() => mockResponse);
    const result = await scrape(http, "https://example.com", { formats: ["markdown"] });

    expect(result.markdown).toBe("# Example");
    expect(result.branding).toBeUndefined();
  });

  test("branding format with all nested fields", async () => {
    const mockResponse = {
      status: 200,
      data: {
        success: true,
        data: {
          branding: {
            colorScheme: "light",
            logo: "https://example.com/logo.png",
            fonts: [
              { family: "Inter", weight: 400 },
              { family: "Poppins", weight: 700 }
            ],
            colors: {
              primary: "#E11D48",
              background: "#FFFFFF"
            },
            typography: {
              fontFamilies: { primary: "Inter" },
              fontStacks: { body: ["Inter", "sans-serif"] },
              fontSizes: { h1: "2.5rem" },
              lineHeights: { body: 1.5 },
              fontWeights: { regular: 400 }
            },
            spacing: {
              baseUnit: 8,
              padding: { sm: 8, md: 16 }
            },
            components: {
              buttonPrimary: {
                background: "#E11D48",
                textColor: "#FFFFFF"
              }
            },
            icons: {
              style: "outline",
              primaryColor: "#E11D48"
            },
            images: {
              logo: "https://example.com/logo.png",
              favicon: "https://example.com/favicon.ico"
            },
            animations: {
              transitionDuration: "200ms",
              easing: "ease-in-out"
            },
            layout: {
              grid: { columns: 12, maxWidth: "1200px" },
              headerHeight: "64px"
            },
            tone: {
              voice: "professional",
              emojiUsage: "minimal"
            },
            personality: {
              tone: "professional",
              energy: "medium",
              targetAudience: "developers"
            }
          }
        }
      }
    };

    const http = makeHttp(() => mockResponse);
    const result = await scrape(http, "https://example.com", { formats: ["branding"] });

    expect(result.branding).toBeDefined();
    expect(result.branding?.logo).toBe("https://example.com/logo.png");
    expect(result.branding?.fonts).toHaveLength(2);
    expect(result.branding?.typography?.fontStacks?.body).toEqual(["Inter", "sans-serif"]);
    expect(result.branding?.spacing?.padding).toEqual({ sm: 8, md: 16 });
    expect(result.branding?.icons?.style).toBe("outline");
    expect(result.branding?.images?.favicon).toBe("https://example.com/favicon.ico");
    expect(result.branding?.animations?.easing).toBe("ease-in-out");
    expect(result.branding?.layout?.grid?.columns).toBe(12);
    expect(result.branding?.personality?.tone).toBe("professional");
  });

  test("branding format supports shadows, card, h3/h4, logos, socials, and links", async () => {
    const mockResponse = {
      status: 200,
      data: {
        success: true,
        data: {
          branding: {
            colorScheme: "light",
            logo: "https://example.com/logo-dark.svg",
            typography: {
              fontSizes: {
                h1: "48px",
                h2: "36px",
                h3: "24px",
                h4: "18px",
                body: "16px"
              }
            },
            shadows: {
              sm: "0px 1px 2px rgba(0, 0, 0, 0.05)",
              md: "0px 4px 6px -1px rgba(0, 0, 0, 0.1)",
              inner: "inset 0px 2px 4px rgba(0, 0, 0, 0.06)"
            },
            components: {
              card: {
                background: "#FFFFFF",
                textColor: "#0F172A",
                borderColor: "#E2E8F0",
                borderWidth: "1px",
                borderRadius: "12px",
                borderRadiusCorners: {
                  topLeft: "12px",
                  topRight: "12px",
                  bottomRight: "12px",
                  bottomLeft: "12px"
                },
                padding: "24px",
                shadow: "0px 4px 6px -1px rgba(0, 0, 0, 0.1)"
              }
            },
            logos: [
              {
                url: "https://example.com/logo-dark.svg",
                type: "logo",
                theme: "light",
                width: 140,
                height: 32,
                alt: "Example",
                href: "/"
              },
              {
                url: "https://example.com/logo-white.svg",
                type: "logo",
                theme: "dark",
                width: 140,
                height: 32,
                alt: "Example"
              },
              {
                url: "https://example.com/apple-touch-icon.png",
                type: "icon",
                theme: "unknown",
                width: 180,
                height: 180
              }
            ],
            socials: {
              x: "https://x.com/example",
              github: "https://github.com/example",
              linkedin: "https://www.linkedin.com/company/example"
            },
            links: {
              pricing: "https://example.com/pricing",
              docs: "https://docs.example.com/",
              blog: "https://example.com/blog",
              careers: "https://example.com/careers",
              contact: "https://example.com/contact",
              privacy: "https://example.com/privacy",
              terms: "https://example.com/terms",
              about: "https://example.com/about"
            }
          }
        }
      }
    };

    const http = makeHttp(() => mockResponse);
    const result = await scrape(http, "https://example.com", { formats: ["branding"] });

    expect(result.branding?.typography?.fontSizes?.h3).toBe("24px");
    expect(result.branding?.typography?.fontSizes?.h4).toBe("18px");
    expect(result.branding?.shadows?.sm).toBe("0px 1px 2px rgba(0, 0, 0, 0.05)");
    expect(result.branding?.shadows?.inner).toBe("inset 0px 2px 4px rgba(0, 0, 0, 0.06)");
    expect(result.branding?.components?.card?.borderRadius).toBe("12px");
    expect(result.branding?.components?.card?.padding).toBe("24px");
    expect(result.branding?.logos).toHaveLength(3);
    expect(result.branding?.logos?.[1]?.theme).toBe("dark");
    expect(result.branding?.logos?.[2]?.type).toBe("icon");
    expect(result.branding?.socials?.github).toBe("https://github.com/example");
    expect(result.branding?.links?.pricing).toBe("https://example.com/pricing");
    expect(result.branding?.links?.docs).toBe("https://docs.example.com/");
  });
});
