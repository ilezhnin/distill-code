import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { formatAcpErrorMessage } from "@/shared/api/acpErrors";
import { ConfirmDialog } from "@/shared/ui/confirm-dialog";
import type { ScratchMember } from "@/shared/api/hostTypes";
import { scratchAvailable } from "@/features/conductor/sessionScratch";
import {
  archivedScratch,
  confirmArchivedScratch,
  onScratchRelease,
} from "@/features/conductor/scratchRecovery";
import { Button } from "@/shared/ui/button";
import { SettingsRow } from "@/shared/ui/settings-row";
import { SettingsSection } from "@/shared/ui/settings-section";
import {
  type ChatSession,
  useChatSessionStore,
} from "@/features/chat/stores/chatSessionStore";
import { sessionActivityAt } from "@/features/chat/lib/sessionActivity";
import { getDisplaySessionTitle } from "@/features/chat/lib/sessionTitle";
import {
  listArchivedProjects,
  listProjects,
  type ProjectInfo,
} from "@/features/projects/api/projects";
import { useLocaleFormatting } from "@/shared/i18n";

export function ArchivedChatsSection() {
  const { t } = useTranslation(["settings", "common"]);
  const { formatRelativeTimeToNow } = useLocaleFormatting();
  const [target, setTarget] = useState<ScratchMember | null>(null);
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState(false);
  const archivedChats = useChatSessionStore((state) => state.sessions).filter(
    (session) => session.archivedAt,
  );
  const selected = archivedChats.find((s) => s.id === target?.sessionId);
  const [projectsById, setProjectsById] = useState<Map<string, ProjectInfo>>(
    new Map(),
  );

  useEffect(() => {
    if (!target) return;
    if (!selected) {
      setTarget(null);
      return;
    }
    return onScratchRelease((member, status) => {
      if (member.generation === target.generation && status === "completed") {
        setTarget(null);
        if (!busy) toast.success(t("chats.scratchCleared"));
      }
    });
  }, [target, selected, busy, t]);

  useEffect(() => {
    Promise.all([listProjects(), listArchivedProjects()])
      .then(([active, archived]) => {
        const next = new Map<string, ProjectInfo>();
        for (const project of [...active, ...archived]) {
          next.set(project.id, project);
        }
        setProjectsById(next);
      })
      .catch(() => setProjectsById(new Map()));
  }, []);

  async function handleRestoreChat(id: string) {
    setBusy(true);
    try {
      await useChatSessionStore.getState().unarchiveSession(id);
    } catch (err) {
      console.error("Failed to unarchive session in backend:", err);
      toast.error(formatAcpErrorMessage(err, t("chats.restoreFailed")));
    } finally {
      setBusy(false);
    }
  }

  async function requestCleanup(id: string) {
    setBusy(true);
    try {
      const member = await archivedScratch(id);
      setRetry(false);
      if (member) setTarget(member);
      else toast.info(t("chats.noScratch"));
    } catch (error) {
      toast.error(formatAcpErrorMessage(error, t("chats.scratchDeferred")));
    } finally {
      setBusy(false);
    }
  }

  async function confirmCleanup() {
    if (!target || busy) return;
    setBusy(true);
    try {
      const result = await confirmArchivedScratch(target);
      if (result?.status === "completed") {
        setTarget(null);
        toast.success(t("chats.scratchCleared"));
      } else if (
        !result &&
        (await archivedScratch(target.sessionId))?.generation !==
          target.generation
      ) {
        // Another host may have finished or replaced the selection.
        setTarget(null);
        toast.info(t("chats.scratchDeferred"));
      } else {
        setRetry(true);
      }
    } catch (error) {
      setRetry(true);
      toast.error(formatAcpErrorMessage(error, t("chats.scratchDeferred")));
    } finally {
      setBusy(false);
    }
  }

  function describeChat(session: ChatSession): string {
    const date = formatRelativeTimeToNow(sessionActivityAt(session));
    if (!session.projectId) {
      return date;
    }
    const project = projectsById.get(session.projectId);
    return project ? `${date} · ${project.name}` : date;
  }

  return (
    <SettingsSection title={t("chats.sectionTitle")}>
      {archivedChats.length === 0 ? (
        <p className="text-xs text-muted-foreground">{t("chats.empty")}</p>
      ) : null}
      {archivedChats.map((session) => (
        <SettingsRow
          key={session.id}
          density="compact"
          label={
            <span className="block truncate">
              {getDisplaySessionTitle(
                session.title,
                t("common:session.defaultTitle"),
              )}
            </span>
          }
          description={describeChat(session)}
          descriptionClassName="truncate"
          action={
            <>
              {/* An agent in a chat's session has no such folder of its own. */}
              {scratchAvailable() &&
                !session.executionOwner &&
                !session.harnessAgent && (
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => requestCleanup(session.id)}
                  >
                    {t("chats.clearScratch")}
                  </Button>
                )}
              <Button
                type="button"
                variant="outline"
                size="xs"
                disabled={busy}
                onClick={() => handleRestoreChat(session.id)}
                className="flex-shrink-0"
              >
                {t("common:actions.restore")}
              </Button>
            </>
          }
        />
      ))}
      <ConfirmDialog
        open={!!selected}
        onOpenChange={(open) => {
          if (!open) setTarget(null);
        }}
        isLoading={busy}
        title={t("chats.clearScratch")}
        description={
          <>
            {t("chats.scratchConfirm", {
              title: getDisplaySessionTitle(
                selected?.title ?? "",
                t("common:session.defaultTitle"),
              ),
            })}
            {retry && ` ${t("chats.scratchDeferred")}`}
          </>
        }
        cancelLabel={t(
          retry ? "common:actions.close" : "common:actions.cancel",
        )}
        confirmLabel={t(
          retry ? "common:actions.retry" : "common:actions.delete",
        )}
        onConfirm={confirmCleanup}
      />
    </SettingsSection>
  );
}
