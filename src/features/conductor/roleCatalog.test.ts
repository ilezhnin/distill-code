import { describe, expect, it } from "vitest";
import { BUNDLED_SOURCE_METADATA_KEYS } from "@/shared/lib/agentSpawns";
import type { Persona } from "@/shared/types/agents";
import {
  filterConductorPersonas,
  isConductorEligiblePersona,
  resolveDefaultConductorPersona,
  resolvePersonaForRole,
  roleForPersona,
} from "./roleCatalog";

function persona(
  id: string,
  displayName: string,
  metadata?: Record<string, unknown>,
  extra?: Partial<Persona>,
): Persona {
  return {
    id,
    displayName,
    systemPrompt: "",
    isBuiltin: false,
    writable: true,
    sourceProperties: metadata ? { metadata } : undefined,
    ...extra,
  };
}

describe("resolvePersonaForRole", () => {
  it("resolves a role through the bundled source an earlier build wrote", () => {
    // A seeded agent file renamed by the user keeps the role it was made
    // from in its metadata. That attribution was written under the app's
    // earlier names too, and a copy the startup rewrite has not reached
    // still carries it that way.
    for (const key of BUNDLED_SOURCE_METADATA_KEYS) {
      const personas = [
        persona("/x/.distill/agents/gatekeeper.md", "Gatekeeper", {
          [key]: "acceptor",
        }),
        persona("/x/.distill/agents/reviewer.md", "Reviewer"),
      ];

      expect(resolvePersonaForRole("acceptor", personas)?.id).toBe(
        "/x/.distill/agents/gatekeeper.md",
      );
    }
  });

  it("prefers the bundled source over a file stem of the same name", () => {
    const personas = [
      persona("/x/.distill/agents/acceptor.md", "Acceptor copy"),
      persona("/x/.distill/agents/gatekeeper.md", "Gatekeeper", {
        [BUNDLED_SOURCE_METADATA_KEYS[1]]: "acceptor",
      }),
    ];

    expect(resolvePersonaForRole("acceptor", personas)?.id).toBe(
      "/x/.distill/agents/gatekeeper.md",
    );
  });

  it("falls back to the file stem, then the display name", () => {
    const personas = [
      persona("/x/.distill/agents/planner.md", "Plan Writer"),
      persona("/x/.distill/agents/other.md", "Producer"),
    ];

    expect(resolvePersonaForRole("planner", personas)?.displayName).toBe(
      "Plan Writer",
    );
    expect(resolvePersonaForRole("producer", personas)?.id).toBe(
      "/x/.distill/agents/other.md",
    );
    expect(resolvePersonaForRole("", personas)).toBeUndefined();
  });
});

describe("roleForPersona", () => {
  it("resolves catalog roles via bundled source, .persona.md/.md stem, and display name", () => {
    expect(
      roleForPersona(
        persona("/x/.distill/agents/lead.md", "Delivery Lead", {
          [BUNDLED_SOURCE_METADATA_KEYS[2]]: "producer",
        }),
      )?.id,
    ).toBe("producer");
    expect(
      roleForPersona(persona("/x/.distill/agents/planner.persona.md", "Custom"))
        ?.id,
    ).toBe("planner");
    expect(
      roleForPersona(persona("/x/.distill/agents/other.md", "Producer"))?.id,
    ).toBe("producer");
    expect(
      roleForPersona(persona("/x/.distill/agents/custom.md", "Custom Helper")),
    ).toBeUndefined();
  });
});

