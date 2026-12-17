import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { BUNDLED_SOURCE_METADATA_KEYS } from "@/shared/lib/agentSpawns";
import type { Persona } from "@/shared/types/agents";

import { ConductorAgentPickerDialog } from "../ConductorAgentPickerDialog";

function persona(
  id: string,
  displayName: string,
  overrides: Partial<Persona> = {},
): Persona {
  return {
    id,
    displayName,
    systemPrompt: "",
    isBuiltin: false,
    writable: true,
    ...overrides,
  };
}

describe("ConductorAgentPickerDialog", () => {
  it("shows only orchestration-eligible roles and confirms the chosen one", async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();

    const producer = persona("/agents/producer.md", "Producer", {
      sourceProperties: {
        metadata: { [BUNDLED_SOURCE_METADATA_KEYS[0]]: "producer" },
      },
    });
    const planner = persona("/agents/planner.md", "Planner", {
      sourceProperties: {
        metadata: { [BUNDLED_SOURCE_METADATA_KEYS[0]]: "planner" },
      },
    });
    const customLead = persona("/agents/release-lead.md", "Release Lead", {
      spawns: ["worker"],
    });
    const brigade = persona("/agents/brigade.md", "Brigade", {
      sourceProperties: {
        metadata: { [BUNDLED_SOURCE_METADATA_KEYS[0]]: "brigade" },
      },
    });
    const architect = persona("/agents/architect.md", "Architect", {
      sourceProperties: {
        metadata: { [BUNDLED_SOURCE_METADATA_KEYS[0]]: "architect" },
      },
    });
    const helper = persona("/agents/helper.md", "Helper");
    const deniedPlanner = persona("/agents/no-spawn-planner.md", "No-Spawn", {
      sourceProperties: {
        metadata: { [BUNDLED_SOURCE_METADATA_KEYS[0]]: "planner" },
      },
      spawns: [],
    });

    render(
      <ConductorAgentPickerDialog
        open
        personas={[
          brigade,
          architect,
          helper,
          deniedPlanner,
          planner,
          producer,
          customLead,
        ]}
        defaultPersonaId={brigade.id}
        onOpenChange={vi.fn()}
        onConfirm={onConfirm}
      />,
    );

    const options = screen.getAllByTestId("conductor-agent-option");
    expect(options.map((el) => el.textContent)).toEqual([
      "Planner",
      "Producer",
      "Release Lead",
    ]);

    // An ineligible defaultPersonaId is ignored; Producer is selected instead.
    expect(screen.getByRole("button", { name: "Producer" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    await user.click(screen.getByRole("button", { name: "Release Lead" }));
    await user.click(screen.getByTestId("conductor-agent-picker-confirm"));

    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onConfirm).toHaveBeenCalledWith(customLead);
  });

  it("shows the empty state and confirms null when only worker roles exist", async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();

    render(
      <ConductorAgentPickerDialog
        open
        personas={[
          persona("/agents/brigade.md", "Brigade"),
          persona("/agents/qa.md", "QA"),
        ]}
        onOpenChange={vi.fn()}
        onConfirm={onConfirm}
      />,
    );

    expect(screen.queryAllByTestId("conductor-agent-option")).toHaveLength(0);
    expect(
      screen.getByText(
        "No orchestration-ready agents available. Flock will start with Producer.",
      ),
    ).toBeInTheDocument();

    await user.click(screen.getByTestId("conductor-agent-picker-confirm"));
    expect(onConfirm).toHaveBeenCalledWith(null);
  });
});
