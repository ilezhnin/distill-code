# Windows setup

Flock builds and runs on Windows only. This lane takes a machine from nothing
to a running dev app and an installer:

- install or diagnose the native Windows prerequisites
- install pnpm dependencies and git hooks
- launch the Tauri dev app with `just dev-windows`
- build an NSIS or MSI installer with `just bundle`

Every `just` recipe here runs a script in `scripts\windows\`. Without `just`
on `PATH`, run the script directly from the repository root, for example:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts\windows\Doctor-Windows.ps1
```

| Recipe | Script |
| --- | --- |
| `just bootstrap-windows [install]` | `Bootstrap-Windows.ps1 [-Mode install]` |
| `just doctor-windows` | `Doctor-Windows.ps1` |
| `just setup-windows` | `Setup-Windows.ps1` |
| `just dev-windows` | `Dev-Windows.ps1` |
| `just bundle`, `just bundle-windows msi`, `just bundle-debug` | `Bundle-Windows.ps1 [-Bundle msi] [-Debug]` |
| `just tauri-check-windows` | `Tauri-Check-Windows.ps1` |
| `just ci-windows` | `CI-Windows.ps1` |
| `just test-windows-dev` | `Test-WindowsDev.ps1` |
| `just prune-build-cache [-Remove] [-Deep]` | `Prune-BuildCache-Windows.ps1 [-Remove] [-Deep]` |
| `just cleanup-windows [remove] [flags]` | `Cleanup-Windows.ps1 [-Mode remove] [flags]` |

## Fresh Machine Scope

Use normal PowerShell. You do not need a Visual Studio Developer PowerShell; the
Windows scripts load the Visual Studio build environment before running Cargo.

The repeatable entrypoint is `just`, but a completely fresh Windows machine
still needs two seed steps:

1. Install `just` once:

   ```powershell
   winget install --id Casey.Just -e
   ```

2. Get a checkout. If Git is not installed yet, install it once:

   ```powershell
   winget install --id Git.Git -e
   ```

   Then clone or open the repository. After you are in it,
   `bootstrap-windows` owns Git validation and repair like the other Windows
   prerequisites.

Open a fresh PowerShell after installing `just` or Git if the commands are not
visible on `PATH`.

## First Bootstrap

From the repo root:

```powershell
just bootstrap-windows
just bootstrap-windows install
```

`just bootstrap-windows` is check-only. It reports what is missing and prints
the exact remediation it expects.

`just bootstrap-windows install` installs missing prerequisites with WinGet and
may request one administrator prompt for Visual Studio Build Tools. Re-running
it is safe; installed tools are detected and reused.

Bootstrap installs or validates:

- Git and Git Bash
- Visual Studio Build Tools with MSVC C++ tools
- Microsoft Edge WebView2 Runtime
- Rust MSVC toolchain from `rust-toolchain.toml`
- `fnm`, Node, Corepack, and `pnpm@10.33.0`
- CMake
- Lefthook
- just

Bootstrap does not create or mutate user-level npm registry or TLS configuration.
The Windows setup/dev scripts talk to the public npm registry
(`https://registry.npmjs.org/`); registry and CA overrides left in the
environment by an older upstream setup are ignored for the run. If your
environment uses a registry mirror, proxy, or custom certificate authority,
configure those through your normal Node/npm tooling before running
`just setup-windows`. Never bypass TLS verification with `strict-ssl=false`.

Open a fresh PowerShell after install mode if PATH changes are not visible.

## Verify Readiness

After bootstrap install:

```powershell
just doctor-windows
```

Expected result: every check passes, including `npm ping` against the public
registry. A failure line names the command that fixes it.

## Setup

```powershell
just setup-windows
```

Setup installs pnpm dependencies and the Lefthook git hooks. Nothing else is
built ahead of time: the app installs the Claude Code and Codex bridges itself
at startup, from the versions pinned in `acp-tools.lock.json`, onto a managed
Node runtime pinned by `node-runtime.lock.json`.

## Before committing

Run focused checks for the change, commit and push, then watch the fork's CI.
Automatic checks cover secrets/private material, dependency vulnerabilities,
compilation, the public command contract and native command security. Compile
jobs are selected by changed paths: CSS-only changes do not run Rust. Unknown
build inputs run both compile jobs. Completion requires a green run for the
commit or a newer commit containing it.

`just ci` runs the critical gates locally. General unit tests, design-system
checks, formatting, benchmark campaigns and Playwright are manual tools. Use
`just regression` explicitly when full regression coverage is needed; it is
not a requirement for ordinary changes.

The prerequisites for a local `just ci` are:

```powershell
cargo install cargo-audit --version 0.22.2 --locked
lefthook install
```