describe("isConductorEligiblePersona / filterConductorPersonas", () => {
  it("includes only conductor-layer catalog roles and personas with explicit spawn grants", () => {
    const producer = persona("/x/.distill/agents/producer.md", "Producer", {
      [BUNDLED_SOURCE_METADATA_KEYS[0]]: "producer",
    });
    const renamedPlanner = persona(
      "/x/.distill/agents/my-plan.md",
      "Sprint Planner",
      { [BUNDLED_SOURCE_METADATA_KEYS[2]]: "planner" },
    );
    const architect = persona("/x/.distill/agents/architect.md", "Architect", {
      [BUNDLED_SOURCE_METADATA_KEYS[0]]: "architect",
    });
    const integrator = persona(
      "/x/.distill/agents/integrator.md",
      "Integrator",
      { [BUNDLED_SOURCE_METADATA_KEYS[0]]: "integrator" },
    );
    const brigade = persona("/x/.distill/agents/brigade.md", "Brigade", {
      [BUNDLED_SOURCE_METADATA_KEYS[0]]: "brigade",
    });
    const customHelper = persona("/x/.distill/agents/helper.md", "Helper");
    const customOrchestrator = persona(
      "/x/.distill/agents/custom-lead.md",
      "Custom Lead",
      undefined,
      { spawns: ["worker"] },
    );
    const customNamedOrchestrator = persona(
      "/x/.distill/agents/named-lead.md",
      "Named Lead",
      undefined,
      { spawnsAgents: ["scout", "writer"] },
    );
    const conductorOnlySpawn = persona(
      "/x/.distill/agents/meta.md",
      "Meta Only",
      undefined,
      { spawns: ["conductor"] },
    );

    const eligible = filterConductorPersonas([
      producer,
      renamedPlanner,
      architect,
      integrator,
      brigade,
      customHelper,
      customOrchestrator,
      customNamedOrchestrator,
      conductorOnlySpawn,
    ]);

    expect(eligible.map((item) => item.id)).toEqual([
      producer.id,
      renamedPlanner.id,
      customOrchestrator.id,
      customNamedOrchestrator.id,
    ]);
  });

  it("disqualifies a persona whose spawn ACL explicitly forbids spawning", () => {
    const blockedProducer = persona(
      "/x/.distill/agents/producer.md",
      "Producer",
      { [BUNDLED_SOURCE_METADATA_KEYS[0]]: "producer" },
      { spawns: [] },
    );
    const emptyAllowlistPlanner = persona(
      "/x/.distill/agents/planner.md",
      "Planner",
      { [BUNDLED_SOURCE_METADATA_KEYS[0]]: "planner" },
      { spawnsAgents: [] },
    );
    const conflictingDenyLayers = persona(
      "/x/.distill/agents/lead.md",
      "Lead",
      undefined,
      { spawns: [], spawnsAgents: ["scout"] },
    );
    const conflictingDenyAgents = persona(
      "/x/.distill/agents/lead2.md",
      "Lead 2",
      undefined,
      { spawns: ["worker"], spawnsAgents: [] },
    );

    expect(isConductorEligiblePersona(blockedProducer)).toBe(false);
    expect(isConductorEligiblePersona(emptyAllowlistPlanner)).toBe(false);
    expect(isConductorEligiblePersona(conflictingDenyLayers)).toBe(false);
    expect(isConductorEligiblePersona(conflictingDenyAgents)).toBe(false);
  });
});

describe("resolveDefaultConductorPersona", () => {
  it("falls back to an eligible bundled persona attributed by an earlier build", () => {
    const personas = [
      persona("/x/.distill/agents/mine.md", "Mine", undefined, {
        spawns: ["worker"],
      }),
      persona("/x/.distill/agents/scout.md", "Scout", {
        [BUNDLED_SOURCE_METADATA_KEYS[2]]: "scout",
      }),
      persona(
        "/x/.distill/agents/custom-lead.md",
        "Custom Lead",
        {
          [BUNDLED_SOURCE_METADATA_KEYS[2]]: "lead",
        },
        {
          spawns: ["orchestrator", "worker"],
        },
      ),
    ];

    expect(resolveDefaultConductorPersona(personas)?.id).toBe(
      "/x/.distill/agents/custom-lead.md",
    );
  });

  it("returns undefined instead of a worker persona when no persona is eligible", () => {
    const personas = [
      persona("/x/.distill/agents/mine.md", "Mine"),
      persona("/x/.distill/agents/scout.md", "Scout", {
        [BUNDLED_SOURCE_METADATA_KEYS[2]]: "scout",
      }),
    ];

    expect(resolveDefaultConductorPersona(personas)).toBeUndefined();
  });
});
