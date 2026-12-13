import { useEffect } from "react";
import { startConductorNoticeRelay } from "./conductorNoticeRelay";
import { startScratchRecovery } from "./scratchRecovery";
import { useConductorGraphSync } from "./useConductorGraphSync";
import { useMonitorJobWatch } from "./useMonitorJobWatch";

export function ConductorGraphSync() {
  useConductorGraphSync();
  useMonitorJobWatch();
  useEffect(startScratchRecovery, []);
  useEffect(() => startConductorNoticeRelay(), []);
  return null;
}
