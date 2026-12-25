// What must not be heard beside the published standards the filter knows by
// itself (code fences, escape codes, SSML).

const TOKEN = "A-Za-z0-9_-";

/** @type {import("../src/filter/filter.mjs").Grammar} */
export const GRAMMAR = {
  // Provisional: the host API reserves a marker and has not fixed its form.
  marker: { open: "[[voice:", close: "]]", position: "anywhere" },
  controlElements: [
    "think",
    "thinking",
    "reasoning",
    "system-reminder",
    "tool_call",
    "tool_use",
    "tool_result",
    "function_calls",
    "function_results",
  ],
  toolPayloads: [
    { open: "<|tool_call_begin|>", close: "<|tool_call_end|>" },
    { open: "<|tool_calls_begin|>", close: "<|tool_calls_end|>" },
  ],
  // KittenTTS 2 Nano has no tags of its own.
  engineTags: [],
  credentials: [
    { prefix: "sk-", alphabet: TOKEN, min: 20 },
    { prefix: "ghp_", alphabet: "A-Za-z0-9", min: 20 },
    { prefix: "gho_", alphabet: "A-Za-z0-9", min: 20 },
    { prefix: "ghs_", alphabet: "A-Za-z0-9", min: 20 },
    { prefix: "github_pat_", alphabet: "A-Za-z0-9_", min: 20 },
    { prefix: "glpat-", alphabet: TOKEN, min: 16 },
    { prefix: "hf_", alphabet: "A-Za-z0-9", min: 20 },
    { prefix: "xoxb-", alphabet: "A-Za-z0-9-", min: 16 },
    { prefix: "xoxp-", alphabet: "A-Za-z0-9-", min: 16 },
    { prefix: "AIza", alphabet: TOKEN, min: 30 },
    { prefix: "AKIA", alphabet: "A-Z0-9", min: 16 },
    { prefix: "eyJ", alphabet: "A-Za-z0-9_.-", min: 30 },
    { label: "PRIVATE KEY" },
    { label: "RSA PRIVATE KEY" },
    { label: "EC PRIVATE KEY" },
    { label: "OPENSSH PRIVATE KEY" },
    { label: "ENCRYPTED PRIVATE KEY" },
    { label: "PGP PRIVATE KEY BLOCK" },
  ],
};
