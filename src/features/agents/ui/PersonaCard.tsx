import { memo } from "react";
import { useTranslation } from "react-i18next";
import {
  IconCopy,
  IconDownload,
  IconShare,
  IconPencil,
  IconTrash,
} from "@tabler/icons-react";
import {
  PortraitTile,
  PortraitTileMenu,
  PORTRAIT_IMAGE_CLASS,
} from "@/shared/ui/portrait-tile";
import { AgentTileButton } from "@/shared/ui/agent-tile-button";
import { DropdownMenuItem } from "@/shared/ui/dropdown-menu";
import { useAvatarImage, useAvatarMedia } from "@/shared/hooks/useAvatarSrc";
import type { Persona } from "@/shared/types/agents";
import {
  canDeletePersona,
  canEditPersona,
  getRealPersonaDescription,
} from "@/features/agents/lib/personaPresentation";
import { resolveAgentIcon } from "@/features/agents/lib/resolveAgentIcon";
import { getAgentAvatarTransitionName } from "@/features/agents/lib/agentViewTransitions";

interface PersonaCardProps {
  persona: Persona;
  onSelect?: (persona: Persona) => void;
  onStartChat?: (persona: Persona) => void;
  onEdit?: (persona: Persona) => void;
  onDuplicate?: (persona: Persona) => void;
  onDelete?: (persona: Persona) => void;

  onExport?: (persona: Persona) => void | Promise<void>;
  onShare?: (persona: Persona) => void;

  isActive?: boolean;
}

/**
 * Agents-page persona tile. Layout matches Figma 916:17434:
 *   - Large illustrated PNG avatar (square, ~260px)
 *   - Horizontal divider
 *   - Name in a small pill chip
 *   - 2-line description below
 *
 * The avatar is a deterministic 1-of-4 PNG keyed off persona.id.
 */
export const PersonaCard = memo(function PersonaCard({
  persona,
  onSelect,
  onStartChat,
  onEdit,
  onDuplicate,
  onDelete,
  onExport,
  onShare,
  isActive = false,
}: PersonaCardProps) {
  const { t } = useTranslation(["agents", "common"]);

  const avatarMedia = useAvatarMedia(persona.avatar);
  const avatarImage = useAvatarImage(persona.avatar);
  const staticAvatarSrc =
    avatarImage ??
    avatarMedia?.posterSrc ??
    (avatarMedia?.mediaType === "image" ? avatarMedia.src : undefined);
  const fallbackIconSrc = resolveAgentIcon(persona.id);
  const isEditable = canEditPersona(persona);
  const isDeletable = canDeletePersona(persona);
  const avatarTransitionName = getAgentAvatarTransitionName(persona.id);

  return (
    <PortraitTile
      title={persona.displayName}
      description={getRealPersonaDescription(persona) ?? persona.systemPrompt}
      avatarTransitionName={avatarTransitionName}
      isActive={isActive}
      portrait={
        <img
          alt={staticAvatarSrc ? persona.displayName : ""}
          aria-hidden={staticAvatarSrc ? undefined : true}
          src={staticAvatarSrc ?? fallbackIconSrc}
          loading="lazy"
          decoding="async"
          className={PORTRAIT_IMAGE_CLASS}
        />
      }
      actions={
        onSelect || onStartChat ? (
          <>
            {onSelect ? (
              <AgentTileButton
                type="button"
                size="sm"
                onClick={() => onSelect(persona)}
                aria-label={t("card.viewAria", { name: persona.displayName })}
                className="pointer-events-auto"
              >
                {t("card.view")}
              </AgentTileButton>
            ) : null}
            {onStartChat ? (
              <AgentTileButton
                type="button"
                size="sm"
                onClick={() => onStartChat(persona)}
                aria-label={t("card.chatAria", { name: persona.displayName })}
                className="pointer-events-auto"
              >
                {t("card.chat")}
              </AgentTileButton>
            ) : null}
          </>
        ) : null
      }
      menu={
        <PortraitTileMenu label={t("card.options")}>
          {isEditable && (
            <DropdownMenuItem onSelect={() => onEdit?.(persona)}>
              <IconPencil className="size-3.5" />
              {t("common:actions.edit")}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onSelect={() => onDuplicate?.(persona)}>
            <IconCopy className="size-3.5" />
            {t("common:actions.duplicate")}
          </DropdownMenuItem>

          {onShare ? (
            <DropdownMenuItem onSelect={() => onShare(persona)}>
              <IconShare className="size-3.5" />
              {t("share.action")}
            </DropdownMenuItem>
          ) : onExport ? (
            <DropdownMenuItem onSelect={() => void onExport(persona)}>
              <IconDownload className="size-3.5" />
              {t("common:actions.export")}
            </DropdownMenuItem>
          ) : null}

          {isDeletable && (
            <DropdownMenuItem
              variant="destructive"
              onSelect={() => onDelete?.(persona)}
            >
              <IconTrash className="size-3.5" />
              {t("common:actions.delete")}
            </DropdownMenuItem>
          )}
        </PortraitTileMenu>
      }
    />
  );
});