Audits require network access. Gitleaks 8.30.1 is downloaded from its official
GitHub release on first use, verified against a pinned SHA-256 and cached in
the OS temporary directory. Source and credentials are never uploaded to the
scanner. Git hooks scan staged content and all history reachable from each
outgoing commit, including secrets removed in a later commit. Diagnostics
show locations and rule names, never matched values. Reviewed historical
fixture exceptions are exact fingerprints in `.gitleaksignore`.

Hooks never compile, run functional suites, stash, rewrite or stage files.
Missing scanners and failed checks block publication; do not bypass them with
local overrides or `--no-verify` unless the operator explicitly instructs a
bypass (for example during a scanner outage or confirmed false positive). For manual Playwright runs, install its
browser once with `pnpm exec playwright install chromium`.

## Where Build State Lives

The Rust/Tauri build cache is by far the largest thing this lane creates: a
debug build of the workspace is 30-60 GB (dependency objects, incremental
cache, debug info). It is written **inside the checkout**, so it lands on
whatever drive you cloned to:

```text
<repo>\src-tauri\target
```

Set `FLOCK_TAURI_CARGO_TARGET_DIR` (a user-level environment variable) to move
it somewhere else; `DISTILL_TAURI_CARGO_TARGET_DIR`, the variable's earlier
name, is still read when the new one is unset. Do not point it at the system
drive: earlier versions defaulted to `%LOCALAPPDATA%\berd-tauri\cargo-target`
and routinely filled C:. The launcher warns when the resolved target dir is on
the system drive.

Only small dev state stays under `%LOCALAPPDATA%\flock-dev` (the generated
Tauri dev config and launch locks; `FLOCK_DEV_ROOT` moves it). A
`%LOCALAPPDATA%\distill-dev` folder left by an earlier checkout holds nothing
worth keeping and can be deleted.

To reclaim space without uninstalling the toolchain:

```powershell
just prune-build-cache                 # dry run: what would be reclaimed
just prune-build-cache -Remove         # incremental cache + interrupted-build leftovers
just prune-build-cache -Remove -Deep   # also the whole target dir (full rebuild)
```

