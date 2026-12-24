import { expect, type Locator, test, type Page } from "@playwright/test";
import {
  buildTranscriptFixture,
  type TranscriptFixtureSession,
} from "../../src/features/chat/transcript/testing/transcriptFixtures";
import type { SessionNode } from "../../src/features/conductor/types";
import type { Message, MessageContent } from "../../src/shared/types/messages";
import { LOCAL_TRANSCRIPT_RENDERER_URL } from "./harness/localRendererBridge";
import { loadTranscriptRenderer } from "./harness/rendererHarness";

const rendererUrl =
  process.env.TRANSCRIPT_VIRTUALIZATION_RENDERER_URL ??
  LOCAL_TRANSCRIPT_RENDERER_URL;

// The synthetic local bridge draws neither agent chips nor Markdown.
const isRealRenderer = rendererUrl !== LOCAL_TRANSCRIPT_RENDERER_URL;

// A chat at its usual width, and squeezed to its least by a side panel.
const CHAT_WIDTHS_PX = [1100, 256];

const LONG_NAME =
  "Integrator · Stage 5: merge the tile cache, rework the minimap and rebuild";
const LONG_REASON =
  "The linked folder .agents/plans/tile-cache-and-minimap-rework is not in this checkout, so the step had nothing to merge.";
const LONG_WORD = "tile_cache_and_minimap_rework_".repeat(8);

const text = (markdown: string): MessageContent[] => [
  { type: "text", text: markdown },
];
const LONG_FORMULA = text(`$$\n${"\\frac{a}{b}+".repeat(60)}c\n$$`);

/** Content wider than a chat, and the element that proves each one is drawn. */
const WIDE_CONTENT: Record<string, [MessageContent[], string]> = {
  "a long word": [text(LONG_WORD), "p"],
  "a long word in code": [text(`Edit \`${LONG_WORD}\` first.`), "p code"],
  "a long word in a heading": [text(`## ${LONG_WORD}`), "h2"],
  "a long word in a list": [text(`- ${LONG_WORD}`), "li"],
  "a long formula": [LONG_FORMULA, ".katex-display"],
  "a wide picture": [
    [
      {
        type: "image",
        mimeType: "image/svg+xml",
        data: Buffer.from(
          '<svg xmlns="http://www.w3.org/2000/svg" width="2000" height="200"/>',
        ).toString("base64"),
      },
    ],
    "img",
  ],
  "a compaction line": [
    [
      {
        type: "systemNotification",
        notificationType: "compaction",
        text: "Compacted",
        compaction: {
          compactionId: "compaction",
          status: "completed",
          summary: [{ type: "text", text: "The tile cache moved." }],
        },
        compactionMeasure: {
          usedBefore: 244_000,
          usedAfter: 14_000,
          startedAt: 0,
          endedAt: 96_000,
        },
      },
    ],
    '[data-role="compaction-notice"] button',
  ],
};

function agent(overrides: Partial<SessionNode>): SessionNode {
  return {
    sessionId: "agent",
    projectId: "project",
    role: "worker",
    managedBy: "wave",
    parentSessionId: "conductor",
    rootConductorId: "conductor",
    runId: null,
    harnessId: "claude-acp",
    displayName: "Scout · tile cache",
    status: "completed",
    createdAt: 0,
    finishedAt: 360_000,
    waveId: "wave-1",
    ...overrides,
  };
}

/** Opens a two-message chat after `arrange` has shaped it. */
async function openChat(
  page: Page,
  width: number,
  arrange: (
    session: TranscriptFixtureSession,
    message: Record<"user" | "assistant", Message>,
  ) => void,
) {
  const fixture = buildTranscriptFixture("long-10k", { messageCount: 2 });
  const session = fixture.sessions[0];
  const [user, assistant] = session.messages;
  arrange(session, { user, assistant });
  await page.setViewportSize({ width, height: 800 });
  await loadTranscriptRenderer(page, {
    rendererUrl,
    rendererMode: "virtual",
    fixture,
  });
}

/**
 * What is drawn past the right edge of a box, except inside a smaller box that
 * scrolls or cuts by itself. The chat hides whatever sticks out of it, so its
 * own scroll width would prove nothing.
 */
