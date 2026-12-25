import { automationPreviewTask } from "@/features/chat-automation/automationProtocol";
import {
  stripLeadingAnnotationMarker,
  stripProtocolFences,
} from "@/shared/lib/protocolFences";

export function messagePreviewText(text: string) {
  return stripProtocolFences(
    stripLeadingAnnotationMarker(automationPreviewTask(text), true),
    "preview",
  );
}
