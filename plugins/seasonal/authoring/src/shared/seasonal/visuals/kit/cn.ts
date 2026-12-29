/** The paper kit combines literal CSS classes and optional class names. */
export function cn(...names: (string | undefined)[]) {
  return names.filter(Boolean).join(" ");
}
