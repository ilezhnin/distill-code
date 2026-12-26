# Voice

Reads replies aloud in Levocat Flock. Three voice types: Natural voices (Qwen3-TTS, on an NVIDIA graphics card), Russian
voices (Silero) and Compact (KittenTTS), both on the processor.

```text
node build/pack.mjs OUT_DIR --version 0.5.0
node build/install-qwen-runtime.mjs CACHE_DIR [--from MODELS_DIR] [--verify]
```

The package holds no model. `CACHE_DIR` is the folder `cache/plugins/voice` of the Flock data folder. The installer needs
[uv](https://docs.astral.sh/uv/) and about 13 GB, shows the terms and asks before it does anything.

To go back to 0.4.0, use Rollback, and before Uninstall: an uninstall keeps the data of 0.5.0, which 0.4.0 refuses.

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
> Voice 0.5.0 contains voice recordings under OpenRAIL. LICENSE.md and NOTICE.md are beside this file and inside it.
>
> To go back to 0.4.0, use Rollback, and before Uninstall: an uninstall keeps the data of 0.5.0, which 0.4.0 refuses.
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
