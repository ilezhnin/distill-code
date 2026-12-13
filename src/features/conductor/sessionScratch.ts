import { getClient } from "@/shared/api/acpConnection";
import { isDesktopRuntime } from "@/shared/api/flockStore";
import { getPlatform } from "@/shared/lib/platform";

export function scratchAvailable() {
  return isDesktopRuntime() && getPlatform() === "windows";
}

/** The host inherits the parent's scope for ordinary children. Bind before any send. */
export async function bindSessionScratch(
  sessionId: string,
  parentSessionId: string,
  wave?: { waveId: string; rootRequestId: string },
) {
  if (!scratchAvailable()) return;
  const { host } = await getClient();
  const child = { sessionId, parentSessionId };
  await host.scratchBind(
    wave ? { ...child, conductorSessionId: parentSessionId, ...wave } : child,
  );
}
