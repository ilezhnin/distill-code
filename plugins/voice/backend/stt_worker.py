"""Hears the operator: records the microphone, finds speech in it and writes it down in Russian. All of it is local.

    python -I stt_worker.py CONFIG

CONFIG is JSON: {"recognizer": "gigaam" | "whisper", "model": path, "vad": path, "program": path or null,
"files": {path: {"bytes": size, "sha256": digest}}}. Every file is compared with `files` before any of it is used. After
that the process refuses network access. What was recorded stays in memory and is dropped when it is written down.

Requests: load, listen (hands_free), next, finish, cancel. `next` is answered with the next thing that happened:

    speech             somebody began to speak
    partial (text)     what the utterance sounds like so far
    final (text)       the whole utterance. The text is empty when nothing was said
    microphone         Windows now records with another microphone, and nothing is recorded any more
    end                the recording was finished, and everything of it has been told

It ends when stdin closes.
"""
import ctypes
import hashlib
import io
import json
import os
import subprocess
import sys
import threading
import time
import wave
from collections import deque
from ctypes import wintypes

RATE = 16_000
FRAME = 512                         # samples: what Silero VAD takes at 16 kHz
FRAME_S = FRAME / RATE
CONTEXT = 64                        # samples of the frame before that Silero VAD wants to see again
SPEECH, SILENCE = 0.5, 0.35         # probability from which a frame is speech, and below which it is silence
START_FRAMES = 2                    # a click is shorter
END_FRAMES = round(0.6 / FRAME_S)   # a pause inside a sentence is mostly shorter
BEFORE_FRAMES = round(0.3 / FRAME_S)
PARTIAL_FRAMES = round(0.6 / FRAME_S)
MAX_FRAMES = round(60 / FRAME_S)    # longer speech is written down in parts
BUFFERS = 32                        # about a second, so that a busy computer loses nothing
STALL_S = 3
THREADS = 4
WHISPER_S = 120

WAVE_MAPPER = 0xFFFFFFFF
PREFERRED = 0x2015                  # DRVM_MAPPER_PREFERRED_GET
DONE = 1                            # WHDR_DONE


class Refused(Exception):
    """Something the operator can act on. Its text holds nothing that was said."""

    def __init__(self, code, message):
        super().__init__(message)
        self.code = code


def verify(files):
    for path, want in files.items():
        try:
            with open(path, "rb") as file:
                size, digest = os.fstat(file.fileno()).st_size, hashlib.file_digest(file, "sha256").hexdigest()
        except OSError as error:
            raise Refused("model_missing", f"The recognition model cannot be read: {path}") from error
        if size != want["bytes"] or digest != want["sha256"]:
            raise Refused("model_altered", f"The recognition model is not the published file: {path}")


def refuse_network(event, _args):
    if event in ("socket.connect", "socket.getaddrinfo", "socket.sendto"):
        raise RuntimeError(f"network access by the speech recognition: {event}")


# --- models ---------------------------------------------------------------------------------------------------------


class SileroVad:
    def __init__(self, path):
        import numpy as np
        import onnxruntime
        options = onnxruntime.SessionOptions()
        options.inter_op_num_threads = options.intra_op_num_threads = 1
        self.np = np
        self.session = onnxruntime.InferenceSession(path, options, providers=["CPUExecutionProvider"])
        self.reset()

    def reset(self):
        self.state = self.np.zeros((2, 1, 128), dtype=self.np.float32)
        self.context = self.np.zeros((1, CONTEXT), dtype=self.np.float32)

    def __call__(self, frame):
        """How likely it is that somebody speaks in this frame."""
        np = self.np
        samples = np.frombuffer(frame, dtype="<i2").astype(np.float32)[None] / 32768
        heard = np.concatenate([self.context, samples], axis=1)
        chance, self.state = self.session.run(None, {"input": heard, "state": self.state,
                                                     "sr": np.array(RATE, dtype=np.int64)})
        self.context = heard[:, -CONTEXT:]
        return float(chance[0, 0])


class GigaAm:
    """GigaAM-v4 RNN-T with punctuation, as exported for onnx-asr 0.13.0."""
    has_partials = True

    def __init__(self, config):
        import numpy as np
        import onnx_asr
        import onnxruntime
        options = onnxruntime.SessionOptions()
        options.intra_op_num_threads = THREADS
        self.np = np
        self.model = onnx_asr.load_model("gigaam-v4-e2e-rnnt", config["model"], quantization="int8",
                                         sess_options=options, providers=["CPUExecutionProvider"])

    def __call__(self, pcm):
        samples = self.np.frombuffer(pcm, dtype="<i2").astype(self.np.float32) / 32768
        return self.model.recognize(samples, sample_rate=RATE)


