import { useState } from "react";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { IconX } from "@tabler/icons-react";
import { listProviderAccounts } from "@/features/providers/api/providerAccounts";
import { accountIsSignedOut } from "@/features/providers/lib/providerAccountStatus";
import { useProviderAccountsStore } from "@/features/providers/stores/providerAccountsStore";
import { providerDisplayName } from "@/features/providers/providerCatalog";
import { useProviderCatalogStore } from "@/features/providers/stores/providerCatalogStore";
import { Button } from "@/shared/ui/button";
import { Card } from "@/shared/ui/card";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog";
import { Input } from "@/shared/ui/input";
import {
  benchmarkApi,
  benchmarkErrorMessage,
  isRefusal,
} from "../api/benchmarks";
import { benchmarkKeys } from "../hooks/useBenchmarks";
import {
  EXECUTION_PROFILES,
  executionProfileOf,
  inventoryKey,
  resolveCatchUpConfiguration,
} from "../lib/benchmarkCatchUp";
import { configurationLabel } from "../lib/benchmarkDraft";
import { explicitEfforts, preselectedEffort } from "../lib/benchmarkEffort";
import {
  hasOptionalPanel,
  plannedTurns,
  validExecutionCount,
  usePreviewGuard,
  REQUIRED_REPETITIONS,
} from "../lib/benchmarkPlan";
import { currentVersions } from "../lib/benchmarkReleases";
import { runTimeLimitSeconds } from "../stores/benchmarkSettingsStore";
import type {
  BenchmarkDefinitionSummary,
  Configuration,
  InventoryModel,
  RunRequest,
} from "../types";
import {
  BenchmarkAlert,
  BenchmarkEmpty,
  DeclaredJudges,
  Field,
  SectionHeading,
  SelectField,
} from "./BenchmarkPrimitives";
import { SandboxSetupPrompt } from "./BenchmarkSandboxSetup";
import { SandboxSignInPrompt } from "./BenchmarkSandboxSignIn";
import { BenchmarkTestPicker } from "./BenchmarkTestPicker";

/** The effort field's one value for a model without an effort control. */
const NO_EFFORT = "no-effort-setting";

/** One model choice, with the runtime entries its tests may need. */
function modelChoices(inventory: InventoryModel[]) {
  const grouped = new Map<string, InventoryModel[]>();
  for (const entry of inventory) {
    const key = inventoryKey(entry.configuration);
    const group = grouped.get(key) ?? [];
    group.push(entry);
    grouped.set(key, group);
  }
  return [...grouped].map(([key, entries]) => ({
    key,
    ...(entries.find(
      (entry) => entry.configuration.executionProfile === "native_text",
    ) ?? entries[0]),
    efforts: [...new Set(entries.flatMap((entry) => entry.efforts))],
    supportsFastMode: entries.some((entry) => entry.supportsFastMode),
    available: entries.some((entry) => entry.available),
  }));
}

