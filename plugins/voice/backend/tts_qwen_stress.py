"""Sets the stress marks of Russian sentences with RUAccent, on the processor.

    python -I tts_qwen_stress.py DIR --self-test

DIR holds the dictionaries and the ONNX models of RUAccent. Its own `load()` would fetch Python code and pickles from the
head of a repository and run them, so the object is put together by hand here. RUAccent makes mistakes that stress.json
corrects, and it can lose or glue words: what is said always comes from the text, only the marks come from RUAccent.
"""
import gzip
import json
import re
import sys
from difflib import SequenceMatcher
from pathlib import Path

ACUTE = "\u0301"
VOWELS = "аеёиоуыэюя"
RULES = json.loads(Path(__file__).with_name("stress.json").read_text("utf-8"))
WORD = re.compile(r"[а-яё+]*[а-яё][а-яё+]*", re.IGNORECASE)
CLAUSE_END = re.compile(r"[,;:.!?…—–()]")
# A small letter behind the mark means that the sentence goes on: «Готово?» спросил он
SENTENCE_END = re.compile(r"[.!?…]+[»”“\"')\]]*\s+(?!\W*[а-яёa-z])")


def refuse_network(event, _args):
    if event in ("socket.connect", "socket.getaddrinfo", "socket.sendto"):
        raise RuntimeError(f"network access by the speech engine: {event}")


def sentences(text):
    cuts = [0, *(end.end() for end in SENTENCE_END.finditer(text)), len(text)]
    return [text[start:end].strip() for start, end in zip(cuts, cuts[1:]) if text[start:end].strip()]


def key(word):
    return word.replace("+", "").replace("ё", "е")


def align(plain, marked):
    """The marked partner of each plain word, or None. The same input gives the same answer."""
    found = [None] * len(plain)
    blocks = SequenceMatcher(None, [key(word) for word in plain], [key(word) for word in marked], autojunk=False)
    for i, j, size in blocks.get_matching_blocks():
        found[i:i + size] = marked[j:j + size]
    return found


class Word:
    """A word, what stands before it, and whether it needs its mark to be understood."""

    def __init__(self, before, text, marked, is_needed):
        self.before = before
        self.is_needed = is_needed
        self.plain, self.stressed = self._write(text, marked)

    @staticmethod
    def _write(text, marked):
        """The capitals come from the text, the marks and each ё from `marked`. ё and a single vowel need no mark."""
        plain, stressed = "", ""
        has_choice = sum(letter in VOWELS for letter in marked) > 1
        for part in re.findall(r"\+?[^+]", marked):
            letter = text[len(plain)]
            if part[-1] == "ё" and letter in "еЕ":
                letter = "ё" if letter == "е" else "Ё"
            plain += letter
            is_marked = len(part) > 1 and part[-1] in VOWELS and part[-1] != "ё" and has_choice
            stressed += letter + (ACUTE if is_marked else "")
        return plain, stressed


class Marked:
    """A sentence with its marks. `unmatched` words got none from RUAccent, and all of them did not when it failed."""

    def __init__(self, words, after, unmatched, has_failed):
        self.words = words
        self.after = after
        self.unmatched = unmatched
        self.has_failed = has_failed

    @property
    def plain(self):
        return "".join(word.before + word.plain for word in self.words) + self.after

    @property
    def stressed(self):
        return "".join(word.before + word.stressed for word in self.words) + self.after

    @property
    def needed(self):
        """Marks only where a word could be another one without."""
        return "".join(word.before + (word.stressed if word.is_needed else word.plain) for word in self.words) + self.after


