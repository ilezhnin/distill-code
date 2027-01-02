# Voice

Reads replies aloud in Levocat Flock. Three voice types: Natural voices (Qwen3-TTS, on an NVIDIA graphics card), Russian
voices (Silero) and Compact (KittenTTS), both on the processor.

## Setup in Flock

Before installing Voice, review the [OpenRAIL terms](backend/presets/LICENSE.md) and
[redistribution notice](backend/presets/NOTICE.md) in the package confirmation.
On Windows x64 with Flock 0.6.5 or later, choose the voice type in Voice settings. Flock shows the
download estimate, hardware and terms in a dialog. Accept and prepare starts one background job. You can
cancel and review again to retry. Personal Silero voices require separate consent for
non-commercial use. Natural voices require acceptance of the bundled OpenRAIL terms.

The package includes the installers, wheel locks, the MIT Silero base model and
[third-party notices](build/THIRD-PARTY.md). Setup verifies the bundled model against its
SHA-256 pin while copying it after consent. Other models are separate downloads.
It uses Flock's managed Node to verify and extract uv 0.13.6 from the pinned Windows wheel.
uv installs managed CPython 3.12.16 without registering it or changing PATH. The selected
engine alone gets its pinned wheels and models. No developer tools are needed.

The `engine` selector and its dependent voice selectors share the fieldless `voice-setup`
command. Only the parent checks the saved choice on opening the page. Choosing a
different speaker also checks its prerequisites before the short settings validation.
Call `command.invoke` with `{ command: "voice-setup", args: { op, key, value, token? } }`.
The host owns the setting and saves a pending choice only after readiness and `settings.check`.

- `status` checks the selected files without downloading. `review` requests a new offer.
  An `installed` reply means the package needs setup. It includes `terms`, `requirements`,
  `downloadBytes` (approximate transfer for an empty cache, excluding the package)
  and a single-use offer token valid for ten minutes in this activation.
- Send `start` with that token only on explicit acceptance. A `preparing` reply carries
  the run token and stage. During downloads, `downloadKind` distinguishes `runtime` from
  `model`. Model progress includes `percent`, one-based `fileIndex` and `fileCount` across
  the model set, including files already cached. Poll `status`
  with the run token or use it with `cancel`. The worker has a one-hour deadline.
- `ready` follows integrity checks, a player probe and checks for the selected speaker
  and required graphics memory. Installation also exercises synthesis
  without playing sound. A `failed` reply has a bounded reason. A failed job retains
  its last public `stage` and, for downloads, `downloadKind`. No process output, paths
  or job tokens are returned on failure. Retry with a fresh review.

Setup checks format-2 receipts and copies reusable model files through their pinned hashes.
The 0.6.0 layout lacks those receipts. A missing or incompatible runtime gets a private
`v-XXXXXX` directory in the voice cache and a matching receipt directory in plugin data.
Only a verified replacement gets an atomic `<engine>-active.txt` pointer in that data
generation. Absence of the pointer selects the original 0.6.1 layout. Previous generations,
speaker data and settings stay in place. An `<engine>-preparing` marker reports an
interrupted installation after a restart. Retry starts a fresh review. After acceptance,
setup removes abandoned staging pairs only when their owner has exited, both pending
markers match the claim for this data root and no engine selects them. Unmarked directories
are left alone. Direct downloads can resume twice within a run and still require the full pin.

## Listening

Play beside a voice in the settings, and at a speaker or a recording in the Speakers tab, lets you hear it. Each of
them calls `clip-preview` with `{ action: "play" }` and one thing to hear, or with `{ action: "stop" }`:

| Argument | What is heard |
| --- | --- |
| `clip` | This recording of the library, with its loudness. |
| `speaker` | The Neutral recording of this speaker. |
| `qwenVoice` | The recording in the package that this natural voice is cloned from. No model is loaded, and Natural voices need not be set up. |
| `sileroVoice`, `voice` | One sentence that the engine says. The voice has to be of the voice type in use. |

A recording also needs an installed voice type, because its player does. The package holds no Python, so
`audio_sink_worker.py` runs with that of an installed runtime. It uses the interpreter, its standard library and the
sound interface of Windows, and neither a model nor a graphics card. Voice takes the first of Compact, Russian voices
and Natural voices that is installed and whole. Like every launch, this one waits until the runtime has been checked
against its receipt. Where only Natural voices are installed, that reads 9 GB, so Play can take up to a minute.

## Developer commands

```text
node build/pack.mjs OUT_DIR --version 0.7.1
node build/install-nano-runtime.mjs CACHE_DIR DATA_DIR [--verify]
node build/install-silero-runtime.mjs CACHE_DIR DATA_DIR [--personal] [--verify]
node build/install-qwen-runtime.mjs CACHE_DIR DATA_DIR [--from MODELS_DIR] [--verify]
node build/check-endings.mjs CACHE_DIR DATA_DIR --whisper DIR --out DIR [--control DIR]
```

