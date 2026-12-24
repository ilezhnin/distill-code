import { poolTaskOrder } from "./BenchmarkTaskGrid";
import {
  Fragment,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  IconCoin,
  IconDots,
  IconFileExport,
  IconFileImport,
  IconHistory,
  IconPlayerPlay,
  IconPlus,
  IconRepeat,
  IconRoute,
  IconTag,
} from "@tabler/icons-react";
import type { AppNavigationUpdateOptions } from "@/app/types/appNavigation";
import { ConfirmDialog } from "@/shared/ui/confirm-dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu";
import { PageShell } from "@/shared/ui/page-shell";
import { PageToolbarButton } from "@/shared/ui/page-toolbar-button";
import { benchmarkApi, benchmarkErrorMessage } from "../api/benchmarks";
import {
  benchmarkKeys,
  useBenchmarkDefinitions,
  useBenchmarkRuns,
  useLeaderboard,
  useLeaderboardRow,
} from "../hooks/useBenchmarks";
import type { LeaderboardRow } from "../types";
import type { TaskGridFocusReturn } from "../hooks/useTaskGridWindow";
import type { BenchmarkLocation } from "../lib/benchmarkNavigation";
import { useBenchmarkViewStore } from "../stores/benchmarkViewStore";
import { BenchDevelopmentView } from "./BenchDevelopmentView";
import { BenchmarkCatalogDialog } from "./BenchmarkCatalogDialog";
import { BenchmarkEvidenceView } from "./BenchmarkEvidenceView";
import {
  BenchmarkExportDialog,
  BenchmarkImportDialog,
  BenchmarkSchedulesDialog,
} from "./BenchmarkManagementDialogs";
import { Button } from "@/shared/ui/button";
import { rowKey } from "../lib/benchmarkBoards";
import { modelKey, reportModels } from "../lib/benchmarkModels";
import { BenchmarkActivity } from "./BenchmarkActivity";
import { BenchmarkConfigurationPage } from "./BenchmarkConfigurationPage";
import { DesignBenchView } from "./DesignBenchView";
import {
  BenchmarkAlert,
  BenchmarkEmpty,
  UpdatingNotice,
} from "./BenchmarkPrimitives";
import { BenchmarkRoutingDialog } from "./BenchmarkRoutingDialog";
import { BenchmarkLearningDialog } from "./BenchmarkLearningDialog";
import { WorkflowCampaignDialog } from "./WorkflowCampaignDialog";
import { BenchmarkModelRunDialog } from "./BenchmarkModelRunDialog";
import { BenchmarkReleasesDialog } from "./BenchmarkReleasesDialog";
import { BenchmarkRunDialog } from "./BenchmarkRunDialog";
import { BenchmarkRunDrawer } from "./BenchmarkRunDrawer";
import { BenchmarkRunsDialog } from "./BenchmarkRunsDialog";
import { LeaderboardView } from "./LeaderboardView";
import type { JudgeFlag } from "./JudgeFlagFilter";

const PAGE_SIZE = 50;

interface Props {
  location: BenchmarkLocation;
  onNavigate: (
    location: BenchmarkLocation,
    options?: AppNavigationUpdateOptions,
  ) => void;
  onSelectSession: (id: string) => void;
}

type DialogKind =
  | "runs"
  | "import"
  | "export"
  | "releases"
  | "schedules"
  | "routing"
  | "learning"
  | "campaigns"
  | "catalog";

