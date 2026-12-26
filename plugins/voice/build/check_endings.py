"""Does a recording say all of a known Russian text? Listens with Whisper large-v3-turbo, offline.

    python -I check_endings.py WHISPER_DIR LIST

WHISPER_DIR holds the files of openai/whisper-large-v3-turbo at REVISION, and that name in a file REVISION. LIST is JSON:
[{"file": path of a WAV, "text": what it has to say}]. Prints a line of JSON for each. A recording passes when
  1. the last three words of the text are the last three words heard, with one other letter allowed in each.
  2. its length is 0.6 to 1.6 times the median of the recordings of this text. With fewer than three of them, times
     0.072 s for each character. This finds a run that did not end.
  3. at most one second of silence follows the last sound.
  4. nothing is left out anywhere: no word of four letters or more, no clause, no two words in a row, and not the last
     word. `lost` names what is. The model can leave out a whole sentence and still end well: neither the end nor the
     length shows it. A single «и» or «то» does not count, because Whisper leaves such words out itself.
`unclear` names up to three words in whose place Whisper wrote others of the same length. Something was said there, so
nothing is left out, and it fails no rule but 1. A sound that is cut off passes: the words are there. How a live run
ended is known only to the worker.
"""
import hashlib
import json
import os
import re
import statistics
import sys
from difflib import SequenceMatcher
from pathlib import Path

REVISION = "41f01f3fe87f28c78e2fbf8b568835947dd65ed9"
WEIGHTS = "542566a422ae4f3fd23f1ba11add198fca01bbf82e66e6a2857b3f608b1eb9d1"
RATE = 16000
FRAME = RATE // 50
LONGEST = 20            # seconds that Whisper gets at once. It takes 30, and longer recordings are cut in their pauses
BATCH = 8
SPOKEN = 4              # letters of a word that Whisper does not leave out by itself
CLAUSE_END = re.compile(r"[,;:.!?…—–()«»\"]+|\s-\s")


def words(text):
    return re.sub(r"[^а-я ]", "", text.lower().replace("ё", "е").replace("-", " ")).split()


def is_close(one, other):
    """At most one letter was changed, added or left out."""
    if abs(len(one) - len(other)) > 1:
        return False
    at = next((i for i, (a, b) in enumerate(zip(one, other)) if a != b), min(len(one), len(other)))
    rests = {(one[at + 1:], other[at + 1:]), (one[at + 1:], other[at:]), (one[at:], other[at + 1:])}
    return one == other or any(a == b for a, b in rests)


def has_last_words(text, heard):
    want = words(text)[-3:]
    got = words(heard)[-len(want):]
    return len(got) == len(want) and all(map(is_close, want, got))


def shares(want, got):
    """Of each wanted word, the share of its letters that were heard, in this order. One letter alone is chance."""
    blocks = SequenceMatcher(None, "".join(want), "".join(got), autojunk=False).get_matching_blocks()
    found = {at for start, _, size in blocks if size > 1 for at in range(start, start + size)}
    result, start = [], 0
    for word in want:
        result.append(sum(at in found for at in range(start, start + len(word))) / len(word))
        start += len(word)
    return result


def lost_phrases(text, heard):
    """What was left out: words of SPOKEN letters, clauses, runs of two words, and the last word. And what is unclear.

    Words are compared first and letters only between the words that agree, so a word that Whisper writes in another way
    is not lost, and a phrase cannot be found in another place.
    """
    by_clause = [found for found in map(words, CLAUSE_END.split(text)) if found]
    want, got = [word for clause in by_clause for word in clause], words(heard)
    is_lost, unclear = [False] * len(want), []
    for tag, i, j, k, l in SequenceMatcher(None, want, got, autojunk=False).get_opcodes():
        if tag not in ("delete", "replace"):
            continue
        is_missing = [share < 0.5 for share in shares(want[i:j], got[k:l])]
        if j - i <= 3 and len("".join(got[k:l])) >= 0.75 * len("".join(want[i:j])):
            if any(is_missing):
                unclear.append(f"{' '.join(want[i:j])} -> {' '.join(got[k:l])}")
        else:
            is_lost[i:j] = is_missing
    whole, start = set(), 0
    for clause in by_clause:
        if all(is_lost[start:start + len(clause)]):
            whole.add(start)
        start += len(clause)
    lost, i = [], 0
    while i < len(want):
        end = i
        while end < len(want) and is_lost[end]:
            end += 1
        if end - i > 1 or (end > i and (len(want[i]) >= SPOKEN or i in whole or end == len(want))):
            lost.append(" ".join(want[i:end]))
        i = max(end, i + 1)
    return lost, unclear