class Whisper:
    """whisper.cpp reads its model anew for each utterance, which is too slow to show what is said meanwhile."""
    has_partials = False

    def __init__(self, config):
        # Takes the recording from its stdin, so no file is made. It then prints the text only as a "text file".
        self.command = [config["program"], "-m", config["model"], "-l", "ru", "-t", str(THREADS), "-nt", "-np", "-sns",
                        "-otxt", "-f", "-"]

    def __call__(self, pcm):
        sound = io.BytesIO()
        with wave.open(sound, "wb") as file:
            file.setnchannels(1)
            file.setsampwidth(2)
            file.setframerate(RATE)
            file.writeframes(pcm)
        done = subprocess.run(self.command, input=sound.getvalue(), stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                              timeout=WHISPER_S, creationflags=subprocess.CREATE_NO_WINDOW, check=True)
        return " ".join(done.stdout.decode("utf-8").split())


RECOGNIZERS = {"gigaam": GigaAm, "whisper": Whisper}


# --- the microphone -------------------------------------------------------------------------------------------------


class WaveFormat(ctypes.Structure):
    _pack_ = 1
    _fields_ = [("tag", wintypes.WORD), ("channels", wintypes.WORD), ("rate", wintypes.DWORD),
                ("bytes_per_second", wintypes.DWORD), ("block", wintypes.WORD), ("bits", wintypes.WORD),
                ("extra", wintypes.WORD)]


class WaveHeader(ctypes.Structure):
    _fields_ = [("data", ctypes.c_void_p), ("length", wintypes.DWORD), ("recorded", wintypes.DWORD),
                ("user", ctypes.c_size_t), ("flags", wintypes.DWORD), ("loops", wintypes.DWORD),
                ("next", ctypes.c_void_p), ("reserved", ctypes.c_size_t)]


class InputCaps(ctypes.Structure):
    _pack_ = 1
    _fields_ = [("maker", wintypes.WORD), ("product", wintypes.WORD), ("version", wintypes.DWORD),
                ("name", wintypes.WCHAR * 32), ("formats", wintypes.DWORD), ("channels", wintypes.WORD),
                ("reserved", wintypes.WORD)]


winmm = ctypes.WinDLL("winmm")
winmm.waveInOpen.argtypes = [ctypes.POINTER(wintypes.HANDLE), wintypes.UINT, ctypes.POINTER(WaveFormat),
                             ctypes.c_size_t, ctypes.c_size_t, wintypes.DWORD]
for name in ("waveInPrepareHeader", "waveInUnprepareHeader", "waveInAddBuffer"):
    getattr(winmm, name).argtypes = [wintypes.HANDLE, ctypes.POINTER(WaveHeader), wintypes.UINT]
for name in ("waveInStart", "waveInReset", "waveInClose"):
    getattr(winmm, name).argtypes = [wintypes.HANDLE]
winmm.waveInMessage.argtypes = [wintypes.HANDLE, wintypes.UINT, ctypes.c_void_p, ctypes.c_void_p]
winmm.waveInGetDevCapsW.argtypes = [ctypes.c_size_t, ctypes.POINTER(InputCaps), wintypes.UINT]


def call(function, *args):
    result = function(*args)
    if result:
        raise Refused("microphone_failed", f"The microphone failed ({function.__name__}, error {result})")


def preferred_microphone():
    """The name of the microphone that Windows records with, or None."""
    number, flags = wintypes.DWORD(WAVE_MAPPER), wintypes.DWORD()
    winmm.waveInMessage(wintypes.HANDLE(WAVE_MAPPER), PREFERRED, ctypes.byref(number), ctypes.byref(flags))
    caps = InputCaps()
    if number.value == WAVE_MAPPER or winmm.waveInGetDevCapsW(number.value, ctypes.byref(caps), ctypes.sizeof(caps)):
        return None
    return caps.name


