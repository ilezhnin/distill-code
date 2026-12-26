import { CompanionStore } from "./store.mjs";
import { Refusal } from "../src/refusal.mjs";

// The host promotes the entire staging generation only on success.
export function migrate({ from, to, dataDir }, schema, active) {
  if (active)
    throw new Refusal("active", "Deactivate Companions before upgrading.");
  if (from !== 1 || to !== 2 || to !== schema) {
    throw new Refusal(
      "unsupported_migration",
      "This data upgrade is not supported.",
    );
  }
  CompanionStore.upgrade(dataDir);
  return { dataSchema: to };
}
