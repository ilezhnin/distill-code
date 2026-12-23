import type { Persona } from "@/shared/types/agents";
import { hasRealAgentDescription } from "@/features/agents/lib/agentBuilderIdentity";

export function getRealPersonaDescription(
  persona: Persona,
): string | undefined {
  return hasRealAgentDescription(persona.sourceDescription)
    ? persona.sourceDescription?.trim()
    : undefined;
}

export function canEditPersona(persona: Persona): boolean {
  return persona.writable;
}

export function canDeletePersona(persona: Persona): boolean {
  return canEditPersona(persona);
}
