import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { useTranslation } from "react-i18next";
import {
  ChevronRight,
  MoreHorizontal,
  Play,
  Plus,
  Square,
  Trash2,
} from "lucide-react";
import { cn } from "@/shared/lib/cn";
import { Alert, AlertDescription } from "@/shared/ui/alert";
import { Button } from "@/shared/ui/button";
import { ConfirmDialog } from "@/shared/ui/confirm-dialog";
import { DisclosureButton } from "@/shared/ui/disclosure-button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu";
import { SearchBar } from "@/shared/ui/SearchBar";
import { Spinner } from "@/shared/ui/spinner";
import {
  invokePluginAction,
  type PluginCollectionActionDescriptor,
  type PluginCollectionChild,
  type PluginCollectionChildrenDescriptor,
  type PluginCollectionDescriptor,
  type PluginCollectionItem,
  type PluginCommandDescriptor,
  type PluginInfo,
  type PluginSettingValue,
} from "../api/plugins";
import type { FormValues } from "../lib/commandForm";
import {
  collectionFlagMatches,
  formatConfirmDescriptor,
  parseCollectionChildren,
  parseCollectionItems,
} from "../lib/pluginCollection";
import { commandNeedsChat } from "../lib/pluginRules";
import {
  isPluginActiveInChat,
  pluginDisplayName,
  pluginErrorText,
  usePluginStore,
  type PluginCommandOutcome,
} from "../stores/pluginStore";
import { PluginOffNotice, useOpenChat } from "./PluginActionsTab";
import { PluginCommandDialog, type OpenChat } from "./PluginCommandDialog";
import { PluginBadge } from "./PluginCommandResult";
import { readPluginCommand, usePluginRead } from "./usePluginOptions";

/** More items than this get a search field. */
const MANY_ITEMS = 8;
/** Buttons with words on one row. The rest waits in its menu. */
const MAX_INLINE_ACTIONS = 2;
/** A preview's button is given back this long after the sound should end. */
const PREVIEW_SLACK_MS = 250;
/** No preview is shown as playing for longer, whatever its length is said to be. */
const PREVIEW_LIMIT_MS = 32_250;

type Args = Record<string, PluginSettingValue>;

/** A form opened for the collection or for one of its items. */
interface OpenForm {
  command: PluginCommandDescriptor;
  title: string;
  submitLabel: string;
  fixedArgs?: Args;
  seed?: FormValues;
  requiresChat?: boolean;
  onSucceeded: () => void;
}

/** A question asked before something that cannot be undone. */
interface Question {
  confirm: { title: string; description: string; confirmLabel?: string };
  warning?: string;
  fallbackLabel: string;
  destructive: boolean;
  /** Does it, and says where the focus belongs afterwards. */
  proceed: () => Promise<() => void>;
}

interface Notice {
  text: string;
  /** What would let it through. */
  remedy?: { label: string; apply: () => void };
}

const focusIsLost = () =>
  !document.activeElement || document.activeElement === document.body;

/** The neighbor that takes the place of entry `id`: the next, else the last. */
function neighborOf(entries: readonly { id: string }[], id: string) {
  const at = entries.findIndex((entry) => entry.id === id);
  return (entries[at + 1] ?? entries[at - 1])?.id;
}

/**
 * Leaves out what was just deleted until the next list comes. It holds for
 * the list the deletion was asked from only: the same id can be made again.
 */
function useWithout<Entry extends { id: string }>(
  entries: readonly Entry[] | undefined,
) {
  const [gone, setGone] = useState<{ from: unknown; ids: string[] }>();
  return {
    shown:
      gone && gone.from === entries
        ? entries?.filter(({ id }) => !gone.ids.includes(id))
        : entries,
    drop: (id: string) =>
      setGone((before) => ({
        from: entries,
        ids: before && before.from === entries ? [...before.ids, id] : [id],
      })),
  };
}

/** Remembers the rows on screen, so that the focus can be put on one. */
function useRows() {
  const rows = useRef(new Map<string, HTMLElement>());
  const register = (id: string) => (row: HTMLElement | null) => {
    if (row) rows.current.set(id, row);
    else rows.current.delete(id);
  };
  const focus = (id: string | undefined) => {
    const row = id === undefined ? undefined : rows.current.get(id);
    row?.focus();
    return Boolean(row);
  };
  return { register, focus };
}

interface PreviewRun {
  itemId: string;
  childId: string;
  activationId: string | undefined;
  sessionId: string;
  timerId: ReturnType<typeof setTimeout> | null;
}

interface PreviewState {
  itemId: string;
  childId: string;
  phase: "starting" | "playing" | "failed";
  message?: string;
}

/**
 * The one preview that may play in a collection. Starting another stops the
 * first, and leaving the page or a new activation stops it as well, even
 * while it is only starting.
 */
