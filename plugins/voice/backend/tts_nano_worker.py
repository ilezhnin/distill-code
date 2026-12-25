"""Holds KittenTTS 2 Nano and speaks one Russian sentence per request.

    python -I tts_nano_worker.py MODEL_DIR FILES

FILES is JSON: {name: {"bytes": size, "sha256": digest}}. Every file is compared with it before any engine code is
imported. After that the process refuses network access. It ends when stdin closes.
"""
import hashlib
import json
import os
import sys
from pathlib import Path

LANGUAGE = "ru"
THREADS = 4             # ONNX Runtime takes every core by default; leave them to other work


class Refused(Exception):
    """Something the operator can act on. Its text holds nothing of a reply."""

    def __init__(self, code, message):
        super().__init__(message)
        self.code = code


def verify(model_dir, files):
    for name, want in files.items():
        try:
            data = (model_dir / name).read_bytes()
        except OSError as error:
            raise Refused("model_missing", f"The speech model cannot be read: {model_dir / name}") from error
        if len(data) != want["bytes"] or hashlib.sha256(data).hexdigest() != want["sha256"]:
            raise Refused("model_altered", f"The speech model is not the published file: {model_dir / name}")


def refuse_network(event, _args):
    if event in ("socket.connect", "socket.getaddrinfo", "socket.sendto"):
        raise RuntimeError(f"network access by the speech engine: {event}")


def load(model_dir, files):
    verify(model_dir, files)
    os.environ["HF_HUB_OFFLINE"] = "1"
    sys.addaudithook(refuse_network)
    try:
        from kittenml.kittentts2_tiny import KittenTTS2Tiny
    except ImportError as error:
        raise Refused("runtime_missing", f"The speech runtime lacks the module {error.name}") from error
    return KittenTTS2Tiny(str(model_dir), backend="cpu", weights="int8", threads=THREADS)


def speak(engine, request):
    import numpy as np
    audio = engine.generate(request["text"], voice=request["voice"], language=LANGUAGE, speed=request["speed"])
    if not len(audio) or not np.isfinite(audio).all():
        raise Refused("engine_failed", "The speech engine returned no usable sound")
    return np.round(np.clip(audio, -1, 1) * 32767).astype("<i2").tobytes(), engine.sample_rate


def main(model_dir, files):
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
                engine = load(model_dir, files)
                answer({"id": request["id"]})
            else:
                pcm, rate = speak(engine, request)
                answer({"id": request["id"], "rate": rate}, pcm)
        except Refused as error:
            answer({"id": request["id"], "error": error.code, "message": str(error)})
        except Exception as error:      # its text may quote the reply, so only its class is told
            message = f"The speech engine failed ({type(error).__name__})"
            answer({"id": request["id"], "error": "engine_failed", "message": message})


if __name__ == "__main__":
    main(Path(sys.argv[1]), json.loads(sys.argv[2]))
