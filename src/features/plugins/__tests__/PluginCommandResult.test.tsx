import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "@/test/render";
import { PluginCommandResult } from "../ui/PluginCommandResult";
import { loadPluginStrings } from "./pluginFixtures";

const writeText = vi.fn();
const draw = (result: unknown) =>
  renderWithProviders(<PluginCommandResult label="Inspect" result={result} />);
const answer = () => screen.getByLabelText("Answer of Inspect");

describe("PluginCommandResult", () => {
  beforeEach(() => {
    loadPluginStrings();
    writeText.mockReset().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
  });

  it("shows a status list as rows with a pill in the color of each state", () => {
    draw({
      kind: "status-list",
      summary: "Two of three work",
      items: [
        { label: "First", status: "ready", statusLabel: "Ready", meta: "v4" },
        {
          label: "Second",
          status: "error",
          statusLabel: "Broken",
          detail: "Install it again",
        },
        { label: "Third", status: "muted", statusLabel: "Not set up" },
      ],
    });
    expect(answer()).toHaveTextContent("Two of three work");
    const rows = within(answer()).getAllByRole("listitem");
    expect(rows).toHaveLength(3);
    expect(within(rows[0]).getByText("Ready")).toHaveClass("text-success");
    expect(within(rows[0]).getByText("v4")).toHaveClass("font-mono");
    expect(within(rows[1]).getByText("Broken")).toHaveClass("text-destructive");
    expect(rows[1]).toHaveTextContent("Install it again");
    expect(within(rows[2]).getByText("Not set up")).toHaveClass(
      "text-muted-foreground",
    );
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("shows key and value rows, a technical value in mono", () => {
    draw({
      kind: "key-value",
      rows: [
        { label: "Match", value: "Exact", tone: "success" },
        { label: "Code", value: "A-1", mono: true },
      ],
    });
    expect(
      within(answer())
        .getAllByRole("term")
        .map((term) => term.textContent),
    ).toEqual(["Match", "Code"]);
    expect(screen.getByText("Exact")).toHaveClass("text-success");
    expect(screen.getByText("A-1")).toHaveClass("font-mono");
  });

  it("keeps markup in an answer as text", () => {
    const text = "<img src=x onerror=alert(1)>";
    const { container } = draw({
      kind: "key-value",
      rows: [{ label: "<b>Name</b>", value: text }],
    });
    expect(screen.getByText(text)).toBeInTheDocument();
    expect(container.querySelector("img, b")).toBeNull();
  });

  it("falls back to readable text for anything else, and copies it", async () => {
    draw({ kind: "table", itemName: "Mira", tags: ["a", "b"] });
    const text = "Kind: table\nItem name: Mira\nTags:\n  • a\n  • b";
    expect(answer().textContent).toBe(text);
    expect(answer().textContent).not.toMatch(/[{}[\]"]/);
    const copy = screen.getByRole("button", { name: "Copy output" });
    expect(copy).toHaveClass("h-7");
    fireEvent.click(copy);
    expect(await screen.findByText("Copied")).toBeInTheDocument();
    expect(writeText).toHaveBeenCalledExactlyOnceWith(text);
  });

  it("says when the copy failed", async () => {
    writeText.mockRejectedValue(new Error("denied"));
    draw("plain");
    fireEvent.click(screen.getByRole("button", { name: "Copy output" }));
    await waitFor(() =>
      expect(screen.getByText("Not copied")).toBeInTheDocument(),
    );
  });

  it("says so when there is no answer, and offers nothing to copy", () => {
    draw(null);
    expect(screen.getByRole("status")).toHaveTextContent("Done.");
    expect(screen.queryByRole("button")).toBeNull();
  });
});
