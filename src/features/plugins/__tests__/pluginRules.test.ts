import { describe, expect, it } from "vitest";
import type {
  PluginCommandDescriptor,
  PluginCommandField,
  PluginSettingField,
} from "../api/plugins";
import { commandArgs, initialValues } from "../lib/commandForm";
import {
  commandNeedsChat,
  grouped,
  settingValues,
  shouldAutoCollapseGroup,
  visibleSettings,
  visibleStandaloneCommands,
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

describe("visibleStandaloneCommands", () => {
  const cmd = (
    id: string,
    extra: Partial<PluginCommandDescriptor> = {},
  ): PluginCommandDescriptor => ({
    id,
    label: id,
    ...extra,
  });

  it("hides hidden:true and every command owned by settings, command options, collections, sidebarViews, and sidebarItemSections", () => {
    const contributions = {
      ...samplePlugin().contributions,
      settings: [
        {
          key: "mode",
          label: "Mode",
          type: "select" as const,
          setupCommand: "set-setup",
          previewCommand: "set-preview",
          previewArg: "mode",
          options: [{ value: "a", label: "A", playable: true }],
        },
        {
          key: "preset",
          label: "Preset",
          type: "select" as const,
          optionsCommand: "set-opts",
          saveCommand: "set-save",
          saveArgKey: "id",
          previewCommand: "set-listed-preview",
          previewArg: "id",
        },
      ],
      collections: [
        {
          id: "items",
          label: "Items",
          singularLabel: "Item",
          itemArg: "item",
          listCommand: "col-list",
          createCommand: "col-create",
          deleteCommand: "col-delete",
          actions: [{ id: "rename", label: "Rename", command: "col-action" }],
          children: {
            label: "Parts",
            singularLabel: "Part",
            listCommand: "child-list",
            parentArg: "item",
            createCommand: "child-create",
            deleteCommand: "child-delete",
            deleteArg: "part",
            previewCommand: "child-preview",
            previewArg: "part",
          },
        },
      ],
      sidebarViews: [
        {
          id: "shelf",
          label: "Shelf",
          listCommand: "sv-list",
          createCommand: "sv-create",
          detailCommand: "sv-detail",
          avatarCommand: "sv-avatar",
          primaryCommand: "sv-primary",
          deleteCommand: "sv-delete",
          startChatCommand: "sv-start",
        },
      ],
      sidebarItemSections: [
        {
          id: "sec",
          title: "Section",
          commands: ["sec-legacy"],
          detailCommand: "sec-detail",
          binding: {
            label: "Bind",
            optionsCommand: "sec-bind-opts",
            valueKey: "v",
            saveCommand: "sec-bind-save",
            saveArgKey: "v",
          },
          quickActions: [{ command: "sec-quick", label: "Quick" }],
        },
      ],
      commands: [
        cmd("explicit-hidden", { hidden: true }),
        cmd("set-setup"),
        cmd("set-opts"),
        cmd("set-save"),
        cmd("set-preview"),
        cmd("set-listed-preview"),
        cmd("cmd-field-opts"),
        cmd("col-list"),
        cmd("col-create"),
        cmd("col-delete"),
        cmd("col-action"),
        cmd("child-list"),
        cmd("child-create"),
        cmd("child-delete"),
        cmd("child-preview"),
        cmd("sv-list"),
        cmd("sv-create"),
        cmd("sv-detail"),
        cmd("sv-avatar"),
        cmd("sv-primary"),
        cmd("sv-delete"),
        cmd("sv-start"),
        cmd("sec-detail"),
        cmd("sec-bind-opts"),
        cmd("sec-bind-save"),
        cmd("sec-quick"),
        cmd("sec-legacy"),
        cmd("diagnostic-check", {
          inlineResult: true,
          fields: [
            {
              key: "target",
              label: "Target",
              type: "select",
              optionsCommand: "cmd-field-opts",
            },
          ],
        }),
      ],
    };

    expect(
      visibleStandaloneCommands(contributions).map((item) => item.id),
    ).toEqual(["sec-legacy", "diagnostic-check"]);
  });
});

describe("shouldAutoCollapseGroup", () => {
  const bools = (count: number): PluginSettingField[] =>
    Array.from({ length: count }, (_, index) => ({
      key: `flag-${index}`,
      label: `Flag ${index}`,
      type: "boolean" as const,
    }));

  it("auto-collapses groups with >= 8 visible boolean-only fields unless opted out", () => {
    expect(shouldAutoCollapseGroup(bools(8))).toBe(true);
    expect(shouldAutoCollapseGroup(bools(12), { collapsible: true })).toBe(
      true,
    );
    expect(shouldAutoCollapseGroup(bools(8), { defaultOpen: false })).toBe(
      true,
    );
  });

  it("does not auto-collapse groups below threshold, mixed types, or with collapsible: false", () => {
    expect(shouldAutoCollapseGroup(bools(7))).toBe(false);
    expect(shouldAutoCollapseGroup([...bools(8), field("note")])).toBe(false);
    expect(shouldAutoCollapseGroup(bools(10), { collapsible: false })).toBe(
      false,
    );
  });
});

describe("commandForm dynamic selects", () => {
  const dynamicOptional: PluginCommandField = {
    key: "target",
    label: "Target",
    type: "select",
    optionsCommand: "list-targets",
  };
  const dynamicAllowEmpty: PluginCommandField = {
    key: "cleared",
    label: "Cleared",
    type: "select",
    optionsCommand: "list-targets",
    allowEmpty: true,
  };
  const dynamicRequired: PluginCommandField = {
    key: "owner",
    label: "Owner",
    type: "select",
    optionsCommand: "list-targets",
    required: true,
  };

  it("seeds valid dynamic select values and rejects malformed seeds", () => {
    expect(
      initialValues([dynamicOptional, dynamicAllowEmpty], {
        target: "item-1",
        cleared: "",
      }),
    ).toEqual({ target: "item-1", cleared: "" });

    // Negative controls: control chars, overlong string, and empty when allowEmpty is false
    expect(initialValues([dynamicOptional], { target: "bad\u0007id" })).toEqual(
      { target: undefined },
    );
    expect(
      initialValues([dynamicOptional], { target: "x".repeat(201) }),
    ).toEqual({ target: undefined });
    expect(initialValues([dynamicOptional], { target: "" })).toEqual({
      target: undefined,
    });
  });

  it("guards missing options array on a malformed static select", () => {
    const brokenStatic = {
      key: "choice",
      label: "Choice",
      type: "select",
    } as unknown as PluginCommandField;
    expect(initialValues([brokenStatic], { choice: "a" })).toEqual({
      choice: undefined,
    });
  });

  it("omits unfilled optional dynamic selects from args and honors allowEmpty and required", () => {
    // Unfilled optional dynamic field is omitted rather than sent as ""
    expect(commandArgs([dynamicOptional], { target: "" })).toEqual({
      ok: true,
    });
    expect(commandArgs([dynamicOptional], { target: undefined })).toEqual({
      ok: true,
    });

    // Explicit allowEmpty sends ""
    expect(commandArgs([dynamicAllowEmpty], { cleared: "" })).toEqual({
      ok: true,
      args: { cleared: "" },
    });

    // Valid value passes through
    expect(
      commandArgs([dynamicOptional, dynamicRequired], {
        target: "t-1",
        owner: "o-1",
      }),
    ).toEqual({ ok: true, args: { target: "t-1", owner: "o-1" } });

    // Negative control: required dynamic select left blank fails
    expect(commandArgs([dynamicRequired], { owner: "" })).toEqual({
      ok: false,
      field: dynamicRequired,
      reason: "required",
    });
    expect(commandArgs([dynamicRequired], { owner: "   " })).toEqual({
      ok: false,
      field: dynamicRequired,
      reason: "required",
    });
  });
});
