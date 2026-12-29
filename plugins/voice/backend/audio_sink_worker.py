"""Plays 16-bit mono PCM through the Windows wave API and can stop at any moment.

    python -I audio_sink_worker.py

Requests: probe (rate), write (rate and PCM), drain, stop (fade). The device is open from the first write to the next drain or stop,
so a new sound always goes to the current default device. When stdin closes, the sound ends and so does the process.
"""
import ctypes
import json
import os
import queue
import sys
import threading
import time
from array import array
from ctypes import wintypes

AHEAD_S = 0.5           # a write is answered when no more than this is left to play
FADE_S = 0.04
STALL_S = 5             # a device that plays nothing for this long is lost
WAVE_MAPPER = 0xFFFFFFFF
DONE = 1                # WHDR_DONE
TIME_SAMPLES = 2


class WaveFormat(ctypes.Structure):
    _pack_ = 1
    _fields_ = [("tag", wintypes.WORD), ("channels", wintypes.WORD), ("rate", wintypes.DWORD),
                ("bytes_per_second", wintypes.DWORD), ("block", wintypes.WORD), ("bits", wintypes.WORD),
                ("extra", wintypes.WORD)]


class WaveHeader(ctypes.Structure):
    _fields_ = [("data", ctypes.c_void_p), ("length", wintypes.DWORD), ("recorded", wintypes.DWORD),
                ("user", ctypes.c_size_t), ("flags", wintypes.DWORD), ("loops", wintypes.DWORD),
                ("next", ctypes.c_void_p), ("reserved", ctypes.c_size_t)]


class Position(ctypes.Structure):
    _fields_ = [("kind", wintypes.UINT), ("value", wintypes.DWORD), ("rest", wintypes.DWORD)]


winmm = ctypes.WinDLL("winmm")
winmm.waveOutOpen.argtypes = [ctypes.POINTER(wintypes.HANDLE), wintypes.UINT, ctypes.POINTER(WaveFormat),
                              ctypes.c_size_t, ctypes.c_size_t, wintypes.DWORD]
for name in ("waveOutPrepareHeader", "waveOutUnprepareHeader", "waveOutWrite"):
    getattr(winmm, name).argtypes = [wintypes.HANDLE, ctypes.POINTER(WaveHeader), wintypes.UINT]
winmm.waveOutGetPosition.argtypes = [wintypes.HANDLE, ctypes.POINTER(Position), wintypes.UINT]
for name in ("waveOutReset", "waveOutClose"):
    getattr(winmm, name).argtypes = [wintypes.HANDLE]


class DeviceError(Exception):
    pass


def call(function, *args):
    result = function(*args)
    if result:
        raise DeviceError(f"The sound device failed ({function.__name__}, error {result})")