export function BenchmarkRunDialog({
  definitions,
  selectedVersionIds = [],
  previewOnly = false,
  onClose,
  onStarted,
}: {
  definitions: BenchmarkDefinitionSummary[];
  selectedVersionIds?: string[];
  previewOnly?: boolean;
  onClose: () => void;
  onStarted: (id: string) => void;
}) {
  const { t } = useTranslation("benchmarks");
  const client = useQueryClient();
  const providers = useProviderCatalogStore((state) => state.entries);
  const accounts = useQuery({
    queryKey: ["benchmark-run-accounts"],
    queryFn: listProviderAccounts,
  });
  const capabilities = useQuery({
    queryKey: [...benchmarkKeys, "capabilities"],
    queryFn: benchmarkApi.getCapabilities,
  });
  const [providerId, setProviderId] = useState("");
  const [accountId, setAccountId] = useState("none");
  const [modelKey, setModelKey] = useState("none");
  // An explicit level the selected model lists; null until one is chosen,
  // and for a model without an effort control.
  const [effort, setEffort] = useState<string | null>(null);
  const [selected, setVersions] = useState(selectedVersionIds);
  const [savedSelections, setSelections] = useState<
    (Configuration & { unlisted?: true })[]
  >([]);
  const [repetitions, setRepetitions] = useState(REQUIRED_REPETITIONS);
  const published = currentVersions(definitions);
  // A publication invalidates an old selection instead of silently running
  // different test content under an already checked plan.
  const chosenVersions = published.filter((version) =>
    selected.includes(version.id),
  );
  const versions = chosenVersions.map((version) => version.id);
  // The run's limit only stops a turn that never ends (Settings).
  const timeoutSeconds = runTimeLimitSeconds(chosenVersions);
  // Follow the selected plan until the operator sets an explicit ceiling.
  const [executionLimit, setMaxExecutions] = useState<number | null>(null);
  const [requestKey, setRequestKey] = useState(() => crypto.randomUUID());
  const [frozen, setFrozen] = useState(false);
  const offersPanel = chosenVersions.some(hasOptionalPanel);
  // What the plan check refused, for the settings it checked; a change
  // clears it, and Start checks the plan again.
  const [refusal, setRefusal] = useState<{
    signature: string;
    issues: string[];
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [renewingPolicy, setRenewingPolicy] = useState(false);
  const statuses = useProviderAccountsStore((state) => state.statuses);
  // Managed accounts that can run a test (a signed-out one is not offered),
  // and for a provider whose CLI keeps its own sign-in the fixed identity
  // that names it.
  const managedAccounts = (id: string) =>
    accounts.data?.accounts.filter(
      (entry) =>
        entry.providerId === id &&
        entry.enabled &&
        !accountIsSignedOut(statuses[entry.id]) &&
        entry.id !== cliAccount(id),
    ) ?? [];
  const cliAccount = (id: string) =>
    capabilities.data?.find(
      (entry) => entry.providerId === id && entry.cliAccountId,
    )?.cliAccountId ?? null;
  const providerCliAccount = cliAccount(providerId);
  // A provider whose only sign-in is its CLI's has nothing else to choose,
  // so that sign-in is selected whenever its capability arrives.
  const onlyCliAccount =
    managedAccounts(providerId).length === 0 ? providerCliAccount : null;
  const selectedAccount =
    accountId === "none" ? (onlyCliAccount ?? accountId) : accountId;
  const inventory = useQuery({
    queryKey: [...benchmarkKeys, "inventory", providerId, selectedAccount],
    queryFn: () =>
      benchmarkApi.getInventory(
        providerId,
        selectedAccount === "none" ? null : selectedAccount,
      ),
    // Without capabilities the account a provider signs in with is unknown.
    enabled: Boolean(providerId) && !capabilities.isPending,
    staleTime: 30_000,
  });
  const inventoryFailure = inventory.error
    ? benchmarkErrorMessage(inventory.error)
    : (inventory.data?.find(
        (entry) =>
          !entry.available && entry.reason?.includes("Linux text policy proof"),
      )?.reason ?? null);
  const policyCheckMissing = inventoryFailure?.includes(
    "Linux text policy proof",
  );
  const models = modelChoices(
    inventory.error
      ? []
      : (inventory.data ?? []).filter(
          ({ configuration }) =>
            configuration.providerId === providerId &&
            configuration.accountId ===
              (selectedAccount === "none" ? null : selectedAccount),
        ),
  );
  const model = models.find((entry) => entry.key === modelKey);
  // Even if a later refresh lists it again, ask for a fresh choice.
  if (
    modelKey !== "none" &&
    modelKey !== "missing" &&
    inventory.isSuccess &&
    !model
  ) {
    setModelKey("missing");
    setEffort(null);
  }
  // The CLI's "default" names no level, so it is never offered: a model that
  // lists levels runs at one of them, and only a model without an effort
  // control runs with the effort unset.
  const modelEfforts = model ? explicitEfforts(model.efforts) : [];
  const effortChosen =
    (modelEfforts.length === 0 && effort === null) ||
    (effort !== null && modelEfforts.includes(effort));
  const selection: Configuration | null =
    model?.available && effortChosen
      ? {
          ...model.configuration,
          id: JSON.stringify([modelKey, effort]),
          effort,
          fastMode: model.supportsFastMode ? false : null,
        }
      : null;
  // A saved choice keeps its identity and effort. Resolve its pins from
  // the same live account listing even after the picker changes accounts.
  const selections =
    selection && !savedSelections.some((entry) => entry.id === selection.id)
      ? [...savedSelections, selection]
      : savedSelections;
  const savedAccounts = [
    ...new Map(
      savedSelections.map((entry) => [
        JSON.stringify([entry.providerId, entry.accountId]),
        entry,
      ]),
    ).values(),
  ];
  const listings = useQueries({
    queries: savedAccounts.map((entry) => ({
      queryKey: [
        ...benchmarkKeys,
        "inventory",
        entry.providerId,
        entry.accountId ?? "none",
      ],
      queryFn: () =>
        benchmarkApi.getInventory(entry.providerId, entry.accountId),
      staleTime: 30_000,
    })),
  });
  // Every selected model owes every selected test. Resolve each needed
  // runtime as the model's own Run dialog does; never drop unavailable cases.
  const profiles = EXECUTION_PROFILES.filter((profile) =>
    chosenVersions.some(
      (version) => executionProfileOf(version.manifest) === profile,
    ),
  );
  const configurations: Configuration[] = [];
  let routingIssue: string | null =
    modelKey !== "none" && !selection ? t("run.chooseAgain") : null;
  for (const entry of selections) {
    if ("unlisted" in entry) {
      routingIssue = t("run.chooseAgain");
      continue;
    }
    const listing =
      entry === selection
        ? inventory
        : listings[
            savedAccounts.findIndex(
              (account) =>
                account.providerId === entry.providerId &&
                account.accountId === entry.accountId,
            )
          ];
    if (listing.error || !listing.data) {
      routingIssue ??= listing.error
        ? benchmarkErrorMessage(listing.error)
        : t("loading");
      continue;
    }
    // An inventory removal invalidates saved choices too. A later listing
    // cannot revive the choice without the operator adding it again.
    if (
      entry !== selection &&
      !listing.data.some(
        (model) => inventoryKey(model.configuration) === inventoryKey(entry),
      )
    ) {
      setSelections((saved) =>
        saved.map((item) =>
          item.id === entry.id ? { ...item, unlisted: true } : item,
        ),
      );
      continue;
    }
    for (const executionProfile of profiles) {
      const resolved = resolveCatchUpConfiguration(
        { ...entry, executionProfile },
        listing.data,
      );
      if ("configuration" in resolved) {
        configurations.push(resolved.configuration);
      } else {
        routingIssue ??= t("run.unavailableTests", {
          model: configurationLabel(entry),
          reason:
            resolved.issue === "unavailable" && resolved.reason
              ? resolved.reason
              : t(
                  resolved.issue === "changed"
                    ? "run.settingsUnavailable"
                    : resolved.issue === "variantMissing"
                      ? "run.contextUnavailable"
                      : "run.runtimeUnavailable",
                ),
        });
      }
    }
  }
  const count = plannedTurns(chosenVersions, selections.length, repetitions);
  const maxExecutions =
    executionLimit ?? (Number.isNaN(count) ? 1 : Math.max(1, count));
  function checkPlan() {
    if (modelKey !== "none" && !model) return t("run.chooseAgain");
    if (!selections.length) return t("run.noConfigurations");
    if (!versions.length) return t("run.noTests");
    if (!Number.isInteger(repetitions) || repetitions < 1 || repetitions > 100)
      return t("run.invalidRepetitions");
    if (routingIssue) return routingIssue;
    if (Number.isNaN(count)) return t("run.invalidPlan");
    if (!validExecutionCount(maxExecutions) || maxExecutions < 1)
      return t("run.invalidLimit");
    if (count > maxExecutions)
      return t("run.overBudget", { count, limit: maxExecutions });
    return null;
  }
  const planIssue = checkPlan();
  const request: RunRequest = {
    requestKey,
    versionIds: versions,
    configurations,
    repetitions,
    timeoutSeconds,
    maxExecutions,
    preview: previewOnly,
    ...(offersPanel && frozen ? { judgePolicy: "frozen_when_declared" } : {}),
  };
  const signature = JSON.stringify([
    request,
    chosenVersions.map((v) => v.contentHash),
    planIssue,
  ]);
  const guardPreview = usePreviewGuard(signature);
  const refused = refusal?.signature === signature ? refusal.issues : null;
  const supported = new Set(
    capabilities.data
      ?.filter((entry) => entry.supported)
      .map((entry) => entry.providerId) ?? [],
  );
  const providerOptions = [
    ...new Set([
      ...(capabilities.data
        ?.map((entry) => entry.providerId)
        .filter((id) => id !== "*") ?? []),
      ...providers.map((entry) => entry.id),
    ]),
  ].map((id) => ({
    value: id,
    label: supported.has(id)
      ? providerDisplayName(id)
      : t("run.unsupportedProvider", { provider: providerDisplayName(id) }),
  }));
  const operate = async (action: () => Promise<void>) => {
    setError(null);
    setBusy(true);
    try {
      await action();
    } catch (failure) {
      setError(benchmarkErrorMessage(failure));
    } finally {
      setBusy(false);
    }
  };
  const addConfiguration = () => {
    if (!selection) return;
    setSelections(selections);
    setModelKey("none");
    setEffort(null);
  };
  const refreshInventory = async () => {
    await client.fetchQuery({
      queryKey: [...benchmarkKeys, "inventory", providerId, selectedAccount],
      queryFn: () =>
        benchmarkApi.getInventory(
          providerId,
          selectedAccount === "none" ? null : selectedAccount,
          true,
        ),
      staleTime: 0,
    });
  };
  const renewPolicy = () =>
    operate(async () => {
      setRenewingPolicy(true);
      try {
        await benchmarkApi.renewPolicyCheck(providerId);
        await client.invalidateQueries({
          queryKey: [...benchmarkKeys, "inventory", providerId],
          refetchType: "none",
        });
        await refreshInventory();
      } finally {
        setRenewingPolicy(false);
      }
    });
  const budgetField = (
    key: "repetitions" | "maxExecutions",
    value: number,
    set: (value: number) => void,
  ) => (
    <Field key={key} label={t(`fields.${key}`)}>
      {(id) => (
        <Input
          id={id}
          type="number"
          min={1}
          disabled={busy || (previewOnly && key === "repetitions")}
          value={value}
          onChange={(event) => set(Number(event.target.value))}
        />
      )}
    </Field>
  );
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogContent size="xl">
        <DialogHeader>
          <DialogTitle>{t("run.title")}</DialogTitle>
          <DialogDescription>
            {previewOnly ? t("run.preview") : t("run.description")}
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4">
          {error ? <BenchmarkAlert>{error}</BenchmarkAlert> : null}
          <Card className="gap-3 p-4">
            <SectionHeading title={t("run.configurations")} />
            <div className="grid gap-3 md:grid-cols-2">
              <Field label={t("fields.provider")}>
                {(id) => (
                  <SelectField
                    id={id}
                    value={providerId || "none"}
                    disabled={busy}
                    onChange={(value) => {
                      setProviderId(value === "none" ? "" : value);
                      setAccountId("none");
                      setModelKey("none");
                      setEffort(null);
                    }}
                    options={[
                      { value: "none", label: t("run.chooseProvider") },
                      ...providerOptions,
                    ]}
                  />
                )}
              </Field>
              <Field label={t("fields.account")}>
                {(id) => (
                  <SelectField
                    id={id}
                    value={selectedAccount}
                    disabled={busy}
                    onChange={(value) => {
                      setAccountId(value);
                      setEffort(null);
                      setModelKey("none");
                    }}
                    options={[
                      // An inventory without an account is refused; a
                      // provider with only its CLI sign-in never offers it.
                      ...(onlyCliAccount
                        ? []
                        : [{ value: "none", label: t("run.noAccount") }]),
                      ...managedAccounts(providerId).map((entry) => ({
                        value: entry.id,
                        label: entry.label,
                      })),
                      ...(providerCliAccount
                        ? [
                            {
                              value: providerCliAccount,
                              label: t("run.cliLogin"),
                            },
                          ]
                        : []),
                    ]}
                  />
                )}
              </Field>
              {providerId ? (
                <Field label={t("fields.model")}>
                  {(id) => (
                    <SelectField
                      id={id}
                      value={model?.key ?? "none"}
                      disabled={busy}
                      onChange={(value) => {
                        setModelKey(value);
                        const chosen = models.find(
                          (entry) => entry.key === value,
                        );
                        setEffort(
                          chosen ? preselectedEffort(chosen.efforts) : null,
                        );
                      }}
                      options={[
                        { value: "none", label: t("run.chooseModel") },
                        ...models.map((entry) => ({
                          value: entry.key,
                          label: entry.name,
                        })),
                      ]}
                    />
                  )}
                </Field>
              ) : null}
              {model ? (
                <Field label={t("fields.effort")}>
                  {(id) => (
                    <SelectField
                      id={id}
                      disabled={busy}
                      value={modelEfforts.length ? (effort ?? "") : NO_EFFORT}
                      onChange={(value) =>
                        setEffort(value === NO_EFFORT ? null : value)
                      }
                      options={
                        modelEfforts.length
                          ? modelEfforts.map((value) => ({
                              value,
                              label: value,
                            }))
                          : [{ value: NO_EFFORT, label: t("run.noEffort") }]
                      }
                    />
                  )}
                </Field>
              ) : null}
            </div>
            {providerId && inventory.isPending ? (
              <BenchmarkEmpty title={t("loading")} compact />
            ) : null}
            {inventoryFailure ? (
              <BenchmarkAlert
                tone={
                  policyCheckMissing || isRefusal(inventory.error)
                    ? "warning"
                    : "error"
                }
              >
                <p>
                  {t(
                    policyCheckMissing
                      ? "modelRun.policyCheckMissing"
                      : "modelRun.availabilityFailed",
                  )}
                </p>
                <details>
                  <summary>{t("detail.technical")}</summary>
                  <p>{inventoryFailure}</p>
                </details>
                {policyCheckMissing ? (
                  <p>{t("modelRun.policyCheckHelp")}</p>
                ) : isRefusal(inventory.error) ? null : (
                  <>
                    <SandboxSetupPrompt
                      providerId={providerId || null}
                      onReady={() => void inventory.refetch()}
                    />
                    {/* Or a ready sandbox lacks the account's own sign-in. */}
                    {providerId && selectedAccount !== "none" ? (
                      <SandboxSignInPrompt
                        providerId={providerId}
                        accountId={selectedAccount}
                        onSignedIn={() => void inventory.refetch()}
                      />
                    ) : null}
                  </>
                )}
                <Button
                  type="button"
                  variant="alert"
                  size="xs"
                  disabled={inventory.isFetching || busy}
                  onClick={() =>
                    void (policyCheckMissing
                      ? renewPolicy()
                      : operate(refreshInventory))
                  }
                >
                  {t(
                    renewingPolicy
                      ? "modelRun.policyCheckRenewing"
                      : policyCheckMissing
                        ? "modelRun.policyCheckRenew"
                        : inventory.isFetching
                          ? "modelRun.readinessChecking"
                          : "modelRun.readinessRetry",
                  )}
                </Button>
              </BenchmarkAlert>
            ) : null}
            {model && !model.available ? (
              <p className="text-xs text-muted-foreground">
                {model.reason ?? t("states.unsupported")}
              </p>
            ) : null}
            {model && !previewOnly ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busy || !selection}
                onClick={addConfiguration}
              >
                {t("run.addConfiguration")}
              </Button>
            ) : null}
            {selections.length === 0 && providerId ? (
              <p className="text-xs text-muted-foreground">
                {t("run.noConfigurations")}
              </p>
            ) : selections.length > 0 ? (
              <ul className="divide-y divide-border">
                {selections.map((entry) => {
                  return (
                    <li
                      key={entry.id}
                      className="flex items-center justify-between gap-2 py-1.5 text-sm"
                    >
                      <span className="min-w-0 truncate">
                        {configurationLabel(entry)}
                        {"unlisted" in entry
                          ? ` (${t("states.unavailable")})`
                          : null}
                      </span>
                      <Button
                        type="button"
                        size="icon-xs"
                        variant="ghost"
                        disabled={busy}
                        aria-label={t("actions.remove")}
                        onClick={() => {
                          setSelections((previous) =>
                            previous.filter((item) => item.id !== entry.id),
                          );
                          if (selection?.id === entry.id) setModelKey("none");
                        }}
                      >
                        <IconX />
                      </Button>
                    </li>
                  );
                })}
              </ul>
            ) : null}
          </Card>
          <Card className="gap-3 p-4">
            <SectionHeading title={t("run.budgetTitle")} />
            <div className="grid grid-cols-2 gap-3">
              {budgetField("repetitions", repetitions, setRepetitions)}
              {budgetField("maxExecutions", maxExecutions, setMaxExecutions)}
            </div>
            {Number.isFinite(count) ? (
              <p className="text-sm">{t("run.executionCount", { count })}</p>
            ) : null}
            {offersPanel ? (
              <DeclaredJudges
                checked={frozen}
                disabled={busy}
                onChange={(checked) => {
                  setFrozen(checked);
                  setRequestKey(crypto.randomUUID());
                  setError(null);
                }}
              />
            ) : null}
            {refused ? (
              <BenchmarkAlert tone="warning">
                {refused.join("\n")}
              </BenchmarkAlert>
            ) : null}
          </Card>
          <Card className="gap-3 p-4">
            <div className="flex items-center justify-between gap-3">
              <SectionHeading title={t("run.tests")} />
              <span className="text-xs text-muted-foreground">
                {t("modelRun.selected", {
                  selected: chosenVersions.length,
                  total: published.length,
                })}
              </span>
            </div>
            <BenchmarkTestPicker
              versions={published}
              selectedIds={versions}
              disabled={previewOnly || busy}
              onChange={setVersions}
            />
          </Card>
        </DialogBody>
        <DialogFooter>
          {planIssue ? (
            <p
              role="status"
              className="text-xs text-muted-foreground sm:mr-auto"
            >
              {planIssue}
            </p>
          ) : null}
          <Button
            type="button"
            variant="ghost"
            flush
            className="sm:mr-auto"
            disabled={busy}
            onClick={onClose}
          >
            {t("actions.close")}
          </Button>
          <Button
            type="button"
            variant="primary"
            disabled={busy || count === 0 || planIssue !== null}
            onClick={() =>
              void operate(async () => {
                // The plan is checked first, as on the model's page: a
                // refusal names its reasons and starts nothing.
                const current = guardPreview();
                const check = await benchmarkApi.previewRun(request);
                if (
                  !current() ||
                  request.timeoutSeconds !==
                    runTimeLimitSeconds(chosenVersions) ||
                  (check.valid && check.executionCount > count)
                ) {
                  setError(t("run.planChanged"));
                  return;
                }
                if (!check.valid) {
                  setRefusal({ signature, issues: check.issues });
                  return;
                }
                setRefusal(null);
                const run = await benchmarkApi.startRun(request);
                await client.invalidateQueries({ queryKey: benchmarkKeys });
                onStarted(run.id);
              })
            }
          >
            {t("run.start")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
