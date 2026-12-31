# Plugin installation and setup

## Terms before installation

For terms that apply to the package itself, include an `installTerms` object
at the top level of `plugin.json`. Set `minApp` to a release that supports it.
Hosts with older strict manifest readers will refuse this member. Packages
without this member keep the ordinary native permission review.

```json
{
  "installTerms": {
    "en": "Installing this package binds you to the restrictions on use and redistribution in Section 2.",
    "es": "Al instalar este paquete aceptas las restricciones de uso y redistribución de la sección 2.",
    "files": ["docs/NOTICE.md", "docs/LICENSE.md"]
  }
}
```

Supply both summaries as nonempty plain lines of up to 320 characters.
State when the terms apply, what they cover and the relevant restrictions.
List one to four distinct package paths in reading order, up to 256 bytes
each. Use the exact case and forward slashes from `SHA256SUMS`. Each document
must be nonempty UTF-8 text of at most 64 KiB. Flock verifies the staged
manifest and documents and displays their text literally, offline. An invalid
declaration or unreadable document stops installation before confirmation.

On first install, replacement and upgrade, the operator can read and copy the
full documents in Settings. Continuing opens a native confirmation with the
publisher's summary, package SHA-256, permissions and upgrade warnings. Only
the explicit native install action approves the package. Both steps share the
ten-minute review deadline. Flock rechecks the staged files and registry before
any migration or launch. Cancelling leaves the previous version in place.

## Optional setup for a select setting

A `settings.schema` select can name a `setupCommand` with no form fields or
chat requirement. This needs the `ui` and `network` permissions. The host
passes `op`, `key`, `value` and, where required, `token` to that command.
Keep `status` and `review` read-only. Return one of the following states.

* `installed` supplies an offer token, `terms`, `requirements` and
  `downloadBytes` (estimated bytes without cached files). These terms govern
  the optional setup. Only an explicit `start` with the matching offer token
  may start work. Bind it to the activation, choice and terms.
* `preparing` supplies a run token for polling and cancellation. Use
  `stage` values `downloading`, `verifying`, `installing`, `checking` or
  `cancelling`. For downloads, distinguish `downloadKind` values `runtime`
  and `model` when applicable. Optional integer `percent` (0 to 100) measures
  the current stage or download kind. For per-file progress include **both**
  `fileIndex` (one-based) and `fileCount` on every download update. Restart
  the percentage only when the stage, kind or file changes. Omit unknown
  percentages. Return promptly from `start` and `cancel`.
* `ready` allows the host to save a pending choice through normal validation.
* `failed` supplies a `reason` of `network`, `storage`, `hardware`,
  `integrity`, `interrupted` or `unavailable`. Include the failed `stage`
  when known, using the same values as `preparing`. Only for `downloading`,
  optionally include `downloadKind`. Omit process output and error text.
  Older replies without a stage keep the last stage seen in that run.
  A retry requests a new review.