export function BenchmarksView({
  location,
  onNavigate,
  onSelectSession,
}: Props) {
  const { t } = useTranslation("benchmarks");
  const definitions = useBenchmarkDefinitions();
  const runs = useBenchmarkRuns();
  const [dialog, setDialog] = useState<DialogKind | null>(null);
  const [campaignSelection, setCampaignSelection] = useState<string | null>(
    null,
  );
  const [runSelection, setRunSelection] = useState<{
    versions: string[];
    preview: boolean;
    workClassId: string | null;
  } | null>(null);
  const [developmentClass, setDevelopmentClass] = useState<string | null>(null);
  // A model page's run: its leaderboard row, the run measuring it now, and
  // the time from which a count is recent enough to start from.
  const [modelRun, setModelRun] = useState<{
    row: LeaderboardRow;
    runId: string | null;
    countedFrom: number;
  } | null>(null);
  const [page, setPage] = useState(0);
  // Every section opens on its first page, whoever switched to it.
  const [pageSection, setPageSection] = useState(location.section);
  if (pageSection !== location.section) {
    setPageSection(location.section);
    setPage(0);
  }
  const pendingNavigation = useBenchmarkViewStore((state) => state.pending);
  const versions = useMemo(
    () => definitions.data?.flatMap((definition) => definition.versions) ?? [],
    [definitions.data],
  );
  const currentVersions = useMemo(
    () =>
      (definitions.data ?? [])
        .filter((definition) => !definition.archived)
        .flatMap((definition) =>
          [...definition.versions]
            .sort((a, b) => b.publishedAt - a.publishedAt)
            .slice(0, 1),
        ),
    [definitions.data],
  );
  // Scores whose judge panel sat close to the candidate, left out on request.
  const [hiddenJudgeFlags, setHiddenJudgeFlags] = useState<JudgeFlag[]>([]);
  const leaderboard = useLeaderboard(
    hiddenJudgeFlags,
    location.section === "leaderboard" || Boolean(location.runId),
  );
  const taskOrder = useMemo(
    () => poolTaskOrder(versions, leaderboard.data?.cohort),
    [versions, leaderboard.data?.cohort],
  );
  const designs = useQuery({
    queryKey: [...benchmarkKeys, "designs", null],
    queryFn: () => benchmarkApi.listDesigns({ runId: null, versionIds: null }),
    enabled: location.section === "design",
  });
  const guarded = (action: () => void) =>
    useBenchmarkViewStore.getState().guardNavigation(action);
  const models = useMemo(
    () => reportModels(leaderboard.data),
    [leaderboard.data],
  );
  // Old configuration URLs still open the same evidence inside its model.
  const openedModel = models.find(
    (model) =>
      model.key === location.configurationId ||
      model.configurations.some(
        (row) => rowKey(row) === location.configurationId,
      ),
  );
  const opened = useLeaderboardRow(
    openedModel?.key,
    hiddenJudgeFlags,
    leaderboard,
  );
  const openedRow = opened.data?.row ?? null;
  // The dialog follows its own model, whatever page is open behind it, and
  // counts the scores the board leaves out too: a run would pay for their
  // tests again. Until it opens this reads what the board does, so the count
  // of every score is not kept in memory while nothing refreshes it.
  const measured = useLeaderboard(
    modelRun ? [] : hiddenJudgeFlags,
    Boolean(modelRun),
  );
  const running = useLeaderboardRow(
    modelRun ? modelKey(modelRun.row.configuration) : undefined,
    [],
    measured,
  );
  const counted =
    running.data?.current &&
    running.data.readAt >= (modelRun?.countedFrom ?? 0);
  // Opening evidence changes the route, not the cards behind the dialog.
  // Keep their handler stable while reading the latest committed navigation.
  const evidenceNavigation = useRef({ location, onNavigate });
  const taskFocusReturn = useRef<TaskGridFocusReturn | null>(null);
  useLayoutEffect(() => {
    const previous = evidenceNavigation.current.location;
    if (
      previous.section !== location.section ||
      previous.configurationId !== location.configurationId ||
      previous.benchmarkId !== location.benchmarkId ||
      previous.runId !== location.runId
    )
      taskFocusReturn.current = null;
    evidenceNavigation.current = { location, onNavigate };
  }, [location, onNavigate]);
  const openEvidence = useCallback((attemptId: string) => {
    const current = evidenceNavigation.current;
    current.onNavigate({ ...current.location, attemptId });
  }, []);
  const openRun = (id: string) => {
    setDialog(null);
    setRunSelection(null);
    onNavigate({ ...location, runId: id, attemptId: undefined });
  };
  const openRunDialog = (version?: string, preview = false) =>
    guarded(() =>
      setRunSelection({
        versions: version ? [version] : [],
        preview,
        workClassId:
          !version && location.section === "development"
            ? developmentClass
            : null,
      }),
    );
  const errors = [
    ...new Set(
      [
        definitions.error,
        runs.error,
        leaderboard.error,
        opened.error,
        designs.error,
      ]
        .filter(Boolean)
        .map(benchmarkErrorMessage),
    ),
  ];
  const menuItems: { kind: DialogKind; label: string; icon: ReactNode }[] = [
    { kind: "runs", label: t("toolbar.runs"), icon: <IconHistory /> },
    { kind: "learning", label: t("learning.title"), icon: <IconRoute /> },
    { kind: "campaigns", label: t("campaign.title"), icon: <IconRoute /> },
    { kind: "import", label: t("toolbar.import"), icon: <IconFileImport /> },
    { kind: "export", label: t("toolbar.export"), icon: <IconFileExport /> },
    { kind: "releases", label: t("toolbar.releases"), icon: <IconTag /> },
    { kind: "schedules", label: t("toolbar.schedules"), icon: <IconRepeat /> },
    { kind: "routing", label: t("toolbar.routing"), icon: <IconRoute /> },
    { kind: "catalog", label: t("toolbar.catalog"), icon: <IconCoin /> },
  ];
  // The sections live in the sidebar, so each section's first row carries
  // the page actions on its right.
  const actions = (
    <>
      <PageToolbarButton
        type="button"
        size="icon-xs"
        aria-label={t("actions.run")}
        tooltip={t("actions.run")}
        onClick={() => openRunDialog()}
      >
        <IconPlayerPlay className="!size-4" />
      </PageToolbarButton>
      <PageToolbarButton
        type="button"
        size="icon-xs"
        aria-label={t("actions.new")}
        tooltip={t("actions.new")}
        onClick={() =>
          onNavigate({ section: "development", benchmarkId: "new" })
        }
      >
        <IconPlus className="!size-4" />
      </PageToolbarButton>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <PageToolbarButton
            type="button"
            size="icon-xs"
            aria-label={t("actions.more")}
          >
            <IconDots className="!size-4" />
          </PageToolbarButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {menuItems.map((item, index) => (
            <Fragment key={item.kind}>
              {index === 1 || index === 3 ? <DropdownMenuSeparator /> : null}
              <DropdownMenuItem
                onSelect={() =>
                  guarded(() => {
                    setCampaignSelection(null);
                    setDialog(item.kind);
                  })
                }
              >
                {item.icon}
                {item.label}
              </DropdownMenuItem>
            </Fragment>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
  return (
    // Benchmark pages run long (the gallery, the library, the attempts), so
    // their scrollbar always shows.
    <PageShell contentWidth="full" scrollbar="visible">
      <section aria-label={t("title")} className="flex w-full flex-col gap-6">
        {errors.map((error) => (
          <BenchmarkAlert key={error}>{error}</BenchmarkAlert>
        ))}
        {!(location.section === "development" && location.benchmarkId) ? (
          <BenchmarkActivity
            runs={runs.data ?? []}
            onOpenRun={openRun}
            onOpenCampaign={(id) =>
              guarded(() => {
                setCampaignSelection(id);
                setDialog("campaigns");
              })
            }
            attentionFor={
              location.section === "leaderboard" ? openedModel?.row : null
            }
            poolVersionIds={leaderboard.data?.cohort?.versionIds}
          />
        ) : null}
        {location.section === "development" ? (
          <BenchDevelopmentView
            definitions={definitions.data ?? []}
            loading={definitions.isPending}
            benchmarkId={location.benchmarkId}
            workClassId={developmentClass}
            onWorkClassChange={setDevelopmentClass}
            onEdit={(id) =>
              onNavigate(
                { section: "development", benchmarkId: id },
                { replace: location.benchmarkId === "new" && id !== "new" },
              )
            }
            onRun={openRunDialog}
            onEvidence={openEvidence}
            actions={actions}
          />
        ) : null}
        {location.section === "leaderboard" && location.configurationId ? (
          openedRow && openedModel && leaderboard.data ? (
            <div className="relative">
              {leaderboard.updating || runs.isPending ? (
                <UpdatingNotice className="bottom-full" />
              ) : null}
              <BenchmarkConfigurationPage
                key={openedModel.key}
                row={openedRow}
                report={leaderboard.data}
                runs={runs.data}
                versions={versions}
                onEvidence={openEvidence}
                focusReturn={taskFocusReturn}
                restoreFocus={!location.attemptId}
                onRun={(runId) =>
                  guarded(() =>
                    setModelRun({
                      row: openedRow,
                      runId,
                      // With scores hidden, nothing keeps the count of
                      // every score up to date until the dialog opens.
                      countedFrom: hiddenJudgeFlags.length > 0 ? Date.now() : 0,
                    }),
                  )
                }
                onOpenRun={openRun}
              />
            </div>
          ) : leaderboard.loading ||
            opened.isLoading ||
            leaderboard.updating ? (
            <BenchmarkEmpty title={t("loading")} compact />
          ) : opened.error ? null : (
            <BenchmarkEmpty
              title={t("configuration.missing")}
              action={
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => onNavigate({ section: "leaderboard" })}
                >
                  {t("configuration.back")}
                </Button>
              }
            />
          )
        ) : null}
        {location.section === "design" ? (
          <DesignBenchView
            entries={designs.data ?? []}
            loading={designs.isPending}
            onEvidence={openEvidence}
            actions={actions}
          />
        ) : null}
        {location.section === "leaderboard" && !location.configurationId ? (
          <LeaderboardView
            report={leaderboard.data}
            runs={runs.data ?? []}
            onOpenRun={openRun}
            loading={leaderboard.loading}
            updating={leaderboard.updating}
            page={page}
            pageSize={PAGE_SIZE}
            onPageChange={setPage}
            onOpen={(key) =>
              onNavigate({ section: "leaderboard", configurationId: key })
            }
            actions={actions}
            hiddenJudgeFlags={hiddenJudgeFlags}
            onHiddenJudgeFlagsChange={setHiddenJudgeFlags}
          />
        ) : null}
      </section>
      {runSelection ? (
        <BenchmarkRunDialog
          definitions={(definitions.data ?? [])
            .filter(
              (definition) =>
                !runSelection.versions.length ||
                definition.versions.some((version) =>
                  runSelection.versions.includes(version.id),
                ),
            )
            .map((definition) =>
              runSelection.workClassId === null
                ? definition
                : {
                    ...definition,
                    versions: definition.versions.filter(
                      (version) =>
                        version.manifest.workClassId ===
                        runSelection.workClassId,
                    ),
                  },
            )}
          selectedVersionIds={runSelection.versions}
          previewOnly={runSelection.preview}
          onClose={() => setRunSelection(null)}
          onStarted={openRun}
        />
      ) : null}
      {modelRun ? (
        <BenchmarkModelRunDialog
          // The model's own row, refreshed: its cells span every
          // configuration of the model, so the dialog owes what the whole
          // model lacks, never what one configuration alone does.
          row={running.data?.row ?? modelRun.row}
          awaiting={counted ? [] : [measured.current, running]}
          definitions={definitions.data ?? []}
          runId={modelRun.runId}
          onClose={() => setModelRun(null)}
        />
      ) : null}
      {location.runId && !location.attemptId ? (
        <BenchmarkRunDrawer
          taskOrder={taskOrder}
          focusReturn={taskFocusReturn}
          runId={location.runId}
          onClose={() => onNavigate({ ...location, runId: undefined })}
          onEvidence={openEvidence}
        />
      ) : null}
      {location.attemptId ? (
        <BenchmarkEvidenceView
          attemptId={location.attemptId}
          onSelectAttempt={openEvidence}
          onClose={() => onNavigate({ ...location, attemptId: undefined })}
          onSelectSession={onSelectSession}
        />
      ) : null}
      {dialog === "runs" ? (
        <BenchmarkRunsDialog
          runs={runs.data ?? []}
          onClose={() => setDialog(null)}
          onOpenRun={openRun}
        />
      ) : null}
      {dialog === "import" ? (
        <BenchmarkImportDialog
          onClose={() => setDialog(null)}
          onImported={(id) => {
            setDialog(null);
            onNavigate(
              id
                ? { section: "development", benchmarkId: id }
                : { section: "development" },
            );
          }}
        />
      ) : null}
      {dialog === "export" ? (
        <BenchmarkExportDialog onClose={() => setDialog(null)} />
      ) : null}
      {dialog === "catalog" ? (
        <BenchmarkCatalogDialog onClose={() => setDialog(null)} />
      ) : null}
      {dialog === "releases" ? (
        <BenchmarkReleasesDialog
          definitions={definitions.data ?? []}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog === "schedules" ? (
        <BenchmarkSchedulesDialog
          runs={runs.data ?? []}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog === "routing" ? (
        <BenchmarkRoutingDialog
          versions={versions}
          runs={runs.data ?? []}
          onClose={() => setDialog(null)}
          onEvidence={(id) => {
            setDialog(null);
            onNavigate({ ...location, attemptId: id });
          }}
        />
      ) : null}
      {dialog === "learning" ? (
        <BenchmarkLearningDialog
          versions={currentVersions}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog === "campaigns" ? (
        <WorkflowCampaignDialog
          initialCampaignId={campaignSelection ?? undefined}
          runs={runs.data ?? []}
          onOpenRun={openRun}
          versions={versions}
          currentVersions={currentVersions}
          onClose={() => setDialog(null)}
          onEvidence={(id) => {
            setDialog(null);
            openEvidence(id);
          }}
        />
      ) : null}
      <ConfirmDialog
        open={Boolean(pendingNavigation)}
        onOpenChange={(open) => {
          if (!open) useBenchmarkViewStore.getState().resolveNavigation(false);
        }}
        title={t("editor.leaveTitle")}
        description={t("editor.leaveDescription")}
        cancelLabel={t("editor.keepEditing")}
        confirmLabel={t("editor.discard")}
        onConfirm={() =>
          useBenchmarkViewStore.getState().resolveNavigation(true)
        }
      />
    </PageShell>
  );
}