function drawnPastRightEdge(box: Locator) {
  return box.evaluate((root) => {
    const edge = root.getBoundingClientRect().right + 1;
    const range = document.createRange();
    const past: string[] = [];
    const visit = (parent: Element) => {
      for (const node of parent.childNodes) {
        const element = node instanceof Element ? node : null;
        if (!element) range.selectNodeContents(node);
        if ((element ?? range).getBoundingClientRect().right > edge) {
          past.push(
            (element?.outerHTML ?? node.textContent ?? "").slice(0, 90),
          );
        }
        if (element && getComputedStyle(element).overflowX === "visible") {
          visit(element);
        }
      }
    };
    visit(root);
    return past;
  });
}

const messageColumn = (page: Page) =>
  page.getByTestId("virtual-message-timeline-history");

// Headless browsers hide scrollbars, and this suite is about one.
test.use({ launchOptions: { ignoreDefaultArgs: ["--hide-scrollbars"] } });

test.describe("transcript horizontal overflow", () => {
  test.skip(!isRealRenderer, "needs the real renderer bridge");

  for (const width of CHAT_WIDTHS_PX) {
    for (const role of ["user", "assistant"] as const) {
      test(`agent chips under the ${role} message fit a ${width}px chat`, async ({
        page,
      }) => {
        await openChat(page, width, (session, message) => {
          session.brigadeNodesByMessageId = {
            [message[role].id]: [
              agent({ sessionId: "short", stepIndex: 0 }),
              agent({
                sessionId: "long",
                stepIndex: 1,
                displayName: LONG_NAME,
              }),
              agent({
                sessionId: "long-stopped",
                stepIndex: 2,
                displayName: LONG_NAME,
                status: "stopped",
                stopReason: LONG_REASON,
              }),
            ],
          };
        });
        const chips = page.getByTestId("conductor-agent-chip");
        await expect(chips).toHaveCount(3);
        expect(await drawnPastRightEdge(messageColumn(page))).toEqual([]);
        for (const chip of await chips.all()) {
          expect(await drawnPastRightEdge(chip)).toEqual([]);
        }
        if (width === CHAT_WIDTHS_PX[0]) {
          // The reason gives way, never the name.
          for (const name of await page.getByText(LONG_NAME).all()) {
            expect(
              await name.evaluate((it) => it.scrollWidth - it.clientWidth),
            ).toBe(0);
          }
        }
      });
    }

    for (const [what, [content, drawn]] of Object.entries(WIDE_CONTENT)) {
      test(`${what} fits a ${width}px chat`, async ({ page }) => {
        await openChat(page, width, (_session, message) => {
          message.assistant.content = content;
        });
        await expect(messageColumn(page).locator(drawn).first()).toBeVisible();
        await page.waitForFunction(() =>
          [...document.images].every((image) => image.naturalWidth > 0),
        );
        expect(await drawnPastRightEdge(messageColumn(page))).toEqual([]);
      });
    }
  }

  test("a long formula scrolls by itself", async ({ page }) => {
    await openChat(page, CHAT_WIDTHS_PX[0], (_session, message) => {
      message.assistant.content = LONG_FORMULA;
    });
    const formula = messageColumn(page).locator(".katex-display");
    await expect(formula).toBeVisible();
    const hiddenPx = await formula.evaluate((element) => {
      element.scrollLeft = element.scrollWidth;
      return element.scrollWidth - element.clientWidth - element.scrollLeft;
    });
    expect(hiddenPx).toBeLessThan(1);
    expect(
      await formula.evaluate((element) => element.scrollLeft),
    ).toBeGreaterThan(0);
  });

  test("something too wide for the chat does not move it sideways", async ({
    page,
  }) => {
    await openChat(page, CHAT_WIDTHS_PX[0], () => {});
    const sideways = await page
      .getByTestId("message-timeline-scroll")
      .evaluate((scroller: HTMLElement) => {
        const wide = document.createElement("div");
        wide.style.cssText = "width: 5000px; height: 10px";
        scroller
          .querySelector('[data-testid="virtual-message-timeline-history"]')
          ?.append(wide);
        wide.scrollIntoView({ block: "nearest", inline: "end" });
        return {
          wideShown: wide.isConnected,
          scrollbarPx: scroller.offsetHeight - scroller.clientHeight,
          movedPx: scroller.scrollLeft,
        };
      });
    expect(sideways).toEqual({ wideShown: true, scrollbarPx: 0, movedPx: 0 });
  });
});
