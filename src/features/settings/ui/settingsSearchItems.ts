import type { SectionId } from "./settingsSections";

export interface SettingsSearchItem {
  id: string;
  sectionId: SectionId;
  labelKey: string;
}

// Rev 3 (Aug 10): rewritten against the appearance/behavior/system/about
// split (see settingsSections.ts). "group-chats"
// (general.groupChatsByProject) was dropped -- that control now lives in
// the sidebar's own display-options menu (SidebarDisplayOptionsMenu.tsx),
// not in Settings, so there's no page for a search hit to land on.
// "language" moved from "behavior" to "system" alongside the row itself.
//
// Rev 5 (Aug 19): "about" and "updates" now point at "system" -- About
// merged into System (see settingsSections.ts).
/** Searchable controls and destinations that are visible within Settings. */
export const SETTINGS_SEARCH_ITEMS: readonly SettingsSearchItem[] = [
  {
    id: "provider-accounts",
    sectionId: "providers",
    labelKey: "accounts.title",
  },
  {
    id: "theme",
    sectionId: "appearance",
    labelKey: "appearance.theme.label",
  },
  {
    id: "primary-color",
    sectionId: "appearance",
    labelKey: "appearance.primary.label",
  },
  {
    id: "working-indicator",
    sectionId: "appearance",
    labelKey: "appearance.workingIndicatorAnimation.label",
  },
  {
    id: "mention-default",
    sectionId: "behavior",
    labelKey: "general.atMentionDefault.label",
  },
  {
    id: "follow-up",
    sectionId: "behavior",
    labelKey: "general.followUpBehavior.label",
  },
  {
    id: "session-cost",
    sectionId: "behavior",
    labelKey: "general.sessionCost.label",
  },
  {
    id: "response-gutter",
    sectionId: "behavior",
    labelKey: "general.responseStartGutter.label",
  },
  {
    id: "artifact-auto-open",
    sectionId: "behavior",
    labelKey: "general.artifactAutoOpen.label",
  },
  {
    id: "style-guidelines",
    sectionId: "behavior",
    labelKey: "general.styleGuidelines.title",
  },
  {
    id: "language",
    sectionId: "system",
    labelKey: "general.language.label",
  },
  {
    id: "artifact-location",
    sectionId: "system",
    labelKey: "general.artifacts.label",
  },
  {
    id: "terminal-folder",
    sectionId: "system",
    labelKey: "general.terminalFallback.label",
  },
  {
    id: "cached-media",
    sectionId: "system",
    labelKey: "storage.cachedMedia.label",
  },
  {
    id: "extensions",
    sectionId: "extensions",
    labelKey: "nav.extensions",
  },
  {
    id: "plugins",
    sectionId: "plugins",
    labelKey: "nav.plugins",
  },
  {
    id: "providers",
    sectionId: "providers",
    labelKey: "nav.providers",
  },
  {
    id: "model-selection",
    sectionId: "routing",
    labelKey: "nav.routing",
  },
  {
    id: "policy-certificates",
    sectionId: "routing",
    labelKey: "routing.managePolicy",
  },
  {
    id: "fallback-preferences",
    sectionId: "routing",
    labelKey: "routing.fallbackOrder",
  },
  {
    id: "routing-usage-limits",
    sectionId: "routing",
    labelKey: "routing.usageLimits",
  },
  {
    id: "notifications-enabled",
    sectionId: "notifications",
    labelKey: "notifications.enabled.label",
  },
  {
    id: "notifications-in-app",
    sectionId: "notifications",
    labelKey: "notifications.inApp.label",
  },
  {
    id: "notifications-desktop",
    sectionId: "notifications",
    labelKey: "notifications.desktop.label",
  },
  {
    id: "shortcuts",
    sectionId: "shortcuts",
    labelKey: "nav.shortcuts",
  },
  {
    id: "benchmarks",
    sectionId: "benchmarks",
    labelKey: "nav.benchmarks",
  },
  {
    id: "benchmarks-time-limit",
    sectionId: "benchmarks",
    labelKey: "benchmarks.timeLimit.label",
  },
  {
    id: "benchmarks-provider-data-use",
    sectionId: "benchmarks",
    labelKey: "benchmarks.dataUse.title",
  },
  {
    id: "benchmarks-judges",
    sectionId: "benchmarks",
    labelKey: "benchmarks.judges.title",
  },
  {
    id: "benchmarks-sandbox-keys",
    sectionId: "benchmarks",
    labelKey: "benchmarks.sandboxKeys.title",
  },
  {
    id: "stats",
    sectionId: "stats",
    labelKey: "nav.stats",
  },
  {
    id: "usage-analytics",
    sectionId: "stats",
    labelKey: "stats.usageAnalytics",
  },
  {
    id: "stats-tokens",
    sectionId: "stats",
    labelKey: "stats.totalTokens",
  },
  {
    id: "memory",
    sectionId: "memory",
    labelKey: "nav.memory",
  },
  // The two memory switches. Their own labels live in the memory namespace
  // with the panel that renders them; search resolves every labelKey through
  // `settings:`, so the searchable wording is mirrored here (the same
  // arrangement `nav.memory` already has with the page title).
  {
    id: "memory-agent-writes",
    sectionId: "memory",
    labelKey: "memory.agentWrites.label",
  },
  {
    id: "memory-in-prompts",
    sectionId: "memory",
    labelKey: "memory.promptMemory.label",
  },
  // The two actions on this page that are not a switch or a row: an operator
  // who remembers there is a way to tidy the list, or to bring a CLAUDE.md
  // in, and not where either lives, finds them the way they find the
  // switches. "Import" especially — it is the word someone arriving from
  // another assistant types, and the memory panel is the last place they
  // would look for it.
  {
    id: "memory-review",
    sectionId: "memory",
    labelKey: "memory.review.label",
  },
  {
    id: "memory-import",
    sectionId: "memory",
    labelKey: "memory.import.label",
  },
  {
    id: "archive",
    sectionId: "archive",
    labelKey: "nav.archive",
  },
  {
    id: "trusted-domains",
    sectionId: "security",
    labelKey: "storage.trustedDomains.label",
  },
  {
    id: "security",
    sectionId: "security",
    labelKey: "nav.security",
  },
  {
    id: "about",
    sectionId: "system",
    labelKey: "about.title",
  },
] as const;
