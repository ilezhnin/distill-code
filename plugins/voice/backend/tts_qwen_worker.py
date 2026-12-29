"""Holds the Qwen3-TTS model on the graphics card and speaks Russian, one sentence at a time.

    python -I tts_qwen_worker.py MODEL_DIR ACCENT_DIR

A request is one line of JSON with an `op`: `load`, `speak` and `more` for the next chunk of a run, and `stop`. A chunk is
16-bit mono sound at 24 kHz. The answer behind the last one has no sound and says how the run has ended. The installer has
compared every file with its hash, and the weights are safetensors, which cannot run code. The process refuses network
access. It ends when stdin closes.

The `voice` of a request is one of presets.json, or `custom`: then `speak` also names `refAudio`, a recording of the
speaker library, `refText`, what is said in it, and `gainDb`, its level. The model keeps what it makes of a recording
until the process ends, so whoever purges one ends the process.
"""
import json
import math
import os
import random
import re
import sys
from pathlib import Path

HERE = Path(__file__).parent
sys.path.insert(0, str(HERE))       # -I leaves out the folder of this file
sys.dont_write_bytecode = True      # Flock takes a file it does not know in this folder for tampering

from tts_qwen_stress import Stress, load_accent, refuse_network, sentences  # noqa: E402

RATE = 24000
FRAME = 1920                        # samples of one frame of codes, 80 ms
HELD = 240                          # 10 ms between two chunks are decoded twice and crossfaded
WINDOW = 480                        # 20 ms, in which loudness is measured
CONTEXT = 100                       # frames decoded before the new ones: with 25, as in the library, seams are heard
CHUNK = 8
LONGEST = 140                       # characters the model gets at once: from 160 on it left out whole phrases, and ended well
SHORTEST = 3    # frames, and half a frame for each character: «Готово.» ended after «Го», in the silence of its «т»
PAUSE, BREATH = RATE * 3 // 10, RATE // 10      # the silence after a sentence, and after a clause that was cut off
SEED = 20261225
MEMORY_MIB = 6656                   # Windows would move more to system memory and slow the desktop down
QUIET_DB, MAX_EXTRA = -35.0, 3      # an end counts once the sound has died away, or after three more frames
QUESTION = "Speak as a yes/no question. The pitch rises sharply on the last word."
WARM_UP = "Сегодня хорошая погода, и мы спокойно разберём все вопросы по порядку."
CUSTOM = "custom"                   # the voice of a recording that each request names, and no file of this folder
CLAUSE_END = re.compile(r"(?:[,;:]|(?<=\s)[—–-])\s+")


def is_question(sentence):
    return re.search(r"\?[.!?…»”“\"')\]]*$", sentence) is not None


def closed(text):
    """The model speaks an end only where it sees one: the text ends with a mark, and nothing follows it."""
    text = re.sub(r"(?<=[.!?…])[»”“\"')\]\s]+$", "", text.strip())
    return text if text[-1] in ".!?…" else re.sub(r"[\s,;:—–-]+$", "", text) + "."


def words_of(text):
    return set(re.findall(r"[а-яё]{3,}", text.lower().replace("+", "")))


def clauses(sentence):
    """A sentence, cut behind a clause until no piece is longer than LONGEST and none has a word in two clauses.

    «Список обновляется один раз, даже если нажать кнопку несколько раз подряд» lost words twice, between the two «раз»
    and behind them. Cut there it was complete with 8 of 8 seeds, whole with 7. That is little proof, but a cut costs only
    a breath. A long sentence without a clause is cut between words.
    """
    cuts = [end.end() for end in CLAUSE_END.finditer(sentence)]
    if len(closed(sentence)) <= LONGEST:
        cuts = [cut for cut in cuts if words_of(sentence[:cut]) & words_of(sentence[cut:])]
    else:
        cuts = [at for at in cuts if at < LONGEST]
        if not cuts:
            cuts = [gap.end() for gap in re.finditer(r"\s+", sentence) if gap.start() < LONGEST]
        if not cuts:
            cuts = [LONGEST - 1]
    if not cuts:
        return [sentence]
    cut = min(cuts, key=lambda at: abs(at - len(sentence) / 2))
    return clauses(sentence[:cut].strip()) + clauses(sentence[cut:].strip())


def in_parts(text):
    """What the model gets at once, a sentence or a clause of a long one, and the silence behind it."""
    parts = []
    for sentence in sentences(closed(text)):
        *first, last = clauses(sentence)
        parts += [*((closed(clause), BREATH) for clause in first), (last, PAUSE)]
    return parts


def reference_of(presets, voice, named=None):
    """The recording a voice is cloned from, the text that is said in it, and its level in dB.

    A voice of the package has them in presets.json. For one of the speaker library the request names all three, and no
    other voice is taken when it does not.
    """
    if voice == CUSTOM:
        return named["refAudio"], named["refText"], named["gainDb"]
    preset = presets[voice]
    return str(HERE / "presets" / preset["file"]), preset["transcript"], preset["gainDb"]


