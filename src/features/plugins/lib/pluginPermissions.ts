import {
  Activity,
  Bell,
  Eye,
  Globe,
  History,
  Keyboard,
  MessageSquare,
  Mic,
  Palette,
  Puzzle,
  Volume2,
  Send,
  Terminal,
  type LucideIcon,
} from "lucide-react";

/** What a permission from a manifest is, in the app's own words. */
export interface PluginPermission {
  titleKey: string;
  detailKey: string;
  icon: LucideIcon;
  /** Whether Flock holds the plugin to it, or only repeats its author. */
  enforced: boolean;
}

/** Manifest permission names to what they mean. */
export const PLUGIN_PERMISSIONS: Readonly<Record<string, PluginPermission>> = {
  ui: {
    titleKey: "permissions.ui.title",
    detailKey: "permissions.ui.detail",
    icon: Puzzle,
    enforced: true,
  },
  "chat.events:text": {
    titleKey: "permissions.chatEvents.title",
    detailKey: "permissions.chatEvents.detail",
    icon: MessageSquare,
    enforced: true,
  },
  "chat.message:read": {
    titleKey: "permissions.chatMessage.title",
    detailKey: "permissions.chatMessage.detail",
    icon: Eye,
    enforced: true,
  },
  "chat.input": {
    titleKey: "permissions.chatInput.title",
    detailKey: "permissions.chatInput.detail",
    icon: Keyboard,
    enforced: true,
  },
  "chat.history:read": {
    titleKey: "permissions.chatHistory.title",
    detailKey: "permissions.chatHistory.detail",
    icon: History,
    enforced: true,
  },
  "chat.send": {
    titleKey: "permissions.chatSend.title",
    detailKey: "permissions.chatSend.detail",
    icon: Send,
    enforced: true,
  },
  "chat.send:activity": {
    titleKey: "permissions.chatActivity.title",
    detailKey: "permissions.chatActivity.detail",
    icon: Activity,
    enforced: true,
  },
  notify: {
    titleKey: "permissions.notify.title",
    detailKey: "permissions.notify.detail",
    icon: Bell,
    enforced: true,
  },
  "decoration.render": {
    titleKey: "permissions.decorationRender.title",
    detailKey: "permissions.decorationRender.detail",
    icon: Palette,
    enforced: true,
  },
  "decoration.completion": {
    titleKey: "permissions.decorationCompletion.title",
    detailKey: "permissions.decorationCompletion.detail",
    icon: Volume2,
    enforced: true,
  },
  "device.audio": {
    titleKey: "permissions.deviceAudio.title",
    detailKey: "permissions.deviceAudio.detail",
    icon: Mic,
    enforced: false,
  },
  network: {
    titleKey: "permissions.network.title",
    detailKey: "permissions.network.detail",
    icon: Globe,
    enforced: false,
  },
  "process.spawn": {
    titleKey: "permissions.processSpawn.title",
    detailKey: "permissions.processSpawn.detail",
    icon: Terminal,
    enforced: false,
  },
  background: {
    titleKey: "permissions.background.title",
    detailKey: "permissions.background.detail",
    icon: Activity,
    enforced: false,
  },
};
