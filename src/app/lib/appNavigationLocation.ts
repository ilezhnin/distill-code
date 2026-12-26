import type { PluginViewTarget } from "@/features/plugins/contributions/PluginSidebarNav";
import type { DesignSystemSection } from "@/features/design-system/ui/designSystemSections";
import type { SectionId } from "@/features/settings/ui/settingsSections";
import type { AppNavigationLocation, AppView } from "../types/appNavigation";
import type { BenchmarkLocation } from "@/features/benchmarks/lib/benchmarkNavigation";

export function getAppNavigationLocation(
  view: AppView,
  sessionId: string | null,
  settingsSection: SectionId,
  skillsSkillId: string | null,
  agentsPersonaId: string | null,
  designSystemSection: DesignSystemSection,
  benchmarkLocation: BenchmarkLocation = { section: "leaderboard" },
  pluginView: PluginViewTarget | null = null,
): AppNavigationLocation {
  switch (view) {
    case "chat":
      return { view, sessionId };
    case "design-system":
      return { view, designSystemSection };
    case "skills":
      return { view, skillId: skillsSkillId };
    case "benchmarks":
      return { view, ...benchmarkLocation };
    case "agents":
      return { view, personaId: agentsPersonaId };
    case "plugin-view":
      // A plugin's page is always opened with its target. Without one there
      // is no page to show.
      return pluginView ? { view, ...pluginView } : { view: "home" };
    case "settings":
      return { view, settingsSection };
    case "home":
    case "projects":
    case "search":
    case "session-history":
      return { view };
  }
}

export function areAppNavigationLocationsEqual(
  a: AppNavigationLocation | undefined,
  b: AppNavigationLocation,
) {
  return JSON.stringify(a) === JSON.stringify(b);
}
