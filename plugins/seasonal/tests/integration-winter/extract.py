"""Independently extract and verify the QA pair. Run with SOURCE OUTPUT SCRATCH."""
import hashlib
import json
from pathlib import Path
import sys
import tempfile
import wave
import zipfile

from PIL import Image


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def load(path):
    return json.loads(path.read_bytes())


def check_art(root):
    art = root / "decorations/paper"
    dimensions = {}
    packs = list((art / "packs").glob("*.json"))
    assert len(packs) == 6
    for path in packs:
        pack = load(path)
        assert path.stem == pack["id"]
        assert pack["completion"] == {
            "id": "christmas-and-new-year",
            "cues": ["w-silent-night", "w-sugar-plum"],
        }
        for item in pack["images"]:
            size = item["width"], item["height"]
            assert dimensions.setdefault(item["id"], size) == size
    assert set(dimensions) == {p.stem for p in (art / "images").glob("*.png")}
    for name, size in dimensions.items():
        with Image.open(art / "images" / (name + ".png")) as image:
            image.load()
            assert image.format == "PNG" and image.size == size
    for name in ["w-silent-night", "w-sugar-plum"]:
        path = art / "cues" / (name + ".wav")
        assert path.read_bytes() == (plugin / path.relative_to(root)).read_bytes()
        with wave.open(str(path)) as sound:
            assert sound.getparams()[:3] == (2, 2, 48000)
            count = sound.getnframes()
            samples = sound.readframes(count)
            assert 0 < count <= 240000 and len(samples) == count * 4 and any(samples)
            print(name, count, "stereo frames", sha(path))
    print(len(packs), "packs,", len(dimensions), "decoded PNGs, 2 original PCM WAVs")


def extract(record, revision, root):
    descriptor = load(plugin / "plugin.json")
    descriptor["version"] += f"-winter.{revision}"
    archive = out / f"seasonal-{descriptor['version']}.flockplugin"
    assert record["name"] == archive.name and record["sha256"] == sha(archive)
    assert record["bytes"] == archive.stat().st_size
    with zipfile.ZipFile(archive) as z:
        assert z.namelist() == ["SHA256SUMS", *sorted(expected)]
        assert z.testzip() is None
        z.extractall(root)
    assert load(root / "plugin.json") == descriptor
    for name, original in expected.items():
        if original is not None:
            assert (root / name).read_bytes() == original.read_bytes(), name
    hashes = {key: sha(root / key) for key in sorted(expected)}
    sums = "".join(f"{digest}  {key}\n" for key, digest in hashes.items())
    assert (root / "SHA256SUMS").read_bytes() == sums.encode()
    hashes["SHA256SUMS"] = sha(root / "SHA256SUMS")
    assert hashes == record["entries"]
    print(archive.name, sha(archive), len(hashes), "CRCs,", len(expected), "sums matched")
    check_art(root)
    return hashes


if not __debug__:
    raise RuntimeError("Assertions required")
source, out, scratch = map(Path, sys.argv[1:])
plugin = Path(__file__).resolve().parents[2]
report = load(out / "verification.json")
assert Path(report["input"]).samefile(source) and report["byteIdenticalRebuild"]
measurements = source / "measurements.json"
assert sha(measurements) == report["measurementsSha256"]
print("measurements.json", sha(measurements))
expected = {p.relative_to(source).as_posix(): p
            for p in (source / "decorations").rglob("*") if p.is_file()}
assert {k: sha(v) for k, v in expected.items()} == load(measurements)["sha256"]
print(len(expected), "exact source files verified against measurements")
for module in ("backend/index.mjs", "backend/json.mjs", "backend/catalog.mjs",
               "backend/protocol.mjs", "src/calendar/calendar.mjs", "src/selection/selection.mjs"):
    expected[module] = plugin / module
expected["plugin.json"] = None
results = []
for record, revision in zip(report["packages"], (7, 8), strict=True):
    with tempfile.TemporaryDirectory(dir=scratch) as work:
        results.append(extract(record, revision, Path(work)))
assert {k for k in results[0] if results[0][k] != results[1][k]} == {"plugin.json", "SHA256SUMS"}
print("PASS. Only plugin.json and SHA256SUMS differ.")