Without `just` on PATH, call the script directly:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts\windows\Prune-BuildCache-Windows.ps1 -Remove
```

It only removes output it can regenerate, and refuses to run while `cargo`,
`rustc` or the app (`levocat-flock`) is alive. Anything it does not recognize
is printed as a
`keep` line and left alone.

`just cleanup-windows` is the uninstall lane instead: it removes
`node_modules`, git hooks and, with `-All`, the shared toolchain.

## Launch The Native App

```powershell
just dev-windows
```

`just dev-windows` builds `flockctl.exe` and `flock-monitor.exe`, points the app
at this repository's `distro\` for bundled agents and skills, and starts Tauri
dev mode.

Expected result:

- Vite starts on a port derived from the checkout path
- `levocat-flock.exe` launches from the Tauri cargo target as the Levocat
  Flock window
- on launch the app installs the pinned Claude Code and Codex bridges onto the
  managed Node runtime (the first launch downloads both); later launches reuse
  them until a pin changes

`scripts\windows\Launch-Flock.ps1 -InstallShortcut` puts a "Levocat Flock Dev"
shortcut on the desktop that runs the same launch from Explorer. That launcher
builds with `flockctl` only: unlike `just dev-windows` it does not enable
`app-test-driver`, so a shortcut-launched app exposes no
UI-driving socket (see [docs/app-e2e.md](app-e2e.md)).

The launcher also starts `tauri dev` with `--no-watch`. It is the app agents
work on Flock from, and with the Rust watcher on, an agent saving a file
under `src-tauri` rebuilds and relaunches the app it runs in, which ends its
turn. Rust changes reach the app on the next launch; pass `-Watch` to get the
rebuild-on-save back. `just dev-windows` keeps the watcher, and
`FLOCK_DEV_NO_WATCH=1` turns it off there too.

For an app that runs benchmark waves, `-Optimized` builds the app's own crates
at opt-level 2, as the dependencies already are, under the same dev identity,
app folders and flockctl endpoint. The setting goes on that launch's cargo
command line (`scripts\windows\cargo-optimized.cmd` as the Tauri runner), not
into the environment, so builds and tests started from the app's terminals and
agents keep the unoptimized profile, where the debug stack-depth checks run.
The first optimized launch, and each one after a change to the app crate,
compiles that crate again: a heavy build, so keep it out of measurement runs.
Both modes write the same app binary and library files, so switching between
optimized and plain launches compiles the app crate again too (from that
mode's incremental cache). `-Optimized` cannot be combined with `-Watch`.

## Build An Installer

```powershell
just bundle                 # NSIS
just bundle-windows msi     # MSI
just bundle-debug           # NSIS with WebView devtools
```

The bundle script installs locked dependencies, stages `flockctl` and
`flock-monitor` as `*-x86_64-pc-windows-msvc.exe` sidecars, runs `tauri build`
for that target and prints the installer path under
`<target>\x86_64-pc-windows-msvc\release\bundle\`: the installer is named
after the product, `Levocat Flock_<version>_x64-setup.exe` (NSIS), and
installs `levocat-flock.exe` with `flockctl.exe` and `flock-monitor.exe`
beside it. Installers are unsigned.

An update can be installed while monitors run their jobs. The installer
closes the app, as before, and moves the running tools aside into the
install folder's `superseded\` subfolder instead of stopping them. Those
monitors finish on their old binary, and new ones start on the new binary.
Interactive, passive (`/P`) and silent (`/S`) installs go through without a
prompt about it. A later install or the uninstaller deletes `superseded\`
files whose monitors have ended.

## Upgrading from Distill

The app was called Distill before it became Levocat Flock. An installed
Distill and the Levocat Flock installer do not know about each other: the
NSIS installer is keyed by product name, so it installs Levocat Flock side by
side instead of replacing Distill. Upgrade in this order:

1. Close Distill, including monitors it started (see below).
2. Run `Levocat Flock_<version>_x64-setup.exe`.
3. Uninstall the Distill entry under Settings > Apps (Add/Remove Programs) by
   hand, and never start the old build again. Both builds would use the same
   `~/.distill` folder with different migration sets, and the old one would
   write over what the new one has already adopted.

What the first start of Levocat Flock does:

- **Identifier folders.** Everything the OS keys by the application
  identifier (`%APPDATA%\com.levocat.distill`,
  `%LOCALAPPDATA%\com.levocat.distill`, and the `.dev` pair for dev builds) is
  renamed once to `com.levocat.flock`. If Distill is still running and holds
  those folders open, Levocat Flock waits a few seconds, then refuses to start
  and names the folder; nothing is changed in that case. Close Distill and
  start again.
- **The data folder.** `~/.distill` is adopted in place through the
  `root-path` pointer: nothing is moved or copied, and the pointer records the
  folder so every later start finds it. A fresh install uses `~/.flock`
  instead. Inside the folder, the `distillBundled` marker on installed help
  skills becomes `flockBundled`, the retired `distill-help` and
  `distill-monitor` skill copies make way for `flock-help` and
  `flock-monitor`, and the old `distill-sounds-N.mp3` notification sound ids
  are mapped to the new names. Project folders keep their `.distill/` name.
- **Developer variables.** `FLOCK_ROOT` is the new override, and
  `DISTILL_ROOT` is still read when it is unset. The same holds for the other
  variables a developer sets by hand: `DISTILL_TAURI_CARGO_TARGET_DIR`,
  `DISTILL_DISTRO_DIR`, `DISTILL_DEV_ROOT`, `DISTILLCTL_LOCK`,
  `DISTILLCTL_BIN` and `DISTILL_MONITOR_BIN` are read behind their `FLOCK_*`
  spellings. The variables only the repository's own scripts set were renamed
  outright.
- **Tools.** `flockctl` and `flock-monitor` replace `distillctl` and
  `distill-monitor`; the old names remain on every agent session's `PATH` as
  shims that run the new binaries, so installed skills and old transcripts
  keep working. Session links of the form `distill://session/<id>` still
  open; new ones are written as `flock://session/<id>`.
- **Monitors.** A monitor started by the old build cannot deliver after the
  identifier folders are renamed: it is still talking to the old app. Stop
  such monitors with `flock-monitor stop --session-id <id> --state-key <key>`
  (the monitor state folder and delivery ids did not change, so they are
  found) and start them again from the new build. Output the old monitor
  could not deliver stays in its pending file, and a monitor started again
  with the same state key delivers it.

Check `flock.log` in the root's `logs/` folder after the first start for the
adoption lines; a second start logs none of them.

## Validation Commands

Use these when changing the Windows lane or verifying a machine:

```powershell
just doctor-windows
just setup-windows
just tauri-check-windows
just test-windows-dev
```

`tauri-check-windows` runs Windows-native Rust/Tauri checks with external
sidecars disabled. `test-windows-dev` covers focused Windows script path, stamp,
and cleanup helpers. `ci-windows` runs the managed Node runtime and bridge
tests that need a real Windows host, plus Windows clippy.

## Cleanup And Reset

Cleanup is dry-run by default:

```powershell
just cleanup-windows
```