class Device:
    def __init__(self, rate):
        self.rate = rate
        self.handle = wintypes.HANDLE()
        self.headers = []               # (header, buffer): both must live until the device has let go of them
        self.sound = array("h")
        self.moved = (0, time.monotonic())
        layout = WaveFormat(1, 1, rate, rate * 2, 2, 16, 0)
        call(winmm.waveOutOpen, ctypes.byref(self.handle), WAVE_MAPPER, ctypes.byref(layout), 0, 0, 0)

    def write(self, pcm):
        buffer = ctypes.create_string_buffer(pcm, len(pcm))
        header = WaveHeader(data=ctypes.addressof(buffer), length=len(pcm))
        call(winmm.waveOutPrepareHeader, self.handle, ctypes.byref(header), ctypes.sizeof(header))
        self.headers.append((header, buffer))
        call(winmm.waveOutWrite, self.handle, ctypes.byref(header), ctypes.sizeof(header))
        self.sound.frombytes(pcm)

    def played(self):
        """How many samples have been heard."""
        position = Position(kind=TIME_SAMPLES)
        call(winmm.waveOutGetPosition, self.handle, ctypes.byref(position), ctypes.sizeof(position))
        if position.kind != TIME_SAMPLES:
            raise DeviceError("The sound device does not tell its position")
        if position.value != self.moved[0]:
            self.moved = (position.value, time.monotonic())
        elif not self.done() and time.monotonic() - self.moved[1] > STALL_S:
            raise DeviceError("The sound device plays nothing")
        return min(position.value, len(self.sound))

    def left_s(self):
        return (len(self.sound) - self.played()) / self.rate

    def done(self):
        return all(header.flags & DONE for header, _ in self.headers)

    def stop(self, fade):
        """Silence, at once or after a short fade. Returns the milliseconds heard."""
        heard = self.played()
        winmm.waveOutReset(self.handle)
        size = int(FADE_S * self.rate)
        tail = self.sound[heard:heard + size]
        if fade and tail:
            self.write(array("h", (int(s * (1 - i / len(tail))) for i, s in enumerate(tail))).tobytes())
            limit = time.monotonic() + 4 * FADE_S
            while not self.done() and time.monotonic() < limit:
                time.sleep(0.005)
            heard += len(tail)
        self.close()
        return round(1000 * heard / self.rate)

    def close(self):
        """Ends the sound. A lost device answers errors here, and there is nothing left to do about it."""
        winmm.waveOutReset(self.handle)
        for header, _ in self.headers:
            winmm.waveOutUnprepareHeader(self.handle, ctypes.byref(header), ctypes.sizeof(header))
        winmm.waveOutClose(self.handle)


class Player:
    def __init__(self, answer):
        self.answer = answer
        self.device = None
        self.writes = []                # ids of the writes that are not answered yet
        self.drain = None

    def take(self, request, pcm):
        if request["op"] == "probe":
            try:
                device = Device(request["rate"])
                device.close()
                self.answer({"id": request["id"], "player": True, "python": sys.executable})
            except DeviceError as error:
                self.answer({"id": request["id"], "error": "player_unavailable", "message": str(error)})
        elif request["op"] == "write":
            self.writes.append(request["id"])
            if self.device is None:
                self.device = Device(request["rate"])
            if self.device.rate != request["rate"]:
                raise DeviceError("The sound changed its sample rate")
            self.device.write(pcm)
        elif request["op"] == "drain":
            self.drain = request["id"]
            if self.device is None:
                self.finish()
        else:
            device, self.device = self.device, None
            self.finish()
            try:
                self.answer({"id": request["id"], "ms": device.stop(request["fade"]) if device else 0})
            except DeviceError as error:
                device.close()
                self.answer({"id": request["id"], "error": "device_lost", "message": str(error)})

    def settle(self):
        """Answers what has come true since the last look."""
        if self.writes and self.device.left_s() <= AHEAD_S:
            for request in self.writes:
                self.answer({"id": request})
            self.writes = []
        if self.drain is not None and self.device.done():
            self.end()
            self.finish()
        elif self.drain is not None:
            self.device.played()        # notices a device that stands still

    def finish(self, **details):
        for request in [*self.writes, *([] if self.drain is None else [self.drain])]:
            self.answer({"id": request, **details})
        self.writes, self.drain = [], None

    def end(self):
        device, self.device = self.device, None
        if device:
            device.close()

    def fail(self, error):
        self.end()
        self.finish(error="device_lost", message=str(error))


def read_requests(requests):
    source = sys.stdin.buffer
    for line in source:
        request = json.loads(line)
        requests.put((request, source.read(request["bytes"])))
    requests.put(None)


def main():
    answers = os.fdopen(os.dup(1), "wb")
    os.dup2(2, 1)

    def answer(header):
        answers.write(json.dumps(header).encode() + b"\n")
        answers.flush()

    requests = queue.Queue()
    threading.Thread(target=read_requests, args=(requests,), daemon=True).start()
    player = Player(answer)
    while True:
        try:
            try:
                entry = requests.get(timeout=0.005 if player.device else None)
            except queue.Empty:
                pass
            else:
                if entry is None:
                    player.end()
                    return
                player.take(*entry)
            if player.device:
                player.settle()
        except DeviceError as error:
            player.fail(error)


if __name__ == "__main__":
    main()