class Stress:
    def __init__(self, accent, rules=RULES):
        self.accent = accent
        self.rules = rules
        self.is_near = re.compile(rules["near"]["when"])

    def mark(self, text):
        """Takes a sentence that `respell` has been through: "+" stands before a vowel whose stress is known."""
        found = list(WORD.finditer(text))
        starts = [0, *(match.end() for match in found)]
        before = [text[start:match.start()] for start, match in zip(starts, found)]
        after = text[starts[-1]:]
        written = [match.group().replace("+", "") for match in found]
        own = [match.group().lower() if "+" in match.group() else None for match in found]
        plain = [word.lower() for word in written]
        # RUAccent deletes what it does not know, which would glue the words around it.
        spoken = self.accent.normalize.sub(" ", text.replace("+", "").lower())
        try:
            marked, has_failed = align(plain, WORD.findall(self.accent.process_all(spoken))), False
        except Exception:       # It indexes a list by word number. The sentence is spoken without its marks.
            marked, has_failed = [None] * len(plain), True
        clause = [0]
        for gap in before[1:]:
            clause.append(clause[-1] + bool(CLAUSE_END.search(gap)))
        words = []
        for i, word in enumerate(plain):
            chosen, is_needed = self._pick(i, plain, clause, own[i], marked[i])
            words.append(Word(before[i], written[i], chosen, is_needed))
        return Marked(words, after, marked.count(None), has_failed)

    def _pick(self, i, plain, clause, own, marked):
        word, near = plain[i], self.rules["near"]
        if own:
            return own, True
        if word in self.rules["always"]:
            return self.rules["always"][word], True
        if word in near["words"]:
            following = range(i + 1, min(i + 1 + near["within"], len(plain)))
            if any(clause[j] == clause[i] and self.is_near.search(plain[j]) for j in following):
                return near["words"][word], True
        if word in self.rules["asWritten"] or marked is None or marked.count("+") > 1:
            return word, False
        return marked, word in self.accent.omographs


class ZeroTypes:
    """transformers 5 no longer returns token_type_ids, which these ONNX models require: zeros for a single segment."""

    def __init__(self, session):
        self.session = session
        self.wanted = {entry.name for entry in session.get_inputs()}

    def __getattr__(self, name):
        return getattr(self.session, name)

    def run(self, outputs, inputs, *rest):
        import numpy as np
        if "token_type_ids" in self.wanted and "token_type_ids" not in inputs:
            inputs = {**inputs, "token_type_ids": np.zeros_like(inputs["input_ids"])}
        return self.session.run(outputs, inputs, *rest)


def load_accent(directory):
    """What `load()` does, without its downloads, its rules in pickles and its small dictionary."""
    from ruaccent import RUAccent

    def read(name):
        with gzip.open(Path(directory, "dictionary", f"{name}.json.gz")) as file:
            return json.load(file)

    accent = RUAccent()
    accent.tiny_mode = True     # every word gets a mark, and the rules in pickles are never imported
    accent.omographs = {**read("omographs"), "коса": ["к+оса", "кос+а"]}
    accent.yo_words, accent.yo_homographs = read("yo_words"), read("yo_homographs")
    accent.accents = {**read("accents"), **accent.letters_accent}
    accent.omograph_model.load(f"{directory}/nn/nn_omograph/turbo3.1", device="CPU")
    accent.accent_model.load(f"{directory}/nn/nn_accent/", device="CPU")
    accent.yo_homograph_model.load(f"{directory}/nn/nn_yo_homograph_resolver", device="CPU")
    for model in (accent.omograph_model, accent.accent_model, accent.yo_homograph_model):
        model.session = ZeroTypes(model.session)
    return accent


def self_test(directory):
    """Compares the four texts of the listening test with their marks, which were corrected by hand."""
    used = []

    def watch(event, args):
        refuse_network(event, args)
        if event == "pickle.find_class":
            used.append(event)

    sys.addaudithook(watch)
    stress = Stress(load_accent(directory))
    for number, want in enumerate(RULES["selfTest"], 1):
        marked = [stress.mark(sentence) for sentence in sentences(want.replace(ACUTE, ""))]
        got = " ".join(sentence.stressed for sentence in marked)
        if got != want or any(sentence.unmatched for sentence in marked):
            sys.exit(f"Stress marks: text {number} is not the corrected one:\n{got}\n{want}")
    if stress.mark("«Проверь и/или: 5% замков, а_б - всё…»").unmatched:
        sys.exit("Stress marks: a word was lost between signs")
    if used or any("koziev" in name or "rule_accent" in name for name in sys.modules):
        sys.exit("Stress marks: RUAccent has loaded a pickle or its downloaded code")
    print(f"Stress marks: {len(RULES['selfTest'])} texts are right")


if __name__ == "__main__":
    import os
    os.environ.update(HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1", USE_HUB_KERNELS="NO")
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8")
    if len(sys.argv) != 3 or sys.argv[2] != "--self-test":
        sys.exit("Usage: python -I tts_qwen_stress.py DIR --self-test")
    self_test(sys.argv[1])