function usePreview(
  plugin: PluginInfo,
  descriptor: PluginCollectionChildrenDescriptor | undefined,
  sessionId: string,
) {
  const { t } = useTranslation("plugins");
  const [state, setState] = useState<PreviewState | null>(null);
  const live = useRef<PreviewRun | null>(null);
  const { id: pluginId, activationId, version } = plugin;
  const actionId = descriptor?.previewCommand;
  const previewArg = descriptor?.previewArg;

  /** Takes the running preview off, so that its late answer finds no one. */
  const release = useCallback(() => {
    const run = live.current;
    if (run?.timerId) clearTimeout(run.timerId);
    live.current = null;
    return run;
  }, []);
  const send = useCallback(
    async (run: PreviewRun, args: Args) =>
      actionId === undefined
        ? undefined
        : invokePluginAction({
            pluginId,
            actionId,
            sessionId: run.sessionId,
            args,
          }),
    [pluginId, actionId],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: another activation ends what the last one plays
  useEffect(
    () => () => {
      const run = release();
      setState(null);
      // There is no one left to tell of a failure.
      if (run) void send(run, { action: "stop" }).catch(() => undefined);
    },
    [activationId, version, release, send],
  );

  const stop = async () => {
    const run = release();
    if (!run) return;
    setState(null);
    try {
      await send(run, { action: "stop" });
    } catch (error) {
      if (live.current) return;
      const { itemId, childId } = run;
      setState({
        itemId,
        childId,
        phase: "failed",
        message: pluginErrorText(error) ?? t("collection.previewFailed"),
      });
    }
  };

  const play = async (itemId: string, childId: string) => {
    if (!previewArg) return;
    const before = release();
    const run: PreviewRun = {
      itemId,
      childId,
      activationId,
      sessionId,
      timerId: null,
    };
    live.current = run;
    setState({ itemId, childId, phase: "starting" });
    // A stop names no entry, so it must be over before the next one starts.
    // A failed one is no reason to wait: a start replaces what plays.
    if (before) await send(before, { action: "stop" }).catch(() => undefined);
    if (live.current !== run) return;
    try {
      const answer = await send(run, { [previewArg]: childId, action: "play" });
      if (live.current !== run) return;
      const { playing, durationMs } = (answer ?? {}) as Record<string, unknown>;
      if (playing !== true) throw new Error(t("collection.previewFailed"));
      const length =
        typeof durationMs === "number" && durationMs >= 0
          ? durationMs + PREVIEW_SLACK_MS
          : PREVIEW_LIMIT_MS;
      run.timerId = setTimeout(
        () => {
          if (live.current !== run) return;
          release();
          setState(null);
        },
        Math.min(length, PREVIEW_LIMIT_MS),
      );
      setState({ itemId, childId, phase: "playing" });
    } catch (error) {
      if (live.current !== run) return;
      release();
      setState({
        itemId,
        childId,
        phase: "failed",
        message: pluginErrorText(error) ?? t("collection.previewFailed"),
      });
    }
  };

  const stopIn = async (itemId: string, childId?: string) => {
    const run = live.current;
    if (run?.itemId !== itemId) return;
    if (childId === undefined || run.childId === childId) await stop();
  };
  const latest = useRef(stopIn);
  latest.current = stopIn;
  const stopInside = useCallback(
    (itemId: string, childId?: string) => latest.current(itemId, childId),
    [],
  );
  return { state, play, stop, stopIn: stopInside };
}

type Preview = ReturnType<typeof usePreview>;

/** Text on two lines at most, with a way to read the rest in place. */
function ClampedText({ text }: { text: string }) {
  const { t } = useTranslation("plugins");
  const line = useRef<HTMLParagraphElement>(null);
  const [open, setOpen] = useState(false);
  const [cut, setCut] = useState(false);

  // biome-ignore lint/correctness/useExhaustiveDependencies: another text is measured again
  useLayoutEffect(() => {
    const shown = line.current;
    if (!shown || open) return;
    const measure = () => setCut(shown.scrollHeight > shown.clientHeight);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(shown);
    return () => observer.disconnect();
  }, [text, open]);

  return (
    <div>
      <p
        ref={line}
        className={cn(
          "text-sm text-foreground wrap-anywhere",
          !open && "line-clamp-2",
        )}
      >
        {text}
      </p>
      {cut ? (
        <DisclosureButton
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((was) => !was)}
        >
          {t(open ? "collection.showLess" : "collection.showFull")}
        </DisclosureButton>
      ) : null}
    </div>
  );
}

