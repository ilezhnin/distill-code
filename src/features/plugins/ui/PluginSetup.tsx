import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/shared/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog";
import { Progress } from "@/shared/ui/progress";
import type {
  PluginInfo,
  PluginSettingField,
  PluginSettingValue,
} from "../api/plugins";
import {
  dropSetup,
  requestSetup,
  setupKey,
  setupOwner,
  type Setup,
} from "../stores/pluginSetup";
import { currentSetup, usePluginStore } from "../stores/pluginStore";

type Offer = Extract<Setup["result"], { state: "installed" }>;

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
  /** The activation whose offer the operator asked to see. */
  const [asked, setAsked] = useState<string>();
  const picker = useRef<HTMLButtonElement>(null);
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
    /** Takes the focus back from the dialog when nothing else can. */
    picker,
    /**
     * The terms to put before the operator. They are shown because of a
     * choice or a press made here, never because the page was opened.
     */
    offer:
      asked !== undefined &&
      asked === plugin.activationId &&
      result?.state === "installed"
        ? result
        : undefined,
    choose: (next: string) => {
      setAsked(next === saved ? undefined : plugin.activationId);
      requestSetup(plugin, select, next);
    },
    start: () => {
      setAsked(undefined);
      if (target) requestSetup(plugin, select, target, "start", setup);
    },
    cancel: () => {
      if (target) requestSetup(plugin, select, target, "cancel", setup);
    },
    review: () => {
      setAsked(plugin.activationId);
      if (target) requestSetup(plugin, select, target, "review");
    },
    dismiss: () => {
      setAsked(undefined);
      if (pending) dropSetup(plugin, select);
    },
  };
}

/** A size in the largest unit it fills, such as `1.25 GB`. */
function formatSize(
  bytes: number,
  locale: string | undefined,
  maximumSignificantDigits: number,
) {
  const unit =
    bytes >= 1e9
      ? "gigabyte"
      : bytes >= 1e6
        ? "megabyte"
        : bytes >= 1e3
          ? "kilobyte"
          : "byte";
  return new Intl.NumberFormat(locale, {
    style: "unit",
    unit,
    maximumSignificantDigits,
  }).format(
    bytes / { gigabyte: 1e9, megabyte: 1e6, kilobyte: 1e3, byte: 1 }[unit],
  );
}

/** What a setup downloads and needs, and the terms it is offered under. */
function PluginSetupDialog({
  name,
  offer,
  onAccept,
  onDismiss,
  onClosed,
}: {
  name: string;
  offer: Offer;
  onAccept: () => void;
  onDismiss: () => void;
  /** Puts the focus where the answer leaves it. */
  onClosed: () => void;
}) {
  const { t, i18n } = useTranslation("plugins");
  const termsId = useId();
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onDismiss();
      }}
    >
      <DialogContent
        size="xl"
        closeLabel={t("commands.close")}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          onClosed();
        }}
      >
        <DialogHeader>
          <DialogTitle>{t("setup.title", { name })}</DialogTitle>
          <DialogDescription>{t("setup.description")}</DialogDescription>
          <dl className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-1.5 text-left text-sm wrap-anywhere">
            <dt className="text-muted-foreground">
              {t("setup.downloadLabel")}
            </dt>
            <dd>
              {t("setup.download", {
                size: formatSize(offer.downloadBytes, i18n.resolvedLanguage, 3),
              })}
            </dd>
            <dt className="text-muted-foreground">
              {t("setup.hardwareLabel")}
            </dt>
            <dd>{offer.requirements}</dd>
          </dl>
        </DialogHeader>
        <DialogBody
          tabIndex={0}
          role="region"
          aria-labelledby={termsId}
          className="space-y-2 border-t border-border/80 pt-4 text-sm select-text wrap-anywhere"
        >
          <h3 id={termsId} className="font-medium">
            {t("setup.terms")}
          </h3>
          <p className="whitespace-pre-wrap">{offer.terms}</p>
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onDismiss}>
            {t("setup.later")}
          </Button>
          <Button type="button" onClick={onAccept}>
            {t("setup.accept")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * How the setup of the shown choice stands, on one line with what can be done
 * about it. Terms are only ever shown in the dialog.
 */
export function PluginSetup({
  label: name,
  waitsFor,
  result,
  pending,
  picker,
  offer,
  start,
  cancel,
  review,
  dismiss,
}: NonNullable<ReturnType<typeof usePluginSetup>>) {
  const { t, i18n } = useTranslation("plugins");
  const block = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  if (waitsFor !== undefined) {
    return (
      <p role="status" className="text-xs text-muted-foreground">
        {t("setup.waitsFor", { name: waitsFor })}
      </p>
    );
  }
  if (!result) return null;

  // What opened the dialog can be gone by now, or locked while work goes on.
  const returnFocus = () => {
    for (const { current } of [opener, picker, block]) {
      current?.focus();
      if (current && document.activeElement === current) return;
    }
  };
  const line = (text: ReactNode, actions?: ReactNode) => (
    <div className="flex min-h-7 flex-wrap items-center gap-x-3 gap-y-2">
      {text}
      {actions ? <div className="flex gap-2">{actions}</div> : null}
    </div>
  );
  const giveUp = pending ? (
    <Button type="button" size="xs" variant="ghost" onClick={dismiss}>
      {t("setup.later")}
    </Button>
  ) : null;

  const content = () => {
    switch (result.state) {
      case "installed":
        return line(
          <p role="status">
            {t("setup.installed", {
              name,
              size: formatSize(result.downloadBytes, i18n.resolvedLanguage, 2),
            })}
          </p>,
          <>
            <Button
              ref={opener}
              type="button"
              size="xs"
              variant="outline"
              aria-haspopup="dialog"
              onClick={review}
            >
              {t("setup.open")}
            </Button>
            {giveUp}
          </>,
        );
      case "preparing":
        return (
          <>
            {line(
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
              </p>,
              result.stage !== "cancelling" && (
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  onClick={cancel}
                >
                  {t("setup.cancel")}
                </Button>
              ),
            )}
            {result.percent !== undefined && (
              <Progress
                value={result.percent}
                aria-label={t("setup.preparing", { name })}
              />
            )}
          </>
        );
      case "refused":
      case "failed":
        return line(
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
          </p>,
          <>
            <Button type="button" size="xs" variant="outline" onClick={review}>
              {t("page.retry")}
            </Button>
            {giveUp}
          </>,
        );
      default:
        return line(
          <p role="status">{t(`setup.${result.state}`, { name })}</p>,
        );
    }
  };
  return (
    <div
      ref={block}
      tabIndex={-1}
      className="space-y-2 rounded-sm text-xs text-muted-foreground wrap-anywhere outline-none focus-visible:ring-1 focus-visible:ring-ring"
    >
      {content()}
      {offer ? (
        <PluginSetupDialog
          name={name}
          offer={offer}
          onAccept={start}
          onDismiss={dismiss}
          onClosed={returnFocus}
        />
      ) : null}
    </div>
  );
}
