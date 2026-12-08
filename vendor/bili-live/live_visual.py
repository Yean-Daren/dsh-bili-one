#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Independent, read-only live-video sampler; never starts or stops ASR.

visual.stop, parent/watch death or revoked permission stops this worker.
visual.json points to an already complete
JPEG; readers should read the JSON once, then open its `file` in the same dir.
Timestamps are local receipt times in Unix milliseconds, not source video PTS.
--max-age expires buffered panels, not the worker or the last published image.
No network, subprocess, or capture is started merely by importing this module.
"""
import argparse
import ctypes
import io
import json
import math
import os
import queue
import shutil
import signal
import subprocess
import threading
import time
import uuid
from collections import deque
from datetime import datetime, timezone
from pathlib import Path

from PIL import Image, ImageDraw
from live_audio import resolve_stream_url, UA
from live_archive import acquire_worker_lock

WIDTH, HEIGHT = 640, 360
FRAME_BYTES = WIDTH * HEIGHT * 3
JPEG_LIMIT = 2_000_000  # Strictly below both decimal 2 MB and binary 2 MiB.


def unix_ms():
    return time.time_ns() // 1_000_000


def parent_alive(pid):
    if not pid:
        return True
    if os.name == "nt":
        # OpenProcess handles are pointer-sized on 64-bit Windows.
        kernel = ctypes.WinDLL("kernel32", use_last_error=True)
        kernel.OpenProcess.argtypes = [ctypes.c_ulong, ctypes.c_int, ctypes.c_ulong]
        kernel.OpenProcess.restype = ctypes.c_void_p
        kernel.WaitForSingleObject.argtypes = [ctypes.c_void_p, ctypes.c_ulong]
        kernel.WaitForSingleObject.restype = ctypes.c_ulong
        kernel.CloseHandle.argtypes = [ctypes.c_void_p]
        kernel.CloseHandle.restype = ctypes.c_int
        handle = kernel.OpenProcess(0x00100000, False, pid)  # SYNCHRONIZE
        if not handle:
            # Access denied is not proof of death. Invalid PID is error 87.
            return ctypes.get_last_error() != 87
        try:
            return kernel.WaitForSingleObject(handle, 0) == 258  # WAIT_TIMEOUT
        finally:
            kernel.CloseHandle(handle)
    try:
        os.kill(pid, 0)
        return True
    except ProcessLookupError:
        return False
    except PermissionError:
        return True


def atomic_bytes(path, data):
    tmp = path.with_name(path.name + "." + uuid.uuid4().hex + ".tmp")
    try:
        with tmp.open("xb") as fh:
            fh.write(data)
            fh.flush()
            os.fsync(fh.fileno())
        os.replace(str(tmp), str(path))
    finally:
        try:
            tmp.unlink(missing_ok=True)
        except OSError:
            pass


def atomic_json(path, data):
    atomic_bytes(path, json.dumps(data, ensure_ascii=True, indent=2).encode("utf-8"))


def hsv_signature(image):
    # A sequence of RGB->HSV pixel triples, NOT differences over flattened bytes.
    return tuple(image.resize((64, 36), Image.Resampling.BILINEAR).convert("HSV").getdata())


def hsv_difference(before, after):
    """0..255-ish mean weighted HSV distance; hue is circular and S-weighted.

    Pillow H is 0..255 on a 256-step circle. Double its shortest distance to
    normalize to the S/V range. Achromatic pixels must not produce hue spikes.
    Weights: hue .4 * min(saturation), saturation .2, value .4.
    """
    total = 0.0
    for (h0, s0, v0), (h1, s1, v1) in zip(before, after):
        hue = abs(h1 - h0)
        hue = 2 * min(hue, 256 - hue)
        total += (0.4 * hue * min(s0, s1) / 255.0
                  + 0.2 * abs(s1 - s0) + 0.4 * abs(v1 - v0))
    return total / len(after)


def montage_jpeg(frames):
    columns = 1 if len(frames) == 1 else 2
    rows = (len(frames) + columns - 1) // columns
    panel_height = HEIGHT + 24
    canvas = Image.new("RGB", (columns * WIDTH, rows * panel_height), "black")
    draw = ImageDraw.Draw(canvas)
    for index, (captured_at, _monotonic, image) in enumerate(frames):
        x, y = (index % columns) * WIDTH, (index // columns) * panel_height
        stamp = datetime.fromtimestamp(captured_at / 1000, timezone.utc)
        label = stamp.strftime("%Y-%m-%d %H:%M:%S.") + "%03d UTC" % (captured_at % 1000)
        draw.text((x + 6, y + 5), label, fill="white")
        canvas.paste(image, (x, y + 24))
    # At most four small panels normally fit at quality 85. Enforce the bound
    # even for adversarial high-entropy content rather than assuming it fits.
    for quality in (85, 75, 60, 45):
        output = io.BytesIO()
        canvas.save(output, format="JPEG", quality=quality, optimize=True)
        data = output.getvalue()
        if len(data) < JPEG_LIMIT:
            return data
    while canvas.width > 160:
        canvas = canvas.resize((canvas.width // 2, canvas.height // 2), Image.Resampling.LANCZOS)
        output = io.BytesIO()
        canvas.save(output, format="JPEG", quality=45, optimize=True)
        data = output.getvalue()
        if len(data) < JPEG_LIMIT:
            return data
    raise RuntimeError("Could not encode montage below 2 MB")


def prune_images(directory, current_name, prefix="visual"):
    # Retain current + one predecessor, including old runs. Never touch ASR
    # files, metadata, logs, or files with a non-worker-generated filename.
    candidates = []
    for path in directory.glob(prefix + "-*-*.jpg"):
        pieces = path.stem.split("-")
        if (len(pieces) != 3 or len(pieces[1]) != 32
                or any(ch not in "0123456789abcdef" for ch in pieces[1])
                or not pieces[2].isdigit()):
            continue
        try:
            candidates.append((path.stat().st_mtime_ns, path.name, path))
        except OSError:
            continue
    candidates.sort(reverse=True)
    previous = next((name for _, name, _ in candidates if name != current_name), None)
    for _, name, path in candidates:
        if name not in (current_name, previous):
            try:
                path.unlink()
            except OSError:
                pass  # Windows readers may still hold the file open.


class FrameReader(threading.Thread):
    """A bounded queue and exact frame reads keep main-loop cancellation live."""
    def __init__(self, pipe):
        super().__init__(name="visual-frames", daemon=True)
        self.pipe = pipe
        self.frames = queue.Queue(maxsize=2)
        self.done = threading.Event()
        self.stop = threading.Event()

    def run(self):
        try:
            while not self.stop.is_set():
                data = bytearray()
                while len(data) < FRAME_BYTES and not self.stop.is_set():
                    chunk = self.pipe.read(FRAME_BYTES - len(data))
                    if not chunk:
                        return  # Discard a truncated final frame.
                    data.extend(chunk)
                if len(data) != FRAME_BYTES:
                    return
                packet = (unix_ms(), time.monotonic(), bytes(data))
                try:
                    self.frames.put_nowait(packet)
                except queue.Full:
                    try:
                        self.frames.get_nowait()
                    except queue.Empty:
                        pass
                    self.frames.put_nowait(packet)
        except (OSError, ValueError):
            pass  # Pipe is closed during intentional child cleanup.
        finally:
            self.done.set()


def close_capture(proc, reader):
    if reader is not None:
        reader.stop.set()
    if proc is not None:
        try:
            if proc.poll() is None:
                proc.terminate()
            proc.wait(timeout=3)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait(timeout=3)
        finally:
            # Killing the writer first releases a thread blocked in pipe.read.
            if reader is not None:
                reader.join(timeout=2)
            if proc.stdout is not None:
                proc.stdout.close()


def positive_float(value):
    result = float(value)
    if not math.isfinite(result) or result <= 0:
        raise argparse.ArgumentTypeError("must be a finite positive number")
    return result


def nonnegative_float(value):
    result = float(value)
    if not math.isfinite(result) or result < 0:
        raise argparse.ArgumentTypeError("must be a finite nonnegative number")
    return result


def main():
    parser = argparse.ArgumentParser(description="Independent Bilibili live visual worker")
    parser.add_argument("--room", type=int, required=True)
    parser.add_argument("--dir", required=True)
    parser.add_argument("--ffmpeg", default="")
    parser.add_argument("--interval", type=positive_float, default=2.0)
    parser.add_argument("--threshold", type=nonnegative_float, default=12.0)
    parser.add_argument("--buffer", type=int, choices=(2, 3, 4), default=4)
    parser.add_argument("--max-age", type=positive_float, default=30.0)
    parser.add_argument("--parent-pid", type=int, default=0)
    parser.add_argument("--watch-pid", type=int, default=0)
    args = parser.parse_args()
    if args.room <= 0 or args.parent_pid < 0 or args.watch_pid < 0:
        parser.error("room must be positive and parent/watch-pid must be nonnegative")

    directory = Path(args.dir).expanduser().resolve()
    directory.mkdir(parents=True, exist_ok=True)
    acquire_worker_lock(directory, "visual")
    status_path = directory / "visual.json"
    stop_path = directory / "visual.stop"
    shutdown = threading.Event()
    for sig in (signal.SIGINT, signal.SIGTERM):
        signal.signal(sig, lambda _sig, _frame: shutdown.set())

    allow_path = directory.parent.parent / "live-allow.json"
    gate = {"checked": -math.inf, "allowed": False, "untilOffline": True}

    def stopping():
        if shutdown.is_set() or stop_path.exists():
            return True
        if not parent_alive(args.parent_pid) or not parent_alive(args.watch_pid):
            return True
        now = time.monotonic()
        if now - gate["checked"] >= 1.0:
            gate["checked"] = now
            gate["allowed"] = False  # Missing/corrupt allowlist fails closed.
            try:
                data = json.loads(allow_path.read_text(encoding="utf-8"))
                entry = (data.get("rooms") or {}).get(str(args.room))
                if data.get("enforce", True) is False:
                    gate["allowed"] = True
                    gate["untilOffline"] = False
                elif isinstance(entry, dict):
                    expiry = entry.get("expires_at")
                    allowed = not expiry or datetime.fromisoformat(str(expiry)).timestamp() > time.time()
                    gate["allowed"] = allowed
                    gate["untilOffline"] = bool(entry.get("until_offline"))
            except (OSError, ValueError, TypeError, AttributeError):
                pass
        return not gate["allowed"]

    def pause(seconds):
        until = time.monotonic() + seconds
        while not stopping():
            remaining = until - time.monotonic()
            if remaining <= 0:
                return
            shutdown.wait(min(0.25, remaining))

    status = {"runId": uuid.uuid4().hex, "seq": 0, "capturedAt": 0,
              "frames": [], "file": "", "state": "starting", "pid": os.getpid(),
              "parentPid": args.parent_pid, "watchPid": args.watch_pid}
    frames = deque(maxlen=args.buffer)
    last_signature = None
    proc = reader = None
    failures = 0
    exit_code = 0

    def expire_frames():
        cutoff = time.monotonic() - args.max_age
        while frames and frames[0][1] < cutoff:
            frames.popleft()

    try:
        atomic_json(status_path, status)
        given = args.ffmpeg or os.environ.get("DSH_BILI_LIVE_FFMPEG") or "ffmpeg"
        ffmpeg = shutil.which(given)
        if not ffmpeg:
            raise RuntimeError("ffmpeg not found; specify --ffmpeg or DSH_BILI_LIVE_FFMPEG")
        while not stopping():
            proc = reader = None
            # URL resolution has a 15s urllib timeout internally. Keep it off
            # the control thread, too: stop/parent checks stay responsive.
            resolved = queue.Queue(maxsize=1)

            def resolve_target(destination=resolved):
                try:
                    destination.put((resolve_stream_url(args.room), None))
                except Exception as exc:
                    destination.put((None, exc))

            resolver = threading.Thread(target=resolve_target, name="visual-url", daemon=True)
            resolver.start()
            try:
                deadline = time.monotonic() + 20
                while not stopping():
                    try:
                        url, error = resolved.get(timeout=0.25)
                        if error is not None:
                            if gate["untilOffline"]:
                                status["permissionEnded"] = True
                                status["lastError"] = "This-session permission ended after stream resolution failed: %s" % error
                                shutdown.set()
                            raise RuntimeError("Stream URL resolution failed: %s" % error)
                        break
                    except queue.Empty:
                        if time.monotonic() >= deadline:
                            # Do not accumulate unresolved network threads.
                            raise TimeoutError("Stream URL resolver timed out")
                else:
                    break
                if stopping():
                    break
                command = [
                    ffmpeg, "-nostdin", "-hide_banner", "-loglevel", "warning",
                    "-rw_timeout", "15000000", "-user_agent", UA,
                    "-headers", "Referer: https://live.bilibili.com/" + chr(13) + chr(10),
                    "-threads", "1", "-i", url, "-map", "0:v:0", "-an", "-sn", "-dn",
                    "-filter_threads", "1", "-vf",
                    "fps=1/%s,scale=640:360:force_original_aspect_ratio=decrease,"
                    "pad=640:360:(ow-iw)/2:(oh-ih)/2,setsar=1" % args.interval,
                    "-threads", "1", "-pix_fmt", "rgb24", "-f", "rawvideo", "pipe:1",
                ]
                with (directory / "visual.ffmpeg.log").open("ab", buffering=0) as errors:
                    try:
                        proc = subprocess.Popen(
                            command, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                            stderr=errors, bufsize=0,
                            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
                        reader = FrameReader(proc.stdout)
                        reader.start()
                        last_frame = time.monotonic()
                        stall_timeout = max(20.0, args.interval * 4 + 10)
                        while not stopping():
                            expire_frames()
                            try:
                                captured_at, received_at, raw = reader.frames.get(timeout=0.25)
                            except queue.Empty:
                                if reader.done.is_set():
                                    raise RuntimeError("ffmpeg stream ended or frame was truncated")
                                if time.monotonic() - last_frame > stall_timeout:
                                    raise TimeoutError("ffmpeg produced no complete frame before timeout")
                                continue
                            last_frame = time.monotonic()
                            failures = 0
                            if time.monotonic() - received_at > args.max_age:
                                continue
                            image = Image.frombytes("RGB", (WIDTH, HEIGHT), raw)
                            # Fresh single frame for explicit QQ screenshot requests;
                            # independent of scene-change sampling and montage TTL.
                            raw_name = "capture-%s-%d.jpg" % (status["runId"], captured_at)
                            output = io.BytesIO()
                            image.save(output, format="JPEG", quality=85, optimize=True)
                            atomic_bytes(directory / raw_name, output.getvalue())
                            status = {**status, "rawFile": raw_name,
                                      "rawCapturedAt": captured_at, "state": "running"}
                            atomic_json(status_path, status)
                            prune_images(directory, raw_name, "capture")
                            signature = hsv_signature(image)
                            difference = (None if last_signature is None
                                          else hsv_difference(last_signature, signature))
                            # Compare against last accepted frame, not last poll:
                            # gradual changes accumulate; threshold=0 still does
                            # not republish perfectly static frames.
                            if difference is not None and (difference == 0 or difference < args.threshold):
                                continue
                            expire_frames()
                            frames.append((captured_at, received_at, image))
                            sequence = status["seq"] + 1
                            name = "visual-%s-%d.jpg" % (status["runId"], sequence)
                            atomic_bytes(directory / name, montage_jpeg(frames))
                            next_status = {**status, "seq": sequence, "capturedAt": captured_at,
                                           "frames": [{"capturedAt": item[0]} for item in frames],
                                           "file": name, "state": "running", "lastError": ""}
                            atomic_json(status_path, next_status)
                            status = next_status
                            last_signature = signature
                            prune_images(directory, name)
                    finally:
                        close_capture(proc, reader)
                        proc = reader = None
            except Exception as exc:
                if stopping():
                    break
                status["lastError"] = "%s: %s" % (type(exc).__name__, exc)
                status["state"] = "reconnecting"
                atomic_json(status_path, status)
                if resolver.is_alive():
                    # A timed-out resolver may be stuck below urllib's timeout;
                    # end this worker rather than leak unbounded daemon threads.
                    exit_code = 1
                    break
                failures += 1
                pause(min(30.0, 2.0 ** min(failures, 5)))
    except Exception as exc:
        status["lastError"] = "%s: %s" % (type(exc).__name__, exc)
        exit_code = 1
    finally:
        try:
            close_capture(proc, reader)
        finally:
            status["state"] = "stopped"
            status["stoppedAt"] = unix_ms()
            try:
                owner = json.loads(status_path.read_text(encoding="utf-8"))
                if owner.get("runId") == status["runId"]:
                    atomic_json(status_path, status)
            except (OSError, ValueError, AttributeError):
                pass  # A later owner must never be overwritten during cleanup.
    return exit_code


if __name__ == "__main__":
    raise SystemExit(main())