def warm_voice(presets, voice):
    """The voice the graphs are compiled with: they are the same for each, so a speaker needs no recording to load."""
    return next(iter(presets)) if voice == CUSTOM else voice


class Run:
    """One part while it is being spoken."""

    def __init__(self, eos, reference):
        self.eos = eos
        self.reference = reference
        self.frames = []            # the codes of every frame, 16 each
        self.sound = []             # what has been decoded of them, without the level
        self.decoded = 0            # so many frames
        self.drawn = None           # by the talker, at last
        self.extra = 0              # frames made after the end was drawn for the first time
        self.tail_db = None


class Engine:
    run = None

    def __init__(self, model_dir, accent_dir):
        import numpy as np
        import torch
        self.np, self.torch = np, torch
        total = torch.cuda.get_device_properties(0).total_memory
        torch.cuda.set_per_process_memory_fraction(min(1.0, MEMORY_MIB * 2**20 / total))
        from faster_qwen3_tts import FasterQwen3TTS
        self.model = FasterQwen3TTS.from_pretrained(model_dir, local_files_only=True)
        self.stress = Stress(load_accent(accent_dir))
        self.presets = json.loads((HERE / "presets" / "presets.json").read_text("utf-8"))["presets"]
        self.watch()

    def watch(self):
        """Puts the tail gate between the talker and its next frame. The predictor has a name of its own for this."""
        from faster_qwen3_tts import streaming
        self.streaming = streaming
        draw = streaming.sample_logits

        def watched(logits, **options):
            run = self.run
            token = draw(logits, **options)
            if token.item() == run.eos or run.extra > 0:
                run.tail_db = self.tail_db(run)
                if run.tail_db < QUIET_DB or run.extra == MAX_EXTRA:
                    token = self.torch.full_like(token, run.eos)
                else:
                    run.extra += 1
                    token = draw(logits, **{**options, "suppress_tokens": [run.eos]})
            run.drawn = token
            return token

        streaming.sample_logits = watched

    # --- sound ----------------------------------------------------------------

    def decode(self, run, count):
        """The last `count` frames and the 10 ms before them. The frames before those are the reference at first."""
        codes = self.torch.cat([run.reference, self.torch.stack(run.frames)])[-(CONTEXT + count):]
        sound, _ = self.model.speech_tokenizer.decode({"audio_codes": codes.unsqueeze(0)})
        return sound[0][-(count * FRAME + HELD):]

    def tail_db(self, run):
        """How loud the last 20 ms are, against the speech of this part."""
        np, count = self.np, len(run.frames) - run.decoded
        sound = np.concatenate([*run.sound, *([self.decode(run, count)[HELD:]] if count else [])])
        level = np.sqrt((sound[len(sound) % WINDOW:].reshape(-1, WINDOW) ** 2).mean(axis=1)) + 1e-9
        speech = level[level >= level.max() * 10 ** (-30 / 20)]
        return float(20 * np.log10(level[-1] / np.sqrt((speech**2).mean())))

    def loud(self, sound, gain):
        """At the level of the other voices, bent before it clips, as 16-bit samples."""
        np = self.np
        sound = sound * gain
        size = np.abs(sound)
        bent = np.where(size > 0.8, np.sign(sound) * (0.8 + 0.2 * np.tanh((size - 0.8) / 0.2)), sound)
        return np.round(bent * 32767).astype("<i2").tobytes()

    # --- speech ---------------------------------------------------------------

    def seed_all(self):
        random.seed(SEED)
        self.np.random.seed(SEED % 2**32)
        self.torch.manual_seed(SEED)
        self.torch.cuda.manual_seed_all(SEED)

    def speak(self, text, voice, named=None):
        """Yields the sound of a text in chunks, none of them empty. Returns what `report` says."""
        recording, transcript, gain_db = reference_of(self.presets, voice, named)
        gain = 10 ** (gain_db / 20)
        report = {"frames": 0, "ended": "eos", "tailDb": -math.inf, "heldBack": 0,
                  "words": 0, "unmatched": 0, "stressFailed": 0}
        for part, pause in in_parts(text):
            marked, asks = self.stress.mark(part), is_question(part)
            report["words"] += len(marked.words)
            report["unmatched"] += marked.unmatched
            report["stressFailed"] += marked.has_failed
            # Marks press the rise of a question down, so it keeps only those it needs.
            said = marked.needed if asks else marked.stressed
            for sound in self.speak_part(said, len(marked.plain), asks, (recording, transcript), report, pause):
                yield self.loud(sound, gain)
        return report

    def speak_part(self, text, length, asks, recording, report, pause=PAUSE, limit=None):
        np = self.np
        self.seed_all()
        ref_audio, ref_text = recording
        _, talker, config, embeds, mask, trailing, pad, reference = self.model._prepare_generation(
            text=text, language="Russian", ref_audio=ref_audio, ref_text=ref_text, xvec_only=False,
            non_streaming_mode=True,        # the whole text is there before the first sound, a "?" included
            append_silence=True,            # the last sound of the reference does not run into the first word
            instruct=QUESTION if asks else None)
        run = self.run = Run(config.codec_eos_token_id, reference)
        steps = self.streaming.fast_generate_streaming(
            talker=talker, talker_input_embeds=embeds, attention_mask=mask, trailing_text_hiddens=trailing,
            tts_pad_embed=pad, config=config, predictor_graph=Noting(self, run), talker_graph=self.model.talker_graph,
            chunk_size=CHUNK, temperature=0.9 if asks else 0.7, top_k=50, top_p=1.0 if asks else 0.9,
            repetition_penalty=1.05, min_new_tokens=SHORTEST + length // 2, max_new_tokens=limit or 40 + 2 * length)
        rising = np.linspace(0, 1, HELD, endpoint=False, dtype="float32")
        held = None
        for _ in steps:
            count = len(run.frames) - run.decoded
            sound = self.decode(run, count).copy()
            run.sound.append(sound[HELD:])
            run.decoded += count
            if held is None:
                sound = sound[HELD:]
            else:
                sound[:HELD] = held * (1 - rising) + sound[:HELD] * rising
            held = sound[-HELD:]
            yield sound[:-HELD]
        ended = self.how_ended(run, embeds.shape[1])
        if ended != "eos":
            run.tail_db = self.tail_db(run)
        if run.tail_db >= QUIET_DB:
            held = held * (1 - rising)
        yield np.concatenate([held, np.zeros(pause, dtype="float32")])
        report["frames"] += len(run.frames)
        report["tailDb"] = max(report["tailDb"], round(run.tail_db, 1))
        report["heldBack"] += run.extra > 0
        if report["ended"] == "eos":
            report["ended"] = ended

    def how_ended(self, run, prefill):
        """The library does not say it. These are the ways out of its loop, in its order."""
        if run.drawn.item() == run.eos:
            return "eos"
        # `current_pos` of the last frame. The loop asks for the cache before it draws, so before its own limit.
        if prefill + len(run.frames) - 1 >= self.model.talker_graph.max_seq_len - 1:
            return "max_seq_len"
        return "max_new_tokens"


class Noting:
    """Stands in for the predictor graph and keeps every frame."""

    def __init__(self, engine, run):
        self.engine, self.of = engine, run

    def run(self, hidden):
        codes = self.engine.model.predictor_graph.run(hidden)
        self.of.frames.append(self.engine.torch.cat([self.of.drawn.view(1), codes]))
        return codes


class Speaker:
    """The runs of one engine. At most one is open."""

    def __init__(self, engine):
        self.engine = engine
        self.number = None
        self.stream = None

    def speak(self, number, text, voice, named=None):
        self.stop()
        # It wraps each step of the generator, not only the call that makes it.
        self.stream = self.engine.torch.inference_mode()(self.engine.speak)(text, voice, named)
        self.number = number
        return self.more(number)

    def more(self, number):
        """The next chunk, or what the run reports at its end."""
        if self.stream is None or number != self.number:
            return {}, b""
        try:
            return {"rate": RATE}, next(self.stream)
        except StopIteration as end:
            self.stream = None
            return end.value, b""

    def stop(self):
        if self.stream is not None:
            self.stream.close()
        self.stream = None


def main(model_dir, accent_dir):
    os.environ.update(HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1", USE_HUB_KERNELS="NO",
                      CUDA_DEVICE_ORDER="PCI_BUS_ID", CUDA_VISIBLE_DEVICES="0")
    # Libraries print to stdout. Only answers may go there.
    answers = os.fdopen(os.dup(1), "wb")
    os.dup2(2, 1)
    sys.addaudithook(refuse_network)

    def answer(header, payload=b""):
        answers.write(json.dumps({**header, "bytes": len(payload)}).encode() + b"\n" + payload)
        answers.flush()

    def take(request, speaker):
        op = request["op"]
        if op == "speak":
            return speaker.speak(request["run"], request["text"], request["voice"], request)
        if op == "more":
            return speaker.more(request["run"])
        speaker.stop()
        return {}, b""

    speaker = None
    for line in sys.stdin.buffer:
        request = json.loads(line)
        reply = {"id": request["id"]}
        try:
            if request["op"] == "load":
                speaker = Speaker(Engine(model_dir, accent_dir))
                # It compiles the graphs. Without it the first sentence waits two seconds more.
                speaker.speak(0, WARM_UP, warm_voice(speaker.engine.presets, request["voice"]))
                while speaker.stream is not None:
                    speaker.more(0)
                answer(reply)
            else:
                header, payload = take(request, speaker)
                answer({**header, **reply}, payload)
        except Exception as error:      # its text may quote the reply, so only its class is told
            code, message = "engine_failed", f"The speech engine failed ({type(error).__name__})"
            if type(error).__name__ == "OutOfMemoryError":
                code, message = "gpu_memory_low", str(sys.modules["torch"].cuda.mem_get_info()[0] // 2**20)
            answer({**reply, "error": code, "message": message})


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
