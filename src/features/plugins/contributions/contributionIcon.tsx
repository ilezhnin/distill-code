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
import type { ComponentType, FunctionComponent } from "react";
import { StopCircleFilledIcon } from "@/shared/ui/icons/StopCircleFilledIcon";
import type { PluginActiveIcon, PluginContributionIcon } from "../api/plugins";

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

const ACTIVE_ICONS: Record<
  PluginActiveIcon,
  ComponentType<{ className?: string }>
> = {
  stop: StopCircleFilledIcon,
};

/** What an action shows while it runs: the stop mark unless it names another. */
export function ActiveContributionIcon({
  icon = "stop",
  className,
}: {
  icon?: PluginActiveIcon;
  className?: string;
}) {
  const Icon = ACTIVE_ICONS[icon];
  return <Icon className={className} />;
}

type IconComponent = FunctionComponent<{ className?: string }>;
const COMPONENTS = new Map<PluginContributionIcon | undefined, IconComponent>();

/**
 * The same icon as a component, for a place that takes one. Each name gets
 * one component for the life of the app.
 */
export function contributionIconComponent(
  icon?: PluginContributionIcon,
): IconComponent {
  let component = COMPONENTS.get(icon);
  if (!component) {
    component = ({ className }) => (
      <ContributionIcon icon={icon} className={className} />
    );
    COMPONENTS.set(icon, component);
  }
  return component;
}