The standalone CLI installers require [uv](https://docs.astral.sh/uv/).
Use matching cache and receipt paths for one generation. For the original layout, `CACHE_DIR`
is the folder `cache/plugins/voice` of the Flock data folder.

The original `DATA_DIR` is the active plugin data directory supplied by the host. Use an isolated cache and
data directory for tests. Set `FLOCK_VOICE_ENGINE_DIR` and `FLOCK_VOICE_DATA_DIR` to those directories
when running installed-engine tests. The installer builds a fresh Python 3.12 Windows x64 environment
in a directory ending in `-v2`. Older environments remain available for rollback. Verification reads
the complete SHA-256 inventory under plugin data before running Python. A missing or stale receipt
requires a fresh installation. Preserve the affected environment for review and use a clean cache.
The receipt detects cache changes while the data directory and bootstrap Python remain trusted.

Silero uses torch 2.16.0 for CPU. Qwen uses torch 2.16.0 and torchaudio 2.11.1 for CUDA 13.2.
Natural voices need a compatible NVIDIA card and [CUDA 13 driver](https://docs.nvidia.com/deploy/cuda-compatibility/latest/minor-version-compatibility.html).
Install into a clean cache when switching from the CUDA 12.8 runtime.

The packer defaults to 0.7.1. Use fresh output directories. Existing files are accepted only after
an identical readback. For rollback select the previously verified archive and its data generation.
For large transcript lists, supply a speaker ID and continue with the previous page's `next` hash
in `afterClip` while `more` is true.

## F-07 dependency review

The 2026-12-29 review covers stable CPython 3.12 Windows x64 wheels. PyPI lists no advisories
for the Silero or Nano pins. Both torch builds clear PYSEC-2026-139 and GHSA-rrmf-rvhw-rf47.
Voice 0.6.1 retains three reviewed Qwen exposures. Recheck them when compatible wheels ship.

| Advisory | Upstream limit | Disposition for Voice 0.6.1 |
| --- | --- | --- |
| [GHSA-p9cj-vqc4-6qf6](https://github.com/advisories/GHSA-p9cj-vqc4-6qf6) | Transformers 5.16.1 is the last release compatible with the speech tokenizer. The fix in 5.25.0 requires huggingface-hub >=2.4.0. [Faster Qwen3 TTS 0.5.4](https://pypi.org/project/faster-qwen3-tts/0.5.4/) still requires >=1.5.0,<2.0. The lock uses 1.33.0. | Voice never runs Transformers serve. It loads only local models with pinned SHA-256 hashes. |
| [GHSA-4j2p-28q2-5m79](https://github.com/advisories/GHSA-4j2p-28q2-5m79) and PYSEC-2026-3804 (same CVE) | qwen-tts-hf 0.1.1.post1 requires Accelerate ==1.12.0. The advisory covers versions through 1.14.0 and names no patched version. | Voice loads single-file safetensors for the model and speech tokenizer. It accepts no external checkpoint index or shard paths. |
| [GHSA-rr9w-vmjp-9cg9](https://github.com/advisories/GHSA-rr9w-vmjp-9cg9) | Gradio 6.34.0 requires Pillow >=8.0,<14.0. The latest wheel is 13.0.0, still affected. No patched release is listed. | Voice accepts WAV audio and text. It never processes images or calls ImageMath. |

The installer checks model weights against their SHA-256 pins. Workers load them offline.
Before each engine worker or player launch, Voice verifies the runtime file inventory and
SHA-256 hashes against a format-2 receipt in `DATA_DIR`. The Qwen inventory includes model files.
Workers communicate locally over stdio. qwen-tts-hf requires Gradio and its web dependencies,
but Voice starts no Gradio or other web server.

Transformers 5.17.0 through 5.20.2 apply the default RoPE initializer from qwen-tts-hf to Mimi.
It expects `config.rope_theta`, which Mimi stores in `config.rope_parameters`. From 5.21.0
through 5.24.1 the tokenizer fails earlier when it assigns to the read-only `MimiModel.upsample`.
The offline stress loader uses `RUAccent.normalize` from 1.5.8.3. Version 1.6 removes it
and 2.0 changes the loader API. Transformers 5.16.1 requires tokenizers <0.24.0, so the lock
uses 0.23.3. Numba 0.68.1 keeps Qwen on NumPy 2.5.5 (<2.6). Silero uses NumPy 2.6.0.

### Nano offline inference

Voice 0.6.1 uses an intentionally minimal [32-wheel lock](build/nano-requirements.lock.txt)
for offline CPU inference with ONNX Runtime and eSpeak NG. The 2026-12-29 review found
**zero security advisories** for those 32 pins. Repeat the review when the lock changes.

The installer uses `--no-deps` with hash-checked binary wheels. The worker loads
`kittenml.kittentts2_tiny.KittenTTS2Tiny` with local int8 weights. The lock omits 19 dependencies
for upstream CLI, UI, training and other unused features. They are optional for this worker.
`kittenml==0.9.9` declares them as requirements in its distribution metadata, so a bare
`uv pip check` exits 1 and reports all 19 missing. This exception covers only the 19 names
in the [Nano installer test](build/install-nano-runtime.test.mjs). A missing inference wheel
or a changed runtime still fails verification.

The offline check verified the four pinned model files and produced 120,000 bytes of PCM at
24 kHz. The installer checks the pinned versions and wheel records. Before launch, Voice checks
the runtime against its format-2 receipt. These checks cover the supported inference path only.

## Your own speakers

Since 0.5.0 a natural voice can follow a recording of yours instead of one from the package. In the settings choose
Natural voices and the voice Speaker from library. The actions of Voice build the library:

1. Add speaker gives a speaker a name and shows its ID.
2. Add recording takes a WAV file of that speaker and the exact words said in it: 16-bit PCM, mono or stereo, 16 to
   48 kHz, 1 to 30 seconds. Every speaker needs a neutral recording. Warm, excited, serious, sad and playful are
   optional: a reply in such a mood is spoken with its own recording, or else with the neutral one. Loudness makes a
   speaker up to 12 dB louder or quieter than the recording.
3. Choose who speaks picks the speaker for this chat or for the chats without their own.

A chat without a speaker stays silent, and so does a speaker without a neutral recording that is intact: no voice from
the package and no other speaker is heard instead. When nobody who is chosen could speak, Flock says so before it saves
the voice. Delete recording for good removes the file and its text, and ends the speech process, which still holds what
it made of the recording.

Your recordings and their texts stay on this computer, in the data folder of Voice. They are in no package, and the
speech process cannot reach the network.

## Licences

By obtaining, installing, using or redistributing the Voice package (.flockplugin) or any recording in it, you agree to comply with the use restrictions in Section 2 of LICENSE.md.

The package holds four recordings under OpenRAIL. Whoever redistributes it or a recording in it must include both
[LICENSE.md](backend/presets/LICENSE.md) and [NOTICE.md](backend/presets/NOTICE.md), and must require every recipient to
comply with Section 2 of LICENSE.md and to include both files when they redistribute.

The model of the natural voices, Qwen3-TTS 1.7B ru-stress, is published under Apache-2.0 and is not in the package. Its
author warns that part of its training texts comes from a collection without a stated licence, and asks to check this
before commercial use.

## Release text

The download page gets this text above the link, word for word, and `LICENSE.md` and `NOTICE.md` beside the package.

> By obtaining, installing, using or redistributing the Voice package (.flockplugin) or any recording in it, you agree to comply with the use restrictions in Section 2 of LICENSE.md.
>
> Voice 0.7.1 contains voice recordings under OpenRAIL. LICENSE.md and NOTICE.md are beside this file and inside it.
>
> The included Silero v5 CIS base model is distributed under MIT. See backend/setup/THIRD-PARTY.md.
>
> A natural voice can also follow a recording of your own. Such recordings and their texts stay on your computer and
> are in no package.
>
> The natural voices need an NVIDIA graphics card with 6.5 GB of free memory and a model that is installed apart. The
> model is published under Apache-2.0. Its author warns that part of its training texts comes from a collection without a
> stated licence, and asks to check this before commercial use.
>
> NOTICE.md:
>
> ```text
> Voice recordings in this folder
> masha-lively.wav, dima-warm.wav, sveta.wav and dima-low.wav come from the dataset "Dialogs"
> (langswap/dialogs-ru-emotional-conversations, revision 5dd116a5f3ae6ada90119b2ff1e38dc2d9b34120).
> Licensor: Ilya Shigabeev and Ilya Latyshev (Langswap). Licence: OpenRAIL, in full in LICENSE.md beside this file.
> Changed by us: the level, to a peak of -3 dBFS. Nothing else.
>
> Use restrictions
> By obtaining, installing, using or redistributing the Voice package (.flockplugin) or any recording in it, you agree to
> comply with the use restrictions in Section 2 of LICENSE.md. They apply to the recordings and to speech made with them.
> Section 2 forbids, among other things, breaking the law, exploiting or harming minors, spreading false information to
> harm others, defaming or harassing people, discrimination and medical advice. The list in LICENSE.md is the binding one.
>
> Redistribution
> If you redistribute the package or any recording in it, changed or not, you must
> (a) include both LICENSE.md and NOTICE.md, and
> (b) require every recipient, and everyone who redistributes after them, to comply with the use restrictions in Section 2
> of LICENSE.md and to include both LICENSE.md and NOTICE.md when they redistribute.
> Speech made with the recordings may be passed on only with a copy of LICENSE.md, and its recipients must be required to
> comply with the use restrictions in Section 2 of LICENSE.md. This follows from Section 3 of LICENSE.md.
> ```