Default removal deletes the local dev caches (`%LOCALAPPDATA%\flock-dev` and
the Tauri cargo target) and generated repo setup/dev artifacts: root
`node_modules`, root `.pnpm-store`, root `dist`, and the Lefthook-managed
`pre-commit` and `pre-push` hooks:

```powershell
just cleanup-windows remove -Yes
```

Everything beyond the default removal touches software shared with other
projects (global Node state, rustup toolchains, CMake, just, ...), so
those categories require a second acknowledgment: `-YesShared` in addition to
`-Yes`.

Node state covers Corepack's pnpm cache, an npm-global pnpm fallback if
bootstrap used it, fnm transient shell directories, and the fnm-managed Node
version pinned by this lane. Disabling Corepack shims and uninstalling
npm-global pnpm affects every repo on the machine that uses them:

```powershell
just cleanup-windows remove -Yes -YesShared -IncludeNodeState
```

Use `-All` to select every optional cleanup group except the WebView2 Runtime.
User npm registry and certificate settings are not included because bootstrap does
not own machine-level npm configuration:

```powershell
just cleanup-windows remove -All -Yes -YesShared
```

Shared developer tools can also be selected individually:

```powershell
just cleanup-windows remove -Yes -YesShared -IncludeNodeState -IncludeSharedTools -IncludeVisualStudioBuildTools
```

`-IncludeSharedTools` covers rustup (via `rustup self uninstall`, which also
removes `~\.cargo` and `~\.rustup`), fnm, CMake, just, and Lefthook. Git is intentionally retained because the Windows
onboarding lane still needs it to manage the checkout. Visual Studio Build
Tools is separate because uninstalling it is more disruptive and may require
elevation.

The WebView2 Runtime is OS-level infrastructure shared by Teams, Outlook, and
every other WebView2 app, so it is excluded from `-All` and only removed with
an explicit `-IncludeWebView2`:

```powershell
just cleanup-windows remove -Yes -YesShared -IncludeWebView2
```

## Troubleshooting

If `just` is not recognized, open a new PowerShell after installing it. WinGet
usually installs it under:

```text
%LOCALAPPDATA%\Microsoft\WinGet\Packages\Casey.Just_Microsoft.Winget.Source_8wekyb3d8bbwe\just.exe
```

If `pnpm` fails with `running scripts is disabled on this system`, use
`pnpm.cmd` for manual commands. The `just` recipes already run PowerShell with
execution-policy bypass where needed.

If MSVC or `link.exe` is missing, rerun:

```powershell
just bootstrap-windows install
```

Install mode may request an administrator prompt to repair Visual Studio Build
Tools with the C++ workload.

If dependencies or the dev cache look stale, reset the local Windows state:

```powershell
just cleanup-windows remove -Yes
just setup-windows
```

If an agent session will not start, check the app log at
`<root>\logs\flock.log` (`%USERPROFILE%\.flock\logs\flock.log`, or under
`.distill` on an install upgraded from Distill; the start logs `App log:` with
the exact path, right after `Flock root:`); each harness's stderr is logged
there prefixed with its id, such as `[claude-acp]`. Logs an older build wrote
under `%LOCALAPPDATA%\com.levocat.flock\logs\` stay there.

When a memory request fails, the app tries it again for up to five seconds
(Windows grows a system-managed page file while the commit charge is at its
limit) and appends the failure to `allocation-failures.log` in the same
folder: the request size, the thread, the build's PE timestamp, the call stack
as `module+offset` lines that the PDB of that build resolves, and whether a
retry served it. A request that still fails ends the process the way Rust
always does, with `0xc0000409` in the Windows log and nothing in `flock.log`,
so check this file when the app vanishes. A small failed size means the
machine ran out of memory; a huge one is a bug in the caller.

Read and write Flock's state from an agent session only under the root. A
process started from the Claude desktop app (every Claude Code session's
shell, and whatever it launches) sees `%LOCALAPPDATA%` and `%APPDATA%` through
that app's package redirection, `%LOCALAPPDATA%\Packages\Claude_…\LocalCache\`:
a merged view in which a file such a process once wrote hides the real one
from every later such process, while the app the operator runs keeps using the
real file. A dev app started from such a session gets its own copy of the
identifier-keyed folders but shares the root (unless `FLOCK_ROOT` points it
elsewhere), so it is not the app the operator is running, yet its `flockctl/`
discovery file lands in the root's `flockctl/` beside the operator's, under
its own pid; each instance names its own file to the sessions it starts
through `FLOCKCTL_LOCK`. Files an older build wrote under
`%LOCALAPPDATA%\<identifier>\flockctl\` are swept once their instance is gone.

If you want a full fresh-machine reset after testing, review the cleanup dry run
first, then run the full reset command from the cleanup section.
