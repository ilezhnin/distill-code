"""Holds one engine that clones a voice and speaks one Russian sentence per request.

    python -I tts_clone_worker.py ENGINE MODEL_DIR DEVICE FILES

ENGINE is voxcpm2 or chatterbox, DEVICE is cuda or cpu, and FILES is JSON: {name: {"bytes": size, "sha256": digest}}.
Every file is compared with it before any engine code is imported. After that the process refuses network access. A
device that is absent is an error: the other one is never used instead. It ends when stdin closes.

VoxCPM2 is `voxcpm` at 300e4260b509066151d623dc9c0aa922cf82232b, Chatterbox is `chatterbox-tts` at
ab55923c27757c90cfcc407baa57dc25a7d25217.
"""
import hashlib
import json
import os
import sys
from pathlib import Path

LANGUAGE = "ru"


class Refused(Exception):
    """Something the operator can act on. Its text holds nothing of a reply."""

    def __init__(self, code, message):
        super().__init__(message)
        self.code = code


def digest(path):
    with open(path, "rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


def verify(model_dir, files):
    # Sizes first: a cut off download is then told at once, not after gigabytes.
    for check in (lambda path, want: path.stat().st_size == want["bytes"],
                  lambda path, want: digest(path) == want["sha256"]):
        for name, want in files.items():
            path = model_dir / name
            try:
                same = check(path, want)
            except OSError as error:
                raise Refused("model_missing", f"The speech model cannot be read: {path}") from error
            if not same:
                raise Refused("model_altered", f"The speech model is not the published file: {path}")


def refuse_network(event, _args):
    if event in ("socket.connect", "socket.getaddrinfo", "socket.sendto"):
        raise RuntimeError(f"network access by the speech engine: {event}")


class VoxCPM2:
    def __init__(self, model_dir, device):
        from voxcpm import VoxCPM
        self.model = VoxCPM(str(model_dir), zipenhancer_model_path=None, enable_denoiser=False, optimize=False,
                            device=device)
        self.rate = self.model.tts_model.sample_rate

    def speak(self, request):
        if request["transcript"] is not None:
            # Goes on from the recording: its voice and its mood.
            return self.model.generate(text=request["text"], prompt_wav_path=request["reference"],
                                       prompt_text=request["transcript"], reference_wav_path=request["reference"])
        # Takes the voice alone. The instruction in brackets sets the mood.
        return self.model.generate(text=f"({request['style']}){request['text']}",
                                   reference_wav_path=request["reference"])


class Chatterbox:
    def __init__(self, model_dir, device):
        from chatterbox.mtl_tts import ChatterboxMultilingualTTS
        # The default of the package is V2.
        self.model = ChatterboxMultilingualTTS.from_local(model_dir, device, t3_model="v3")
        self.rate = self.model.sr

    def speak(self, request):
        return self.model.generate(request["text"], LANGUAGE, audio_prompt_path=request["reference"],
                                   exaggeration=request["exaggeration"]).squeeze(0).cpu().numpy()


ENGINES = {"voxcpm2": VoxCPM2, "chatterbox": Chatterbox}


def load(engine, model_dir, device, files):
    verify(model_dir, files)
    os.environ["HF_HUB_OFFLINE"] = "1"
    os.environ["TRANSFORMERS_OFFLINE"] = "1"
    sys.addaudithook(refuse_network)
    try:
        import torch
        if device == "cuda" and not torch.cuda.is_available():
            raise Refused("device_missing", "The speech engine needs a CUDA graphics card, and there is none to use")
        return ENGINES[engine](model_dir, device)
    except ImportError as error:
        raise Refused("runtime_missing", f"The speech runtime lacks the module {error.name}") from error


def speak(engine, request):
    import numpy as np
    try:
        intact = digest(request["reference"]) == request["referenceSha256"]
    except OSError as error:
        raise Refused("reference_missing", "The recording of the speaker is gone") from error
    if not intact:
        raise Refused("reference_altered", "The recording of the speaker was changed")
    audio = np.asarray(engine.speak(request), dtype=np.float32).reshape(-1)
    if not len(audio) or not np.isfinite(audio).all():
        raise Refused("engine_failed", "The speech engine returned no usable sound")
    return np.round(np.clip(audio, -1, 1) * 32767).astype("<i2").tobytes(), engine.rate


def main(name, model_dir, device, files):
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
                engine = load(name, model_dir, device, files)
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
    main(sys.argv[1], Path(sys.argv[2]), sys.argv[3], json.loads(sys.argv[4]))
