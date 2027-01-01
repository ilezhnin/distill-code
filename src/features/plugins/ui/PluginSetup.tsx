import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/shared/ui/button";
import { Progress } from "@/shared/ui/progress";
import type {
  PluginInfo,
  PluginSettingField,
  PluginSettingValue,
} from "../api/plugins";
import { requestSetup, setupKey, setupOwner } from "../stores/pluginSetup";
import { currentSetup, usePluginStore } from "../stores/pluginStore";

export function usePluginSetup(
  plugin: PluginInfo,
  field: PluginSettingField,
  value?: PluginSettingValue,
) {
  const select =
    field.type === "select" && field.setupCommand !== undefined ? field : null;
  const owner = select && setupOwner(plugin, select);
  const slot = select ? setupKey(plugin, select) : "";
  const stored = usePluginStore((state) =>
    select ? state.setups[slot] : undefined,
  );
  const shared = stored && currentSetup(stored, plugin) ? stored : undefined;
  const setup = shared?.key === field.key ? shared : undefined;
  const saved = typeof value === "string" ? value : undefined;
  useEffect(() => {
    if (
      !select ||
      owner !== select ||
      !saved ||
      shared ||
      plugin.status !== "enabled"
    )
      return;
    const current = usePluginStore.getState().setups[slot];
    if (!current || !currentSetup(current, plugin))
      requestSetup(plugin, select, saved);
  }, [select, owner, saved, shared, slot, plugin]);

  if (!select || !owner || plugin.status !== "enabled") return null;
  const target = setup?.value ?? saved;
  const result = setup?.result;
  const pending = target !== saved;
  // One selection is prepared at a time. Choosing here now would drop the
  // parent's, and with it the reason this field is shown.
  const waitsFor =
    owner !== select &&
    shared?.key === owner.key &&
    shared.value !== (plugin.settingsValues[owner.key] ?? owner.default)
      ? owner.label
      : undefined;
  const busy =
    waitsFor !== undefined ||
    shared?.result.state === "preparing" ||
    shared?.result.state === "starting" ||
    shared?.result.state === "cancelling" ||
    shared?.result.state === "saving";
  return {
    busy,
    pending,
    waitsFor,
    /** What the picker shows: the choice being prepared, or the kept one. */
    target,
    result,
    label:
      select.options.find((option) => option.value === target)?.label ??
      field.label,
    choose: (next: string) => requestSetup(plugin, select, next),
    start: () => target && requestSetup(plugin, select, target, "start", setup),
    cancel: () =>
      target && requestSetup(plugin, select, target, "cancel", setup),
    review: () => target && requestSetup(plugin, select, target, "review"),
    dismiss: () => {
      const original = plugin.settingsValues[owner.key] ?? owner.default;
      if (pending && typeof original === "string")
        requestSetup(plugin, owner, original);
      else if (target) requestSetup(plugin, select, target, "defer");
    },
  };
}

export function PluginSetup({
  label: name,
  waitsFor,
  result,
  pending,
  start,
  cancel,
  review,
  dismiss,
}: NonNullable<ReturnType<typeof usePluginSetup>>) {
  const { t, i18n } = useTranslation("plugins");
  if (waitsFor !== undefined) {
    return (
      <p role="status" className="text-xs text-muted-foreground">
        {t("setup.waitsFor", { name: waitsFor })}
      </p>
    );
  }
  if (!result) return null;
  const actions = (label: string, onClick: () => void, canDismiss = false) => (
    <div className="flex flex-wrap gap-2">
      <Button type="button" size="sm" variant="outline" onClick={onClick}>
        {label}
      </Button>
      {canDismiss && (
        <Button type="button" size="sm" variant="ghost" onClick={dismiss}>
          {t("setup.later")}
        </Button>
      )}
    </div>
  );

  const content = () => {
    switch (result.state) {
      case "installed": {
        const bytes = result.downloadBytes;
        const unit =
          bytes >= 1e9
            ? "gigabyte"
            : bytes >= 1e6
              ? "megabyte"
              : bytes >= 1e3
                ? "kilobyte"
                : "byte";
        const size = new Intl.NumberFormat(i18n.resolvedLanguage, {
          style: "unit",
          unit,
          maximumSignificantDigits: 3,
        }).format(
          bytes /
            { gigabyte: 1e9, megabyte: 1e6, kilobyte: 1e3, byte: 1 }[unit],
        );
        return (
          <>
            <p role="status">{t("setup.installed", { name })}</p>
            <p>{t("setup.download", { size })}</p>
            <p>{t("setup.hardware", { requirements: result.requirements })}</p>
            <p className="whitespace-pre-wrap">
              {t("setup.terms", { terms: result.terms })}
            </p>
            {actions(t("setup.accept"), start, true)}
          </>
        );
      }
      case "preparing":
        return (
          <>
            <p role="status">
              {t("setup.preparing", { name })}{" "}
              {[
                t(`setup.stage.${result.downloadKind ?? result.stage}`),
                result.fileIndex !== undefined &&
                  t("setup.file", {
                    index: result.fileIndex,
                    total: result.fileCount,
                  }),
                result.percent !== undefined && `${result.percent}%`,
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
            {result.percent !== undefined && (
              <Progress
                value={result.percent}
                aria-label={t("setup.preparing", { name })}
              />
            )}
            {result.stage !== "cancelling" &&
              actions(t("setup.cancel"), cancel)}
          </>
        );
      case "refused":
      case "failed":
        return (
          <>
            <p role="alert" className="text-destructive">
              {t("setup.failed", { name })}{" "}
              {result.state === "failed" && result.stage && (
                <span className="block">
                  {t(`setup.stage.${result.downloadKind ?? result.stage}`)}
                </span>
              )}
              {result.state === "refused"
                ? result.message
                : result.reason === "unavailable" && result.stage
                  ? t(`setup.unavailable.${result.stage}`)
                  : t(`setup.reason.${result.reason}`)}
            </p>
            {actions(t("page.retry"), review, pending)}
          </>
        );
      case "deferred":
        return (
          <>
            <p>{t("setup.installed", { name })}</p>
            {actions(t("setup.review"), review)}
          </>
        );
      default:
        return <p role="status">{t(`setup.${result.state}`, { name })}</p>;
    }
  };
  return (
    <div className="space-y-2 text-xs text-muted-foreground wrap-anywhere">
      {content()}
    </div>
  );
}
