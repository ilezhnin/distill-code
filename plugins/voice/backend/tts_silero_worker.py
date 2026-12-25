"""Holds one Silero model and speaks one Russian sentence per request.

    python -I tts_silero_worker.py MODEL_PATH MODEL

MODEL is JSON: {"bytes": size, "sha256": digest, "accentor": bool}. A model file runs code when it is loaded, so it is
compared with both before torch is imported, and loaded from the very bytes that were compared. After that the process
refuses network access. It ends when stdin closes.
"""
import hashlib
import io
import json
import os
import sys
from pathlib import Path

RATE = 48000
THREADS = 4             # torch takes every core by default; leave them to other work
WARM_UP = "Голос готов, можно начинать."      # the first sentence after loading takes seconds, so nobody waits for it


class Refused(Exception):
    """Something the operator can act on. Its text holds nothing of a reply."""

    def __init__(self, code, message):
        super().__init__(message)
        self.code = code


def verified(path, want):
    try:
        data = path.read_bytes()
    except OSError as error:
        raise Refused("model_missing", f"The speech model cannot be read: {path}") from error
    if len(data) != want["bytes"] or hashlib.sha256(data).hexdigest() != want["sha256"]:
        raise Refused("model_altered", f"The speech model is not the published file: {path}")
    return data


def refuse_network(event, _args):
    if event in ("socket.connect", "socket.getaddrinfo", "socket.sendto"):
        raise RuntimeError(f"network access by the speech engine: {event}")


class Engine:
    def __init__(self, path, want):
        data = verified(path, want)
        sys.addaudithook(refuse_network)
        try:
            import torch
            if want["accentor"]:
                from silero_stress import load_accentor
        except ImportError as error:
            raise Refused("runtime_missing", f"The speech runtime lacks the module {error.name}") from error
        torch.set_num_threads(THREADS)
        self.model = torch.package.PackageImporter(io.BytesIO(data)).load_pickle("tts_models", "model")
        self.model.to(torch.device("cpu"))
        # Without an accentor the model sets the stress itself.
        self.accent = load_accentor(lang="ru") if want["accentor"] else None

    def speak(self, text, voice):
        import numpy as np
        if self.accent:
            audio = self.model.apply_tts(text=self.accent(text), speaker=voice, sample_rate=RATE)
        else:
            audio = self.model.apply_tts(text=text, speaker=voice, sample_rate=RATE, put_accent=True, put_yo=True,
                                         put_stress_homo=True, put_yo_homo=True)
        audio = audio.numpy()
        if not len(audio) or not np.isfinite(audio).all():
            raise Refused("engine_failed", "The speech engine returned no usable sound")
        return np.round(np.clip(audio, -1, 1) * 32767).astype("<i2").tobytes()


def main(path, want):
    # Libraries print to stdout. Only answers may go there.
    answers = os.fdopen(os.dup(1), "wb")
    os.dup2(2, 1)

    def answer(header, payload=b""):
        answers.write(json.dumps({**header, "bytes": len(payload)}).encode() + b"\n" + payload)
        answers.flush()

    engine = None
    for line in sys.stdin.buffer:
        request = json.loads(line)
        try:
            if request["op"] == "load":
                engine = Engine(path, want)
                engine.speak(WARM_UP, request["voice"])
                answer({"id": request["id"]})
            else:
                answer({"id": request["id"], "rate": RATE}, engine.speak(request["text"], request["voice"]))
        except Refused as error:
            answer({"id": request["id"], "error": error.code, "message": str(error)})
        except Exception as error:      # its text may quote the reply, so only its class is told
            message = f"The speech engine failed ({type(error).__name__})"
            answer({"id": request["id"], "error": "engine_failed", "message": message})


if __name__ == "__main__":
    main(Path(sys.argv[1]), json.loads(sys.argv[2]))