class Microphone:
    def __init__(self):
        self.name = preferred_microphone()
        if self.name is None:
            raise Refused("microphone_missing", "Windows has no microphone to record with")
        self.handle = wintypes.HANDLE()
        self.buffers = []
        self.last = time.monotonic()
        layout = WaveFormat(1, 1, RATE, RATE * 2, 2, 16, 0)
        call(winmm.waveInOpen, ctypes.byref(self.handle), WAVE_MAPPER, ctypes.byref(layout), 0, 0, 0)
        try:
            for _ in range(BUFFERS):
                buffer = ctypes.create_string_buffer(FRAME * 2)
                header = WaveHeader(data=ctypes.addressof(buffer), length=FRAME * 2)
                call(winmm.waveInPrepareHeader, self.handle, ctypes.byref(header), ctypes.sizeof(header))
                self.buffers.append((header, buffer))
                call(winmm.waveInAddBuffer, self.handle, ctypes.byref(header), ctypes.sizeof(header))
            call(winmm.waveInStart, self.handle)
        except Refused:
            self.close()
            raise

    def read(self):
        """The frames that are full by now, oldest first."""
        frames = []
        while self.buffers[0][0].flags & DONE:
            header, buffer = self.buffers.pop(0)
            frames.append(buffer.raw[:header.recorded].ljust(FRAME * 2, b"\0"))
            header.flags &= ~DONE
            self.buffers.append((header, buffer))
            call(winmm.waveInAddBuffer, self.handle, ctypes.byref(header), ctypes.sizeof(header))
        if frames:
            self.last = time.monotonic()
        elif time.monotonic() - self.last > STALL_S:
            raise Refused("microphone_failed", "The microphone records nothing")
        return frames

    def close(self):
        """A lost device answers errors here, and there is nothing left to do about it."""
        winmm.waveInReset(self.handle)
        for header, _ in self.buffers:
            winmm.waveInUnprepareHeader(self.handle, ctypes.byref(header), ctypes.sizeof(header))
        winmm.waveInClose(self.handle)


# --- utterances -----------------------------------------------------------------------------------------------------


class Utterances:
    """Cuts frames into utterances. `tell(kind)` hears of speech, and `write(kind, pcm)` gets what is to be written down.

    Hands-free an utterance lasts from the first speech to a pause. Otherwise it is everything between start and end.
    """

    def __init__(self, vad, hands_free, tell, write, partials):
        self.vad, self.hands_free, self.tell, self.write, self.partials = vad, hands_free, tell, write, partials
        self.before = deque(maxlen=BEFORE_FRAMES)
        vad.reset()
        self.clear()

    def clear(self):
        self.frames, self.spoken = [], False
        self.speech = self.quiet = self.asked = 0

    def take(self, frame):
        chance = self.vad(frame)
        self.speech = self.speech + 1 if chance >= SPEECH else 0
        self.quiet = self.quiet + 1 if chance < SILENCE else 0
        waits = self.hands_free and not self.spoken
        (self.before if waits else self.frames).append(frame)
        if not self.spoken and self.speech >= START_FRAMES:
            self.spoken = True
            self.tell("speech")
            if waits:
                self.frames = list(self.before)
                self.before.clear()
        if self.spoken and self.hands_free and self.quiet >= END_FRAMES or len(self.frames) >= MAX_FRAMES:
            self.end()
        elif self.partials and self.spoken and len(self.frames) - self.asked >= PARTIAL_FRAMES:
            self.asked = len(self.frames)
            self.write("partial", b"".join(self.frames))

    def end(self):
        """Without speech there is nothing to write down: a recognizer would make up words for the noise."""
        pcm = b"".join(self.frames) if self.spoken else b""
        self.clear()
        self.write("final", pcm)


