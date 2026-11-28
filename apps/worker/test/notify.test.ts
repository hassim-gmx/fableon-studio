import { describe, expect, it } from "vitest";
import { notificationEmail } from "../src/notify-activities";

describe("notification email", () => {
  it("links to the exact spot and escapes what people typed", () => {
    const m = notificationEmail({
      title: "Kavin mentioned you on S03_SH02",
      body: "Can we make the <wolf> less scary?",
      projectName: "The Boy Who Cried Wolf",
      url: "https://app.example/projects/p/boards?shot=s&thread=t",
    });
    expect(m.subject).toBe("Kavin mentioned you on S03_SH02");
    expect(m.html).toContain("&lt;wolf&gt;");
    expect(m.html).not.toContain("<wolf>");
    expect(m.html).toContain('href="https://app.example/projects/p/boards?shot=s&amp;thread=t"');
    expect(m.text).toContain(
      "Open in StoryForge: https://app.example/projects/p/boards?shot=s&thread=t",
    );
  });
});