function ChildRow({
  rowRef,
  child,
  name,
  preview,
  phase,
  failure,
  busy,
  onPlay,
  onDelete,
}: {
  rowRef: (row: HTMLElement | null) => void;
  child: PluginCollectionChild;
  /** What it is called in the names of its buttons. */
  name: string;
  preview: boolean;
  phase: PreviewState["phase"] | null;
  failure: string | undefined;
  busy: boolean;
  onPlay: () => void;
  onDelete?: (from: HTMLElement) => void;
}) {
  const { t } = useTranslation("plugins");
  const playing = phase === "playing";
  return (
    <li
      ref={rowRef}
      tabIndex={-1}
      data-slot="plugin-collection-child"
      className="rounded-sm py-2.5 outline-none focus-visible:ring-1 focus-visible:ring-ring"
    >
      <div className="flex items-start gap-3">
        {child.tag ? <PluginBadge {...child.tag} /> : null}
        <div className="min-w-0 flex-1 space-y-0.5">
          {child.title ? (
            <p className="truncate text-sm font-medium">{child.title}</p>
          ) : null}
          {child.text ? <ClampedText text={child.text} /> : null}
          {child.meta ? (
            <p className="font-mono text-[11px] text-muted-foreground tabular-nums">
              {child.meta}
            </p>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {preview ? (
            <Button
              type="button"
              variant="outline"
              size="icon-xs"
              aria-pressed={playing}
              aria-label={
                playing
                  ? t("collection.previewStop")
                  : t("collection.previewPlay", { label: name })
              }
              feedbackState={phase === "starting" ? "loading" : "idle"}
              loadingVisual="spinner"
              loadingLabel={t("collection.previewStarting")}
              onClick={onPlay}
            >
              {playing ? <Square /> : <Play />}
            </Button>
          ) : null}
          {onDelete ? (
            <Button
              type="button"
              variant="ghost"
              destructive
              size="icon-xs"
              disabled={busy}
              aria-label={t("collection.delete", { label: name })}
              title={t("collection.delete", { label: name })}
              onClick={(event) => onDelete(event.currentTarget)}
            >
              <Trash2 />
            </Button>
          ) : null}
        </div>
      </div>
      {phase === "failed" ? (
        <p role="alert" className="mt-1 text-xs text-destructive">
          {failure}
        </p>
      ) : null}
    </li>
  );
}

interface ChildPages {
  items: PluginCollectionChild[];
  next: string | null;
  pages: number;
}

/** The entries under one item. They are read while the item is open. */
function CollectionChildren({
  id,
  plugin,
  descriptor,
  item,
  sessionId,
  preview,
  busy,
  onAdd,
  onAsk,
  onDelete,
  onEmptied,
}: {
  id: string;
  plugin: PluginInfo;
  descriptor: PluginCollectionChildrenDescriptor;
  item: PluginCollectionItem;
  sessionId: string;
  preview: Preview;
  busy: boolean;
  onAdd: ((from: HTMLElement) => void) | undefined;
  onAsk: (question: Question, from: HTMLElement) => void;
  onDelete: (args: Args, told: string) => Promise<boolean>;
  /** Takes the focus when nothing in here can. */
  onEmptied: () => void;
}) {
  const { t } = useTranslation("plugins");
  const { listCommand, parentArg, cursorArg, deleteCommand, deleteArg } =
    descriptor;
  const failed = t("collection.loadFailed", { label: descriptor.label });
  const readPage = (cursor: string | null) =>
    readPluginCommand(
      {
        pluginId: plugin.id,
        actionId: listCommand,
        sessionId,
        args: {
          [parentArg]: item.id,
          ...(cursor !== null && cursorArg ? { [cursorArg]: cursor } : {}),
        },
      },
      parseCollectionChildren,
      failed,
    );
  const appendPage = async (to: ChildPages): Promise<ChildPages> => {
    const page = await readPage(to.next);
    const known = new Set(to.items.map((child) => child.id));
    return {
      items: [...to.items, ...page.items.filter(({ id }) => !known.has(id))],
      next: page.more && cursorArg ? page.next : null,
      pages: to.pages + 1,
    };
  };
  const read = usePluginRead<ChildPages>({
    plugin,
    request: JSON.stringify([listCommand, item.id, sessionId]),
    active: true,
    failed,
    // A refresh reads as many pages as were open, so that no row jumps away.
    load: async (previous) => {
      let pages = await appendPage({ items: [], next: null, pages: 0 });
      while (pages.next !== null && pages.pages < (previous?.pages ?? 1)) {
        pages = await appendPage(pages);
      }
      return pages;
    },
  });
  const [more, setMore] = useState<"idle" | "loading" | { error: string }>(
    "idle",
  );
  const { shown, drop } = useWithout(read.data?.items);
  const addButton = useRef<HTMLButtonElement>(null);
  const rows = useRows();
  const { stopIn } = preview;
  useEffect(() => () => void stopIn(item.id), [stopIn, item.id]);

  const loadMore = async () => {
    setMore("loading");
    try {
      await read.extend(appendPage);
      setMore("idle");
    } catch (error) {
      setMore({ error: pluginErrorText(error) ?? failed });
    }
  };
  const nameOf = (child: PluginCollectionChild, index: number) =>
    child.title ??
    (child.tag
      ? t("collection.taggedChild", {
          tag: child.tag.label,
          label: descriptor.singularLabel,
        })
      : t("collection.numberedChild", {
          label: descriptor.singularLabel,
          number: index + 1,
        }));
  const addLabel =
    descriptor.createLabel ??
    t("collection.add", { label: descriptor.singularLabel });
  const add = onAdd ? (
    <Button
      ref={addButton}
      type="button"
      variant="outline"
      size="xs"
      leftIcon={<Plus />}
      onClick={(event) => onAdd(event.currentTarget)}
    >
      {addLabel}
    </Button>
  ) : null;

  const askDelete = (
    child: PluginCollectionChild,
    name: string,
    from: HTMLElement,
  ) => {
    if (!shown || !deleteArg) return;
    const neighbor = neighborOf(shown, child.id);
    onAsk(
      {
        confirm: descriptor.deleteConfirm
          ? formatConfirmDescriptor(descriptor.deleteConfirm, {
              title: name,
              count: item.count ?? shown.length,
            })
          : {
              title: t("collection.deleteTitle", { title: name }),
              description: t("collection.deleteChildDescription", {
                parent: item.title,
              }),
            },
        warning: child.deleteWarning,
        fallbackLabel: t("collection.delete", {
          label: descriptor.singularLabel,
        }),
        destructive: true,
        proceed: async () => {
          await stopIn(item.id, child.id);
          const gone = await onDelete(
            { [deleteArg]: child.id },
            t("collection.deleted", { title: name }),
          );
          if (!gone) return () => from.focus();
          drop(child.id);
          return () => {
            if (rows.focus(neighbor)) return;
            if (addButton.current) addButton.current.focus();
            else onEmptied();
          };
        },
      },
      from,
    );
  };

  return (
    <div
      id={id}
      className="space-y-2 border-t border-border bg-muted/25 px-4 py-3"
    >
      {read.slow ? (
        <p
          role="status"
          className="flex items-center gap-2 text-xs text-muted-foreground"
        >
          <Spinner decorative className="size-3.5" />
          {t("collection.loading", { label: descriptor.label })}
        </p>
      ) : null}
      {read.error ? (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert" className="text-xs text-destructive">
            {read.error}
          </p>
          <Button
            type="button"
            variant="outline"
            size="xs"
            onClick={read.retry}
          >
            {t("page.retry")}
          </Button>
        </div>
      ) : null}
      {shown ? (
        <div className="flex min-h-7 flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-muted-foreground">
            {shown.length > 0
              ? t("collection.childCount", {
                  label: descriptor.label,
                  total: read.data?.next ? `${shown.length}+` : shown.length,
                })
              : (descriptor.emptyText ??
                t("collection.childEmpty", { title: item.title }))}
          </p>
          {add}
        </div>
      ) : null}
      {shown?.length ? (
        <ul
          aria-label={t("collection.childList", {
            title: item.title,
            label: descriptor.label,
          })}
          className="divide-y divide-border"
        >
          {shown.map((child, index) => {
            const name = nameOf(child, index);
            const { state } = preview;
            const mine =
              state?.itemId === item.id && state.childId === child.id
                ? state
                : null;
            return (
              <ChildRow
                key={child.id}
                rowRef={rows.register(child.id)}
                child={child}
                name={name}
                preview={
                  child.playable === true &&
                  Boolean(descriptor.previewCommand && descriptor.previewArg)
                }
                phase={mine?.phase ?? null}
                failure={mine?.message}
                busy={busy}
                onPlay={() =>
                  void (mine?.phase === "playing"
                    ? preview.stop()
                    : preview.play(item.id, child.id))
                }
                onDelete={
                  deleteCommand && deleteArg
                    ? (from) => askDelete(child, name, from)
                    : undefined
                }
              />
            );
          })}
        </ul>
      ) : null}
      {typeof more === "object" ? (
        <p role="alert" className="text-xs text-destructive">
          {more.error}
        </p>
      ) : null}
      {read.data?.next ? (
        <DisclosureButton
          type="button"
          feedbackState={more === "loading" ? "loading" : "idle"}
          loadingLabel={t("collection.loadingMore")}
          onClick={() => void loadMore()}
        >
          {t("collection.loadMore")}
        </DisclosureButton>
      ) : null}
    </div>
  );
}

interface RowAction {
  key: string;
  label: string;
  /** A second line in the menu, such as the chat it acts on. */
  hint?: string;
  destructive?: boolean;
  disabled?: boolean;
  apply: (from: HTMLElement) => void;
}

function ItemRow({
  rowRef,
  item,
  open,
  panelId,
  inline,
  menu,
  childCount,
  busy,
  runningKey,
  notice,
  onToggle,
  toggleLabel,
  children,
}: {
  rowRef: (row: HTMLElement | null) => void;
  item: PluginCollectionItem;
  open: boolean;
  panelId: string;
  inline: RowAction[];
  menu: RowAction[];
  childCount: string | null;
  busy: boolean;
  runningKey: string | null;
  notice: Notice | undefined;
  onToggle?: () => void;
  toggleLabel: string;
  children: ReactNode;
}) {
  const { t } = useTranslation("plugins");
  const menuButton = useRef<HTMLButtonElement>(null);
  const safe = menu.filter((action) => !action.destructive);
  const dangerous = menu.filter((action) => action.destructive);
  const meta = item.meta ?? childCount;
  const identity = (
    <>
      <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <span className="min-w-0 truncate text-sm font-medium text-foreground">
          {item.title}
        </span>
        {item.badges?.map((badge, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: two badges may say the same, and they hold no state
          <PluginBadge key={index} {...badge} />
        ))}
      </span>
      {item.subtitle ? (
        <span className="block text-xs text-muted-foreground">
          {item.subtitle}
        </span>
      ) : null}
      {meta ? (
        <span className="block font-mono text-xs text-muted-foreground tabular-nums">
          {meta}
        </span>
      ) : null}
      {item.warning ? (
        <span className="block text-xs text-warning">{item.warning}</span>
      ) : null}
    </>
  );
  const entry = (action: RowAction) => (
    <DropdownMenuItem
      key={action.key}
      variant={action.destructive ? "destructive" : "default"}
      disabled={action.disabled}
      onSelect={() => menuButton.current && action.apply(menuButton.current)}
    >
      <span className="min-w-0">
        {action.label}
        {action.hint ? (
          <span className="block max-w-56 truncate text-xs text-muted-foreground">
            {action.hint}
          </span>
        ) : null}
      </span>
    </DropdownMenuItem>
  );

  return (
    <li
      ref={rowRef}
      tabIndex={-1}
      data-slot="plugin-collection-item"
      className="outline-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-inset"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-3">
        <div className="flex min-w-48 flex-1 items-start gap-2">
          {onToggle ? (
            <>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-expanded={open}
                aria-controls={open ? panelId : undefined}
                aria-label={toggleLabel}
                onClick={onToggle}
              >
                <ChevronRight
                  className={cn(
                    "transition-transform motion-reduce:transition-none",
                    open && "rotate-90",
                  )}
                />
              </Button>
              {/* The same as the arrow for a pointer. The keyboard has that. */}
              <button
                type="button"
                tabIndex={-1}
                aria-expanded={open}
                className="min-w-0 flex-1 cursor-pointer space-y-0.5 pt-1 text-left"
                onClick={onToggle}
              >
                {identity}
              </button>
            </>
          ) : (
            <div className="min-w-0 flex-1 space-y-0.5">{identity}</div>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {inline.map((action) => (
            <Button
              key={action.key}
              type="button"
              variant="outline"
              size="xs"
              disabled={action.disabled || (busy && runningKey !== action.key)}
              feedbackState={runningKey === action.key ? "loading" : "idle"}
              loadingLabel={t("commands.running")}
              aria-label={t("collection.actionFor", {
                action: action.label,
                title: item.title,
              })}
              tooltip={action.disabled ? action.hint : undefined}
              onClick={(event) => action.apply(event.currentTarget)}
            >
              {action.label}
            </Button>
          ))}
          {menu.length > 0 ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  ref={menuButton}
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  disabled={busy}
                  aria-label={t("collection.actionsOf", { title: item.title })}
                >
                  <MoreHorizontal />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {safe.map(entry)}
                {safe.length > 0 && dangerous.length > 0 ? (
                  <DropdownMenuSeparator />
                ) : null}
                {dangerous.map(entry)}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
        </div>
      </div>
      {notice ? (
        <div className="flex flex-wrap items-center gap-2 px-3 pb-3">
          <p role="alert" className="text-xs text-destructive">
            {notice.text}
          </p>
          {notice.remedy ? (
            <Button
              type="button"
              variant="outline"
              size="xs"
              disabled={busy}
              onClick={notice.remedy.apply}
            >
              {notice.remedy.label}
            </Button>
          ) : null}
        </div>
      ) : null}
      {children}
    </li>
  );
}

/** Asks once more, and puts the focus where the answer leaves it. */
function QuestionDialog({
  question,
  from,
  onClosed,
}: {
  question: Question;
  from: RefObject<HTMLElement | null>;
  onClosed: () => void;
}) {
  const { t } = useTranslation("plugins");
  const [open, setOpen] = useState(true);
  const [working, setWorking] = useState(false);
  const settle = useRef(() => from.current?.focus());
  const { confirm, warning, fallbackLabel, destructive, proceed } = question;
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={setOpen}
      title={confirm.title}
      description={
        <>
          {confirm.description}
          {warning ? (
            <span className="mt-2 block text-warning">{warning}</span>
          ) : null}
        </>
      }
      cancelLabel={t("commands.cancel")}
      confirmLabel={confirm.confirmLabel ?? fallbackLabel}
      loadingLabel={t("commands.running")}
      isLoading={working}
      destructive={destructive}
      onCloseAutoFocus={(event) => {
        event.preventDefault();
        settle.current();
        onClosed();
      }}
      onConfirm={async () => {
        setWorking(true);
        settle.current = await proceed();
        setWorking(false);
        setOpen(false);
      }}
    />
  );
}

/**
 * A list of things a plugin keeps, each with what can be done to it and,
 * when it has them, the entries inside it. What the things are is known only
 * to the plugin: an id goes back to it and is never shown.
 */
export function PluginCollectionView({
  plugin,
  collection,
  sessionId,
}: {
  plugin: PluginInfo;
  collection: PluginCollectionDescriptor;
  /** The chat that is open, which an action may be about. */
  sessionId: string | null;
}) {
  const { t } = useTranslation("plugins");
  const { itemArg, children: childrenOf, singularLabel } = collection;
  const pluginName = pluginDisplayName(plugin);
  const chat: OpenChat | null = useOpenChat(sessionId);
  const isOnHere = usePluginStore(
    (state) => chat !== null && isPluginActiveInChat(state, plugin, chat.id),
  );
  /** The chat its commands run in. They run on the plugin itself without one. */
  const place = chat && isOnHere ? chat.id : "";
  const busy = usePluginStore((state) => Boolean(state.pending[plugin.id]));

  const failed = t("collection.loadFailed", { label: collection.label });
  const read = usePluginRead<PluginCollectionItem[]>({
    plugin,
    request: JSON.stringify([collection.listCommand, place]),
    active: true,
    failed,
    load: () =>
      readPluginCommand(
        {
          pluginId: plugin.id,
          actionId: collection.listCommand,
          sessionId: place,
        },
        parseCollectionItems,
        failed,
      ),
  });
  const preview = usePreview(plugin, childrenOf, place);

  const [query, setQuery] = useState("");
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  const { shown: items, drop } = useWithout(read.data);
  const [form, setForm] = useState<OpenForm | null>(null);
  const [question, setQuestion] = useState<Question | null>(null);
  const [told, setTold] = useState("");
  const [running, setRunning] = useState<{ id: string; key: string } | null>(
    null,
  );
  const [notices, setNotices] = useState<Readonly<Record<string, Notice>>>({});
  const [generalProblem, setGeneralProblem] = useState<string | null>(null);
  /** The ids there were before the last item was made. */
  const [madeAfter, setMadeAfter] = useState<ReadonlySet<string> | null>(null);
  const openedFrom = useRef<HTMLElement | null>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const section = useRef<HTMLElement>(null);
  /** The rows to try when the next list leaves the focus nowhere. */
  const focusNext = useRef<(string | undefined)[] | null>(null);
  const rows = useRows();
  const id = useId();

  const all = read.data;
  const wanted =
    items && items.length > MANY_ITEMS ? query.trim().toLocaleLowerCase() : "";
  const found = (items ?? []).filter(({ title, subtitle, meta, badges }) =>
    [title, subtitle, meta, ...(badges ?? []).map(({ label }) => label)].some(
      (text) => text?.toLocaleLowerCase().includes(wanted),
    ),
  );

  const focusList = (ids: readonly (string | undefined)[]) => {
    if (ids.some((one) => rows.focus(one))) return;
    (addButton.current ?? section.current)?.focus();
  };

  // A made item is the one that was not there before. It is opened, so that
  // what it still needs can be added at once.
  useEffect(() => {
    if (!madeAfter || !all) return;
    const made = all.filter((item) => !madeAfter.has(item.id));
    if (made.length === 0) return;
    setMadeAfter(null);
    if (made.length > 1) return;
    setOpened((before) => new Set(before).add(made[0].id));
  }, [madeAfter, all]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new list is the moment a row may be gone
  useEffect(() => {
    const next = focusNext.current;
    focusNext.current = null;
    if (next && focusIsLost()) focusList(next);
  }, [all]);

  const say = (itemId: string, notice: Notice | null) =>
    setNotices((before) => {
      const { [itemId]: _replaced, ...rest } = before;
      return notice ? { ...rest, [itemId]: notice } : rest;
    });

  const commandOf = (actionId: string) =>
    plugin.contributions.commands.find((command) => command.id === actionId);

  /** Every change goes through the store, which takes one at a time. */
  const change = (
    actionId: string,
    args: Args,
  ): Promise<PluginCommandOutcome> => {
    setTold("");
    return usePluginStore.getState().runCommand({
      pluginId: plugin.id,
      actionId,
      sessionId: place,
      args,
    });
  };
  const reasonOf = (outcome: { message: string | null }) =>
    outcome.message ?? t("commands.failed");

  const openForm = (
    actionId: string,
    from: HTMLElement,
    problem: (notice: Notice) => void,
    details: Omit<OpenForm, "command">,
  ) => {
    const command = commandOf(actionId);
    if (!command) {
      problem({ text: t("sidebarView.actionMissing") });
      return;
    }
    openedFrom.current = from;
    setTold("");
    setForm({ ...details, command });
  };

  const ask = (next: Question, from: HTMLElement) => {
    openedFrom.current = from;
    setQuestion(next);
  };

  const createLabel =
    collection.createLabel ?? t("collection.new", { label: singularLabel });
  const create = (from: HTMLElement) => {
    if (!collection.createCommand) return;
    setGeneralProblem(null);
    openForm(
      collection.createCommand,
      from,
      ({ text }) => setGeneralProblem(text),
      {
        title: createLabel,
        submitLabel: createLabel,
        onSucceeded: () => {
          setForm(null);
          setQuery("");
          setTold(t("collection.created", { label: singularLabel }));
          if (collection.createPromptChild && childrenOf) {
            setMadeAfter(new Set(all?.map((item) => item.id)));
          }
        },
      },
    );
  };

  const childLabel = childrenOf
    ? (childrenOf.createLabel ??
      t("collection.add", { label: childrenOf.singularLabel }))
    : "";
  const addChild = (item: PluginCollectionItem, from: HTMLElement) => {
    if (!childrenOf?.createCommand) return;
    say(item.id, null);
    openForm(childrenOf.createCommand, from, (notice) => say(item.id, notice), {
      title: t("collection.formFor", {
        action: childLabel,
        title: item.title,
      }),
      submitLabel: childLabel,
      fixedArgs: { [childrenOf.parentArg]: item.id },
      onSucceeded: () => {
        setForm(null);
        setOpened((before) => new Set(before).add(item.id));
        setTold(
          t("collection.added", {
            label: childrenOf.singularLabel,
            title: item.title,
          }),
        );
      },
    });
  };

  const around = (item: PluginCollectionItem) => [
    item.id,
    neighborOf(found, item.id),
  ];

  const runAction = (
    item: PluginCollectionItem,
    action: PluginCollectionActionDescriptor,
    from: HTMLElement,
  ) => {
    say(item.id, null);
    const command = commandOf(action.command);
    if (!command) {
      say(item.id, { text: t("sidebarView.actionMissing") });
      return;
    }
    const args: Args = {
      ...action.fixedArgs,
      [action.argKey ?? itemArg]: item.id,
    };
    const open = command.fields?.filter(({ key }) => !Object.hasOwn(args, key));
    const done = t("collection.done", {
      action: action.label,
      title: item.title,
    });
    const showForm = () =>
      openForm(action.command, from, (notice) => say(item.id, notice), {
        title: t("collection.actionFor", {
          action: action.label,
          title: item.title,
        }),
        submitLabel: action.label,
        fixedArgs: args,
        seed: action.seedTitleArg
          ? { [action.seedTitleArg]: item.title }
          : undefined,
        requiresChat: action.requiresChat,
        onSucceeded: () => {
          focusNext.current = around(item);
          setForm(null);
          setTold(done);
        },
      });
    /** Whether it went through. */
    const runNow = async () => {
      setRunning({ id: item.id, key: action.id });
      focusNext.current = around(item);
      const outcome = await change(action.command, args);
      setRunning(null);
      if (outcome.ok) setTold(done);
      else {
        focusNext.current = null;
        say(item.id, { text: reasonOf(outcome) });
      }
      return outcome.ok;
    };
    const instant = action.mode === "instant";

    // A form tells by itself where it runs, and offers the way out.
    const needsChat = action.requiresChat || commandNeedsChat(command, args);
    if (needsChat && !place && (instant || action.destructive)) {
      say(
        item.id,
        chat
          ? {
              text: t("commands.offInChat", {
                name: pluginName,
                chat: chat.title,
              }),
              remedy: {
                label: t("commands.turnOnHere"),
                apply: () => void turnOnHere(item.id, chat.id),
              },
            }
          : { text: t("commands.needsChat", { name: pluginName }) },
      );
      return;
    }

    if (action.destructive || action.confirm) {
      // One that is destructive asks for no second consent in a form, unless
      // the form has something to fill in.
      const fillIn = !instant && (!action.destructive || Boolean(open?.length));
      ask(
        {
          confirm: action.confirm
            ? formatConfirmDescriptor(action.confirm, item)
            : {
                title: t("collection.confirmTitle", {
                  action: action.label,
                  title: item.title,
                }),
                description: t("collection.confirmDescription"),
              },
          fallbackLabel: action.label,
          destructive: action.destructive === true,
          proceed: async () => {
            if (fillIn) return showForm;
            if (action.destructive) await preview.stopIn(item.id);
            await runNow();
            return () => focusList(around(item));
          },
        },
        from,
      );
      return;
    }
    if (!instant) {
      showForm();
      return;
    }
    void runNow().then(() => {
      if (focusIsLost()) focusList(around(item));
    });
  };

  const turnOnHere = async (itemId: string, chatId: string) => {
    const store = usePluginStore.getState();
    const on = await store.setChatEnabled(plugin.id, chatId, true);
    say(
      itemId,
      on
        ? null
        : {
            text:
              usePluginStore.getState().failures[plugin.id]?.message ??
              t("contributions.toggleFailed"),
          },
    );
  };

  const askDelete = (item: PluginCollectionItem, from: HTMLElement) => {
    const { deleteCommand, deleteConfirm } = collection;
    if (!deleteCommand) return;
    say(item.id, null);
    const neighbor = neighborOf(found, item.id);
    ask(
      {
        confirm: deleteConfirm
          ? formatConfirmDescriptor(deleteConfirm, item)
          : {
              title: t("collection.deleteTitle", { title: item.title }),
              description: t("collection.deleteDescription"),
            },
        fallbackLabel: t("collection.delete", { label: singularLabel }),
        destructive: true,
        proceed: async () => {
          await preview.stopIn(item.id);
          const outcome = await change(deleteCommand, { [itemArg]: item.id });
          if (!outcome.ok) {
            say(item.id, { text: reasonOf(outcome) });
            return () => from.focus();
          }
          drop(item.id);
          setTold(t("collection.deleted", { title: item.title }));
          return () => focusList([neighbor]);
        },
      },
      from,
    );
  };

  const actionsOf = (item: PluginCollectionItem) => {
    const chosen = (collection.actions ?? []).filter((action) =>
      collectionFlagMatches(action.whenFlag, item.flags),
    );
    const inline: RowAction[] = [];
    const menu: RowAction[] = [];
    for (const action of chosen) {
      const entry: RowAction = {
        key: action.id,
        label: action.label,
        destructive: action.destructive,
        disabled: action.requiresChat === true && chat === null,
        hint: action.requiresChat
          ? (chat?.title ?? t("collection.openChatFirst"))
          : undefined,
        apply: (from) => runAction(item, action, from),
      };
      const fits =
        action.placement === "inline" &&
        !action.destructive &&
        inline.length < MAX_INLINE_ACTIONS;
      (fits ? inline : menu).push(entry);
    }
    if (
      childrenOf?.createCommand &&
      inline.length < MAX_INLINE_ACTIONS &&
      !chosen.some((action) => action.command === childrenOf.createCommand)
    ) {
      inline.push({
        key: "+child",
        label: childLabel,
        apply: (from) => addChild(item, from),
      });
    }
    if (collection.deleteCommand) {
      menu.push({
        key: "-item",
        label: t("collection.delete", { label: singularLabel }),
        destructive: true,
        apply: (from) => askDelete(item, from),
      });
    }
    return { inline, menu };
  };

  const toggle = (itemId: string) =>
    setOpened((before) => {
      const next = new Set(before);
      if (!next.delete(itemId)) next.add(itemId);
      return next;
    });

  const createButton = collection.createCommand ? (
    <Button
      ref={addButton}
      type="button"
      variant="primary"
      size="sm"
      leftIcon={<Plus />}
      disabled={plugin.status !== "enabled"}
      onClick={(event) => create(event.currentTarget)}
    >
      {createLabel}
    </Button>
  ) : null;
  const isEmpty = items?.length === 0;

  return (
    <section
      ref={section}
      tabIndex={-1}
      data-slot="plugin-collection"
      aria-labelledby={id}
      className="space-y-4 outline-none"
    >
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h2
            id={id}
            className="font-display text-base font-medium tracking-tight"
          >
            {collection.label}
          </h2>
          {collection.description ? (
            <p className="text-xs text-muted-foreground">
              {collection.description}
            </p>
          ) : null}
        </div>
        {isEmpty ? null : createButton}
      </div>
      <PluginOffNotice plugin={plugin}>
        {t("collection.off", { name: pluginName, label: collection.label })}
      </PluginOffNotice>
      <p role="status" className="text-xs text-muted-foreground empty:sr-only">
        {told}
      </p>
      {generalProblem ? (
        <p role="alert" className="text-xs text-destructive">
          {generalProblem}
        </p>
      ) : null}
      {read.slow ? (
        <p
          role="status"
          className="flex items-center gap-2 text-sm text-muted-foreground"
        >
          <Spinner decorative />
          {t("collection.loading", { label: collection.label })}
        </p>
      ) : null}
      {read.error ? (
        <Alert variant="destructive" role="alert">
          <AlertDescription>
            <p>{read.error}</p>
            <Button
              type="button"
              variant="alert"
              size="sm"
              onClick={read.retry}
            >
              {t("page.retry")}
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}
      {isEmpty ? (
        <div className="flex flex-col items-center gap-2 rounded-md border border-border bg-card p-6 text-center">
          <p className="text-sm">
            {collection.emptyTitle ??
              t("collection.emptyTitle", { label: collection.label })}
          </p>
          {collection.emptyDescription ? (
            <p className="text-xs text-muted-foreground">
              {collection.emptyDescription}
            </p>
          ) : null}
          {createButton}
        </div>
      ) : null}
      {items && items.length > MANY_ITEMS ? (
        <SearchBar
          value={query}
          onChange={setQuery}
          placeholder={t("collection.search")}
          aria-label={t("collection.searchIn", { label: collection.label })}
        />
      ) : null}
      {wanted && found.length === 0 ? (
        <p role="status" className="text-sm text-muted-foreground">
          {t("collection.noMatch")}
        </p>
      ) : null}
      {found.length > 0 ? (
        <ul
          aria-label={collection.label}
          className="divide-y divide-border overflow-hidden rounded-md border border-border bg-card"
        >
          {found.map((item, index) => {
            const { inline, menu } = actionsOf(item);
            const open = Boolean(childrenOf) && opened.has(item.id);
            const panelId = `${id}-${index}`;
            return (
              <ItemRow
                key={item.id}
                rowRef={rows.register(item.id)}
                item={item}
                open={open}
                panelId={panelId}
                inline={inline}
                menu={menu}
                childCount={
                  childrenOf && item.count !== undefined
                    ? t("collection.childCount", {
                        label: childrenOf.label,
                        total: item.count,
                      })
                    : null
                }
                busy={busy}
                runningKey={running?.id === item.id ? running.key : null}
                notice={notices[item.id]}
                onToggle={childrenOf ? () => toggle(item.id) : undefined}
                toggleLabel={
                  childrenOf
                    ? t("collection.childList", {
                        title: item.title,
                        label: childrenOf.label,
                      })
                    : ""
                }
              >
                {childrenOf && open ? (
                  <CollectionChildren
                    id={panelId}
                    plugin={plugin}
                    descriptor={childrenOf}
                    item={item}
                    sessionId={place}
                    preview={preview}
                    busy={busy}
                    onAdd={
                      childrenOf.createCommand
                        ? (from) => addChild(item, from)
                        : undefined
                    }
                    onAsk={ask}
                    onDelete={async (args, done) => {
                      if (!childrenOf.deleteCommand) return false;
                      say(item.id, null);
                      const outcome = await change(
                        childrenOf.deleteCommand,
                        args,
                      );
                      if (outcome.ok) setTold(done);
                      else say(item.id, { text: reasonOf(outcome) });
                      return outcome.ok;
                    }}
                    onEmptied={() => focusList([item.id])}
                  />
                ) : null}
              </ItemRow>
            );
          })}
        </ul>
      ) : null}
      {form ? (
        <PluginCommandDialog
          plugin={plugin}
          command={form.command}
          chat={chat}
          title={form.title}
          submitLabel={form.submitLabel}
          fixedArgs={form.fixedArgs}
          seed={form.seed}
          requiresChat={form.requiresChat}
          returnFocusTo={openedFrom}
          onSucceeded={form.onSucceeded}
          onClose={() => setForm(null)}
        />
      ) : null}
      {question ? (
        <QuestionDialog
          question={question}
          from={openedFrom}
          onClosed={() => setQuestion(null)}
        />
      ) : null}
    </section>
  );
}