class Session:
    """One recording. What it still finds out after `cancel` is dropped."""

    def __init__(self, ears, hands_free):
        self.ears = ears
        self.lock = threading.Condition()
        self.events = deque()
        self.waiting = None             # id of the `next` that has no answer yet
        self.finals = deque()
        self.partial = None
        self.finishing = self.recorded = self.over = False
        self.utterances = Utterances(ears.vad, hands_free, self.tell, self.write, ears.recognizer.has_partials)
        self.microphone = Microphone()
        self.threads = [threading.Thread(target=self.guard, args=(work,), daemon=True)
                        for work in (self.record, self.recognize)]
        for thread in self.threads:
            thread.start()

    def tell(self, kind, **details):
        with self.lock:
            if not self.over:
                self.events.append({"event": kind, **details})
                self.hand_over()

    def hand_over(self):
        if self.waiting is not None and self.events:
            request, self.waiting = self.waiting, None
            self.ears.answer({"id": request, **self.events.popleft()})

    def next(self, request):
        with self.lock:
            self.waiting = request
            self.hand_over()

    def write(self, kind, pcm):
        with self.lock:
            if kind == "final":
                self.finals.append(pcm)
                self.partial = None     # it is of the utterance that is over
            else:
                self.partial = pcm
            self.lock.notify_all()

    def guard(self, work):
        """What goes wrong in a thread is the answer to the next `next`."""
        try:
            work()
        except Refused as error:
            self.tell_failure(error.code, str(error))
        except Exception as error:      # its text may quote what was said, so only its class is told
            self.tell_failure("recognition_failed", f"The speech recognition failed ({type(error).__name__})")

    def tell_failure(self, code, message):
        self.tell("failed", error=code, message=message)
        self.stop()

    def record(self):
        looked = time.monotonic()
        try:
            while not (self.finishing or self.over):
                for frame in self.microphone.read():
                    self.utterances.take(frame)
                if time.monotonic() - looked > 0.5:
                    looked = time.monotonic()
                    if preferred_microphone() != self.microphone.name:
                        self.tell("microphone")
                        self.stop()
                time.sleep(0.005)
            if not self.over:
                for frame in self.microphone.read():
                    self.utterances.take(frame)
                if self.utterances.frames:
                    self.utterances.end()
        finally:
            self.microphone.close()
            with self.lock:
                self.recorded = True
                self.lock.notify_all()

    def recognize(self):
        while True:
            with self.lock:
                self.lock.wait_for(lambda: self.over or self.finals or self.partial is not None or self.recorded)
                if self.over:
                    return
                if self.finals:
                    kind, pcm = "final", self.finals.popleft()
                elif self.partial is not None:
                    kind, pcm, self.partial = "partial", self.partial, None
                else:
                    break
            text = self.ears.recognizer(pcm).strip() if pcm else ""
            with self.lock:
                late = kind == "partial" and self.finals
            if not late:
                self.tell(kind, text=text)
        self.tell("end")

    def finish(self):
        self.finishing = True

    def stop(self):
        with self.lock:
            self.over = True
            self.finals.clear()
            self.partial = None
            self.lock.notify_all()

    def cancel(self):
        self.stop()
        with self.lock:
            self.events.clear()
            if self.waiting is not None:
                self.ears.answer({"id": self.waiting, "event": "end"})
                self.waiting = None
        for thread in self.threads:
            thread.join()


class Ears:
    def __init__(self, answer):
        self.answer = answer
        self.vad = self.recognizer = self.session = None

    def load(self, config):
        verify(config["files"])
        os.environ["HF_HUB_OFFLINE"] = "1"
        sys.addaudithook(refuse_network)
        try:
            self.vad = SileroVad(config["vad"])
            self.recognizer = RECOGNIZERS[config["recognizer"]](config)
        except ImportError as error:
            raise Refused("runtime_missing", f"The recognition runtime lacks the module {error.name}") from error

    def cancel(self):
        if self.session:
            self.session.cancel()
        self.session = None

    def serve(self, request, config):
        kind = request["op"]
        if kind == "next":
            if self.session:
                self.session.next(request["id"])
            else:
                self.answer({"id": request["id"], "event": "end"})
            return
        if kind == "load":
            self.load(config)
        elif kind == "listen":
            self.cancel()
            self.session = Session(self, request["hands_free"])
        elif kind == "finish":
            if self.session:
                self.session.finish()
        else:
            self.cancel()
        self.answer({"id": request["id"]})


def main(config):
    # Libraries print to stdout. Only answers may go there.
    answers = os.fdopen(os.dup(1), "wb")
    os.dup2(2, 1)
    writing = threading.Lock()

    def answer(header):
        with writing:
            answers.write(json.dumps(header).encode() + b"\n")
            answers.flush()

    ears = Ears(answer)
    for line in sys.stdin.buffer:
        request = json.loads(line)
        try:
            ears.serve(request, config)
        except Refused as error:
            answer({"id": request["id"], "error": error.code, "message": str(error)})
        except Exception as error:      # its text may quote what was said, so only its class is told
            message = f"The speech recognition failed ({type(error).__name__})"
            answer({"id": request["id"], "error": "recognition_failed", "message": message})
    ears.cancel()


if __name__ == "__main__":
    main(json.loads(sys.argv[1]))
