import { useState } from "react";
import { Pencil, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { StoppedMessages } from "../hooks/useMessageQueue";
import { messagePreviewText } from "../lib/messagePreviewText";
import type { StoppedMessage } from "../stores/chatStore";

const ICON_BUTTON_CLASS =
  "shrink-0 rounded-full p-0.5 text-current opacity-75 hover:opacity-100";

/** What the message says or, without words, the skills and files it carries. */
function rowText({
  text,
  attachments,
  sendOptions,
}: StoppedMessage["payload"]) {
  return (
    messagePreviewText(text).trim() ||
    [
      ...(sendOptions?.chips ?? []).map((chip) => chip.label),
      ...(attachments ?? []).map((attachment) => attachment.name),
    ].join(", ")
  );
}

/** Skills alone do not come back into the composer, words and files do. */
function isEditable({
  text,
  attachments,
  sendOptions,
}: StoppedMessage["payload"]) {
  return Boolean(
    (sendOptions?.displayText ?? text).trim() || attachments?.length,
  );
}

/**
 * The messages the operator stopped before they were sent. Each stays above the
 * queue until they send it, take it back into the composer or remove it.
 */
export function StoppedMessageRows({
  stopped,
  canEdit,
  onEdit,
}: {
  stopped: StoppedMessages;
  /** Whether the composer is empty, so that a message can go back into it. */
  canEdit: boolean;
  onEdit: (message: StoppedMessage) => void;
}) {
  const { t } = useTranslation("chat");
  const [editRefused, setEditRefused] = useState(false);
  return (
    <section
      aria-label={t("queue.stoppedTitle")}
      data-slot="stopped-messages"
      className="-mx-1 mb-2 flex max-h-36 flex-col gap-1.5 overflow-y-auto rounded-xs bg-surface-chat-responding-pill-bg p-1.5 text-surface-chat-responding-pill-fg shadow-[var(--shadow-chat)]"
    >
      {stopped.messages.map((message) => (
        <div
          key={message.recordId}
          data-slot="stopped-message"
          className="flex items-center gap-2"
        >
          <span className="shrink-0 pl-1.5 text-xs font-medium">
            {t("queue.stoppedLabel")}
          </span>
          <span className="flex-1 truncate text-sm opacity-75">
            {rowText(message.payload)}
          </span>
          <button
            type="button"
            onClick={() => stopped.resend(message.recordId)}
            className="inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium text-current opacity-75 hover:bg-surface-chat-responding-pill-fg/15 hover:opacity-100"
            title={t("queue.stoppedSendHint")}
          >
            {t("common:actions.send")}
          </button>
          {isEditable(message.payload) ? (
            <button
              type="button"
              onClick={() => {
                setEditRefused(!canEdit);
                if (canEdit) onEdit(message);
              }}
              className={ICON_BUTTON_CLASS}
              aria-label={t("queue.stoppedEdit")}
              title={t("queue.stoppedEdit")}
            >
              <Pencil className="size-3.5" aria-hidden="true" />
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => stopped.remove(message.recordId)}
            className={ICON_BUTTON_CLASS}
            aria-label={t("queue.stoppedRemove")}
            title={t("queue.stoppedRemove")}
          >
            <X className="size-3.5" aria-hidden="true" />
          </button>
        </div>
      ))}
      {editRefused && !canEdit ? (
        <p role="alert" className="px-2 pb-0.5 text-[11px] opacity-80">
          {t("queue.stoppedEditRefused")}
        </p>
      ) : null}
    </section>
  );
}
