import type {
  PluginCommandDescriptor,
  PluginInfo,
  PluginRule,
  PluginSettingField,
  PluginSettingValue,
} from "../api/plugins";

type Values = Readonly<Record<string, PluginSettingValue | undefined>>;

/** Setup commands take only host-supplied arguments, never a free-form submission. */
export function pluginActions({
  settings,
  commands,
}: PluginInfo["contributions"]) {
  const internal = new Set(
    settings.map((field) =>
      field.type === "select" ? field.setupCommand : undefined,
    ),
  );
  return commands.filter((command) => !internal.has(command.id));
}

export const ruleHolds = ({ key, is }: PluginRule, values: Values) =>
  is.includes(values[key] ?? "");

/** The fields to show. A rule names an earlier field, so one pass is enough. */
export function visibleSettings(
  fields: readonly PluginSettingField[],
  values: Values,
): PluginSettingField[] {
  const shown = new Set<string>();
  return fields.filter(({ key, visibleWhen: rule }) => {
    const holds = !rule || (shown.has(rule.key) && ruleHolds(rule, values));
    if (holds) shown.add(key);
    return holds;
  });
}

/** The value each setting is shown with: the stored one, or its default. */
export function settingValues({
  contributions,
  settingsValues,
}: Pick<PluginInfo, "contributions" | "settingsValues">): Record<
  string,
  PluginSettingValue | undefined
> {
  return Object.fromEntries(
    contributions.settings.map((field) => [
      field.key,
      settingsValues[field.key] ??
        field.default ??
        (field.type === "boolean" ? false : undefined),
    ]),
  );
}

/** Whether a command, as its form stands, acts on a chat. */
export function commandNeedsChat(
  { fields, requiresChatOn: rule }: PluginCommandDescriptor,
  values: Values,
): boolean {
  if (!rule || rule === true) return rule === true;
  const field = fields?.find(({ key }) => key === rule.key);
  let value = values[rule.key];
  // What the form leaves out counts as the default, as it does for the host.
  if (typeof value === "string" && value.trim() === "") value = undefined;
  value ??= field?.default;
  if (field?.type === "number" && value !== undefined) value = Number(value);
  return ruleHolds(rule, { [rule.key]: value });
}

/**
 * Entries under the heading each one names, in order of first appearance.
 * Those without one come first.
 */
export function grouped<Entry extends { group?: string }>(
  entries: readonly Entry[],
): { name: string | null; entries: Entry[] }[] {
  const groups: { name: string | null; entries: Entry[] }[] = [];
  for (const entry of entries) {
    const name = entry.group?.trim() || null;
    let group = groups.find((known) => known.name === name);
    if (!group) {
      group = { name, entries: [] };
      if (name === null) groups.unshift(group);
      else groups.push(group);
    }
    group.entries.push(entry);
  }
  return groups;
}