def loudness(sound, size):
    import numpy as np
    return np.sqrt((sound[:len(sound) // size * size].reshape(-1, size) ** 2).mean(axis=1))


def tail_of(sound, rate):
    """Seconds after the last 20 ms that are above 3% of the loudest."""
    import numpy as np
    frames = loudness(sound, rate // 50)
    return float((len(frames) - 1 - np.flatnonzero(frames > 0.03 * frames.max())[-1]) / 50)


def windows(sound):
    """At most LONGEST seconds each. A cut lies in the middle of the longest pause that comes into question."""
    pieces = []
    while len(sound) > LONGEST * RATE:
        frames = loudness(sound[:LONGEST * RATE], FRAME)
        is_quiet = frames <= 0.03 * frames.max()
        best, run = (0, len(frames)), 0
        for at in range(len(frames) // 3, len(frames)):
            run = run + 1 if is_quiet[at] else 0
            best = max(best, (run, at - run // 2))
        cut = best[1] * FRAME
        pieces.append(sound[:cut])
        sound = sound[cut:]
    return [*pieces, sound]


def listen(directory, sounds):
    import torch
    from transformers import WhisperForConditionalGeneration, WhisperProcessor
    processor = WhisperProcessor.from_pretrained(directory, local_files_only=True)
    model = WhisperForConditionalGeneration.from_pretrained(directory, dtype=torch.float16, local_files_only=True)
    model = model.to("cuda").eval()
    # Otherwise it writes "10" for «десять» and "GitHub" for «гитхаб», and the word seems to be lost.
    tokenizer, config = processor.tokenizer, model.generation_config
    foreign = [i for i in range(tokenizer.eos_token_id) if re.search(r"[\dA-Za-z]", tokenizer.decode([i]))]
    config.suppress_tokens = sorted({*(config.suppress_tokens or []), *foreign})
    for start in range(0, len(sounds), BATCH):
        batch = processor(sounds[start:start + BATCH], sampling_rate=RATE, return_tensors="pt")
        with torch.inference_mode():
            tokens = model.generate(batch.input_features.to("cuda", torch.float16), language="ru", task="transcribe")
        yield from (text.strip() for text in processor.batch_decode(tokens, skip_special_tokens=True))


def main(directory, listing):
    os.environ.update(HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1", USE_HUB_KERNELS="NO")
    sys.stdout.reconfigure(encoding="utf-8")
    with Path(directory, "model.safetensors").open("rb") as file:
        digest = hashlib.file_digest(file, "sha256").hexdigest()
    if Path(directory, "REVISION").read_text().strip() != REVISION or digest != WEIGHTS:
        sys.exit("This is not the pinned revision of openai/whisper-large-v3-turbo")
    import soundfile
    import soxr
    entries = json.loads(Path(listing).read_text("utf-8"))
    pieces = []
    for entry in entries:
        sound, rate = soundfile.read(entry["file"], dtype="float32")
        entry.update(seconds=round(len(sound) / rate, 2), tail=round(tail_of(sound, rate), 2))
        cut = windows(soxr.resample(sound, rate, RATE))
        entry["windows"] = len(cut)
        pieces += cut
    lengths = {}
    for entry in entries:
        lengths.setdefault(entry["text"], []).append(entry["seconds"])
    said = listen(directory, pieces)
    for entry in entries:
        heard = " ".join(next(said) for _ in range(entry["windows"]))
        takes, text = lengths[entry["text"]], entry["text"]
        usual = statistics.median(takes) if len(takes) >= 3 else 0.072 * len(text)
        ratio, (lost, unclear) = entry["seconds"] / usual, lost_phrases(text, heard)
        failed = [rule for rule, holds in ((1, has_last_words(text, heard)), (2, 0.6 <= ratio <= 1.6),
                                          (3, entry["tail"] <= 1.0), (4, not lost)) if not holds]
        print(json.dumps({**entry, "heard": heard, "ratio": round(ratio, 2), "lost": lost, "unclear": unclear,
                          "failed": failed}, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
