import { CompanionStore } from "./store.mjs";
import { Refusal } from "../src/refusal.mjs";

// The host promotes the entire staging generation only on success.
export function migrate({ from, to, dataDir }, schema, active) {
  if (active)
    throw new Refusal("active", "Deactivate Companions before upgrading.");
  const supported =
    (to === 4 && [1, 2, 3].includes(from)) ||
    (to === 3 && [1, 2].includes(from)) || (to === 2 && from === 1);
  if (to !== schema || !supported) {
    throw new Refusal(
      "unsupported_migration",
      "This data upgrade is not supported.",
    );
  }
  CompanionStore.upgrade(dataDir, from);
  return { dataSchema: to };
}
