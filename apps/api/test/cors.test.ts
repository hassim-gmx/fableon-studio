import { describe, expect, it } from "vitest";
import { corsOrigins } from "../src/cors";

describe("allowed web origins", () => {
  it("allows the web app plus extra origins, ignoring anything that is not an origin", () => {
    expect(
      corsOrigins(
        "https://fableon-studio.vercel.app",
        " https://storyforge-studio-lemon.vercel.app/ , javascript:alert(1), https://x.dev/path,,",
      ),
    ).toEqual(["https://fableon-studio.vercel.app", "https://storyforge-studio-lemon.vercel.app"]);
    expect(corsOrigins("http://localhost:3000", undefined)).toEqual(["http://localhost:3000"]);
  });
});
