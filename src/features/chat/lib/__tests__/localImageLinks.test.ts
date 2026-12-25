import { describe, expect, it } from "vitest";
import { imageLinkTargets } from "../localImageLinks";

describe("imageLinkTargets", () => {
  it("lists image links in reading order with their captions", () => {
    const text = [
      "Volley count fell from 14922 to 356.",
      "",
      "[Volley comparison](E:/Projects/arena/runs/volley.jpg) · [Lights](runs/lights.png) · [Notes](runs/notes.md)",
    ].join("\n");

    expect(imageLinkTargets(text)).toEqual([
      {
        href: "E:/Projects/arena/runs/volley.jpg",
        label: "Volley comparison",
      },
      { href: "runs/lights.png", label: "Lights" },
    ]);
  });

  it("reads angle-bracket destinations, titles, queries and emphasis", () => {
    const text =
      '[**Grate** shot](<shots/my grate.webp> "grate") and [hero](./hero.PNG?v=2#top)';

    expect(imageLinkTargets(text)).toEqual([
      { href: "shots/my grate.webp", label: "Grate shot" },
      { href: "./hero.PNG?v=2#top", label: "hero" },
    ]);
  });

  it("leaves out embedded images, repeats and anything inside code", () => {
    const text = [
      "![inline](shots/a.png) and [again](shots/a.png)",
      "[first](shots/b.png) then [second](shots/b.png)",
      "`[span](shots/c.png)`",
      "```md",
      "[fenced](shots/d.png)",
      "```",
      "~~~",
      "[tilde](shots/e.png)",
      "~~~",
      "[after](shots/f.png)",
    ].join("\n");

    expect(imageLinkTargets(text)).toEqual([
      { href: "shots/b.png", label: "first" },
      { href: "shots/f.png", label: "after" },
    ]);
  });

  it("knows an embedded image by any spelling of its path", () => {
    const text = [
      "![Ring](<E:/Projects/arena/runs/ring one.png>)",
      "File: [ring one.png](file:///E:/Projects/arena/runs/ring%20one.png)",
      "![Gate](E:/Projects/arena/runs/gate.png)",
      "File: [gate.png](file:///e:/projects/arena/runs/gate.png)",
      "Compare [crowd.png](file:///E:/Projects/arena/runs/crowd.png)",
    ].join("\n");

    expect(imageLinkTargets(text)).toEqual([
      {
        href: "file:///E:/Projects/arena/runs/crowd.png",
        label: "crowd.png",
      },
    ]);
  });

  it("returns nothing for text without links", () => {
    expect(imageLinkTargets("A plain reply about shots/a.png")).toEqual([]);
  });
});
