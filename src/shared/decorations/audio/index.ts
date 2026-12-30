import {
  getNotificationSoundResource,
  playNotificationSound,
  SILENT_NOTIFICATION_SOUND,
  type NotificationSoundId,
} from "@/shared/notifications/notificationSounds";
import { sameKey, type Key } from "../contract";
import { readDecorationResource } from "../ipc";
import {
  getDecorationState,
  subscribeDecorationState,
  type ActiveDecoration,
} from "../store";

export interface DecorationCue {
  key: Key;
  id: string;
}

function current(
  { active, resuming } = getDecorationState(),
): ActiveDecoration | null {
  if (resuming) return null;
  if (active?.nextChangeMs != null && active.nextChangeMs <= Date.now()) {
    return null;
  }
  return active;
}

function audible(active: ActiveDecoration, id: string) {
  return (
    active.controls.soundEnabled &&
    active.controls.volume > 0 &&
    active.pack.completion?.cues.includes(id)
  );
}

/** One owner per notification subscription, shared across both channels. */
export function createCompletionAudio() {
  let lastSet: string | undefined;
  let next = 0;
  const playing = new Set<(active: ActiveDecoration | null) => void>();
  const unsubscribe = subscribeDecorationState(() => {
    const active = current();
    for (const update of playing) update(active);
  });

  function select(sound: NotificationSoundId): {
    ordinary: NotificationSoundId | null;
    decorationCue: DecorationCue | null;
  } {
    const silent = { ordinary: null, decorationCue: null };
    if (sound === SILENT_NOTIFICATION_SOUND) return silent;
    const state = getDecorationState();
    if (state.pendingMute) return silent;
    if (
      state.resuming &&
      state.active?.controls.soundEnabled &&
      state.active.pack.completion
    ) {
      return silent;
    }
    const active = current(state);
    const set = active?.pack.completion;
    if (!active?.controls.soundEnabled || !set) {
      return { ordinary: sound, decorationCue: null };
    }
    if (active.controls.volume === 0) return silent;
    const { key } = active;
    const identity = JSON.stringify([
      key.pluginId,
      key.contributionId,
      key.activationId,
      set.id,
      set.cues,
    ]);
    if (identity !== lastSet) {
      lastSet = identity;
      next = 0;
    }
    const id = set.cues[next];
    next = (next + 1) % set.cues.length;
    return { ordinary: null, decorationCue: { key, id } };
  }

  function play({ key, id }: DecorationCue) {
    const selected = current();
    if (!selected || !sameKey(key, selected.key) || !audible(selected, id))
      return;
    const pack = selected.pack;
    let requested = key;
    let started = false;
    let player: HTMLAudioElement | undefined;
    let url: string | undefined;

    function release() {
      if (!playing.delete(update)) return;
      if (player) {
        player.onended = null;
        player.onerror = null;
        player.pause();
        player.removeAttribute("src");
        player.load();
      }
      if (url) URL.revokeObjectURL(url);
    }

    function failed() {
      if (!playing.has(update)) return;
      release();
      console.warn("The completion cue could not be loaded or played.");
    }

    function update(active: ActiveDecoration | null) {
      if (!active || active.pack !== pack || !audible(active, id)) {
        release();
      } else if (player) {
        if (!started && !sameKey(active.key, requested)) release();
        else player.volume = active.controls.volume;
      } else if (!sameKey(active.key, requested)) {
        // Reissue an unfinished read under the new approval without rotating.
        void load(active.key);
      }
    }

    async function load(readKey: Key) {
      requested = readKey;
      try {
        const bytes = await readDecorationResource(readKey, "cue", id);
        if (!playing.has(update) || requested !== readKey) return;
        const active = current();
        if (
          !active ||
          active.pack !== pack ||
          !sameKey(active.key, readKey) ||
          !audible(active, id)
        ) {
          release();
          return;
        }
        url = URL.createObjectURL(new Blob([bytes], { type: "audio/wav" }));
        player = new Audio(url);
        player.volume = active.controls.volume;
        player.onended = release;
        player.onerror = failed;
        await player.play();
        started = true;
      } catch {
        if (requested === readKey) failed();
      }
    }

    playing.add(update);
    void load(key);
  }

  return {
    inApp(sound: NotificationSoundId) {
      const { ordinary, decorationCue } = select(sound);
      if (ordinary) playNotificationSound(ordinary);
      if (decorationCue) play(decorationCue);
    },
    desktop(sound: NotificationSoundId) {
      const { ordinary, decorationCue } = select(sound);
      return {
        sound: ordinary
          ? (getNotificationSoundResource(ordinary) ?? null)
          : null,
        decorationCue,
      };
    },
    dispose() {
      unsubscribe();
      for (const update of playing) update(null);
    },
  };
}
