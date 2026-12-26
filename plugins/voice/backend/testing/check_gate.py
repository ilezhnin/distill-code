"""How a run ends, on the real `fast_generate_streaming` with a talker that says what it is told. Needs no graphics card.

    python -I check_gate.py

Prints one JSON line per case. Run by tts-qwen-worker.test.mjs with the Python of the installed runtime.
"""
import json
import sys
import types
from pathlib import Path

import numpy as np
import torch

sys.path.insert(0, str(Path(__file__).parent.parent))
sys.dont_write_bytecode = True

import tts_qwen_worker as worker  # noqa: E402
from faster_qwen3_tts import streaming  # noqa: E402

VOCAB, EOS, PREFILL = 1100, 1090, 4
torch.cuda.synchronize = lambda: None


class Talker:
    """Draws frame after frame and the end when `end` of them are made."""

    code_predictor = types.SimpleNamespace(get_input_embeddings=lambda: [lambda ids: torch.zeros(1, 1, 8)] * 15)

    def __init__(self, end):
        self.end, self.made = end, 0

    def get_input_embeddings(self):
        return lambda ids: torch.zeros(1, 1, 8)

    def forward(self, **_):
        hidden = torch.zeros(1, 1, 8)
        return types.SimpleNamespace(past_key_values=None, past_hidden=hidden, generation_step=0,
                                     logits=self.codec_head(hidden[:, -1, :]).unsqueeze(0))

    def codec_head(self, hidden):
        """The end as soon as it is due, and an ordinary code as the second choice."""
        logits = torch.full((1, VOCAB), -1e9)
        logits[0, 5] = 0.0
        if self.made >= self.end:
            logits[0, EOS] = 1e6
        self.made += 1
        return logits


class Graph:
    """The cache of the talker. It holds `size` places, and the reference and the text take the first ones."""

    def __init__(self, size):
        self.max_seq_len = size

    def prefill_kv(self, _):
        return PREFILL

    def set_generation_state(self, *_):
        pass

    def run(self, embeds, position):
        assert position < self.max_seq_len - 1
        return torch.zeros(1, 1, 8)


def run_case(end, limit, size=2048, loud=0):
    """`loud` frames after the drawn end are still loud, with the first of them where the end was drawn."""
    engine = worker.Engine.__new__(worker.Engine)
    engine.np, engine.torch = np, torch
    talker = Talker(end)
    config = types.SimpleNamespace(codec_eos_token_id=EOS, vocab_size=VOCAB, num_code_groups=16)
    engine.model = types.SimpleNamespace(
        predictor_graph=types.SimpleNamespace(run=lambda _: torch.zeros(15, dtype=torch.long)),
        talker_graph=Graph(size),
        _prepare_generation=lambda **_: (None, talker, config, torch.zeros(1, PREFILL, 8), torch.ones(1, PREFILL),
                                         torch.zeros(1, 1, 8), torch.zeros(1, 1, 8), torch.zeros(3, 16)))
    engine.decode = lambda run, count: np.zeros(count * worker.FRAME + worker.HELD, dtype="float32")
    levels = iter([-10.0] * loud)
    engine.tail_db = lambda run: next(levels, -60.0)
    streaming.sample_logits = real_draw
    engine.watch()
    report = {"frames": 0, "ended": "eos", "tailDb": -999.0, "heldBack": 0}
    # `length` asks for as few frames as it can, so that the end is never forbidden.
    preset = {"file": "none.wav", "transcript": ""}
    sound = np.concatenate(list(engine.speak_part("а", 1, False, preset, report, limit=limit)))
    assert len(sound) == report["frames"] * worker.FRAME + worker.PAUSE
    return {**report, "extra": engine.run.extra}


real_draw = streaming.sample_logits
torch.cuda.manual_seed_all = lambda _: None
CASES = {
    "end after 11": dict(end=11, limit=100),
    "end after 16": dict(end=16, limit=100),
    "end exactly at the limit": dict(end=16, limit=16),
    "limit at 16": dict(end=999, limit=16),
    "limit at 20": dict(end=999, limit=20),
    "cache full after 7": dict(end=999, limit=100, size=PREFILL + 7),
    "cache full at the limit of 16": dict(end=999, limit=16, size=PREFILL + 16),
    **{f"loud for {loud}": dict(end=11, limit=100, loud=loud) for loud in (0, 1, 2, 3, 5)},
}
for name, case in CASES.items():
    print(json.dumps({"name": name, **run_case(**case)}))
