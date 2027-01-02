import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { PageHeader } from "./page-shell";

const LONG = "A description that is much longer than the page is wide. ";

/** The two columns of the header, as the browser lays them out. */
function columns() {
  const actions = screen.getByRole("button", { name: "Save" }).parentElement;
  return { text: actions?.previousElementSibling, row: actions?.parentElement };
}

describe("PageHeader", () => {
  it("lets a long description wrap instead of pushing the actions to a row of their own", () => {
    render(
      <PageHeader
        title="Page"
        description={LONG.repeat(6)}
        actions={<button type="button">Save</button>}
      />,
    );
    const { text, row } = columns();
    // Without a basis the column asks for the description on a single line.
    expect(row).toHaveClass("flex", "flex-wrap");
    expect(text).toHaveClass("min-w-0", "flex-1", "basis-64");
  });

  it("gives the text no basis when the actions stand below it", () => {
    render(
      <PageHeader
        title="Page"
        description={LONG}
        actionsPlacement="below"
        actions={<button type="button">Save</button>}
      />,
    );
    // There the basis would be a height.
    const text = screen.getByRole("heading", { name: "Page" }).parentElement;
    expect(text).toContainElement(screen.getByRole("button", { name: "Save" }));
    expect(text).not.toHaveClass("basis-64");
  });
});
