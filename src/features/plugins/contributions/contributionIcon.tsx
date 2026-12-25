import {
  AudioLines,
  Bell,
  Eye,
  MessageSquare,
  Mic,
  Puzzle,
  Sparkles,
  Volume2,
  Zap,
  type LucideIcon,
} from "lucide-react";
import type { PluginContributionIcon } from "../api/plugins";

const ICONS: Record<PluginContributionIcon, LucideIcon> = {
  audio: AudioLines,
  bell: Bell,
  bolt: Zap,
  eye: Eye,
  message: MessageSquare,
  microphone: Mic,
  sparkles: Sparkles,
  volume: Volume2,
};

/**
 * The icon a contribution names, drawn from the app's own set. A plugin
 * never supplies artwork or markup: a name the app does not have gets the
 * plugin mark.
 */
export function ContributionIcon({
  icon,
  className,
}: {
  icon?: PluginContributionIcon;
  className?: string;
}) {
  const Icon = (icon && ICONS[icon]) || Puzzle;
  return <Icon aria-hidden="true" className={className} />;
}
