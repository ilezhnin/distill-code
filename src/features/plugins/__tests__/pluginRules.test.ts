import { describe, expect, it } from "vitest";
import type {
  PluginCommandDescriptor,
  PluginSettingField,
} from "../api/plugins";
import {
  commandNeedsChat,
  grouped,
  settingValues,
  visibleSettings,
} from "../lib/pluginRules";
import { samplePlugin } from "./pluginFixtures";

const field = (
  key: string,
  visibleWhen?: PluginSettingField["visibleWhen"],
): PluginSettingField => ({ key, label: key, type: "string", visibleWhen });

describe("visibleSettings", () => {
  const keys = (
    fields: PluginSettingField[],
    values: Parameters<typeof visibleSettings>[1],
  ) => visibleSettings(fields, values).map(({ key }) => key);

  it("shows a field without a rule, and one whose rule holds", () => {
    const fields = [
      field("engine"),
      field("pitch", { key: "engine", is: ["nano"] }),
      field("host", { key: "engine", is: ["large", "remote"] }),
    ];
    expect(keys(fields, { engine: "nano" })).toEqual(["engine", "pitch"]);
    expect(keys(fields, { engine: "remote" })).toEqual(["engine", "host"]);
    expect(keys(fields, { engine: "other" })).toEqual(["engine"]);
    expect(keys(fields, {})).toEqual(["engine"]);
  });

  it("hides what a hidden field controls", () => {
    const fields = [
      field("engine"),
      field("mode", { key: "engine", is: ["remote"] }),
      field("host", { key: "mode", is: ["own"] }),
    ];
    // "mode" still holds "own", as the operator left it.
    expect(keys(fields, { engine: "remote", mode: "own" })).toEqual([
      "engine",
      "mode",
      "host",
    ]);
    expect(keys(fields, { engine: "nano", mode: "own" })).toEqual(["engine"]);
  });

  it("reads each value as the form shows it", () => {
    const plugin = samplePlugin({
      contributions: {
        ...samplePlugin().contributions,
        settings: [
          { key: "auto", label: "Auto", type: "boolean" },
          { key: "speed", label: "Speed", type: "number", default: 2 },
          { key: "name", label: "Name", type: "string", default: "a" },
          {
            ...field("why", { key: "auto", is: [false] }),
          },
        ],
      },
      settingsValues: { name: "b" },
    });
    const values = settingValues(plugin);
    expect(values).toEqual({
      auto: false,
      speed: 2,
      name: "b",
      why: undefined,
    });
    expect(keys(plugin.contributions.settings, values)).toContain("why");
  });
});

describe("commandNeedsChat", () => {
  const command = (
    requiresChatOn?: PluginCommandDescriptor["requiresChatOn"],
  ): PluginCommandDescriptor => ({
    id: "bind",
    label: "Bind",
    requiresChatOn,
    fields: [
      {
        key: "to",
        label: "To",
        type: "select",
        default: "here",
        options: [
          { value: "here", label: "Here" },
          { value: "rest", label: "Rest" },
        ],
      },
      { key: "count", label: "Count", type: "number" },
      { key: "name", label: "Name", type: "string" },
    ],
  });

  it("follows the form as the host will read it", () => {
    expect(commandNeedsChat(command(), {})).toBe(false);
    expect(commandNeedsChat(command(true), {})).toBe(true);
    const here = command({ key: "to", is: ["here"] });
    expect(commandNeedsChat(here, { to: "here" })).toBe(true);
    expect(commandNeedsChat(here, { to: "rest" })).toBe(false);
    // A field left empty counts as its default, and else as "".
    expect(commandNeedsChat(here, {})).toBe(true);
    const unnamed = command({ key: "name", is: [""] });
    expect(commandNeedsChat(unnamed, { name: "  " })).toBe(true);
    expect(commandNeedsChat(unnamed, { name: "Mira" })).toBe(false);
    // A number is typed as text and sent as a number.
    const three = command({ key: "count", is: [3] });
    expect(commandNeedsChat(three, { count: "3" })).toBe(true);
    expect(commandNeedsChat(three, { count: "4" })).toBe(false);
  });
});

describe("grouped", () => {
  it("lists entries without a heading first, the rest as they appear", () => {
    const entries = [
      { id: 1, group: "B" },
      { id: 2 },
      { id: 3, group: "A" },
      { id: 4, group: "B " },
      { id: 5, group: " " },
    ];
    expect(
      grouped(entries).map(({ name, entries: found }) => [
        name,
        found.map(({ id }) => id),
      ]),
    ).toEqual([
      [null, [2, 5]],
      ["B", [1, 4]],
      ["A", [3]],
    ]);
  });
});
