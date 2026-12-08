"""Append-only text archive. No network, no recording, no automatic deletion."""
import atexit
import json
import os
import uuid
from datetime import datetime, timezone, timedelta
from pathlib import Path

UTC = timezone.utc
BEIJING = timezone(timedelta(hours=8))
_LOCKS = []


def utc_now():
    return datetime.now(UTC).isoformat(timespec="milliseconds")


def acquire_worker_lock(directory, kind):
    """OS-held lock, released even after process death; never trusts stale PID files."""
    path = Path(directory) / (kind + ".capture.lock")
    fh = path.open("a+b")
    try:
        if path.stat().st_size == 0:
            fh.write(b"0")
            fh.flush()
        fh.seek(0)
        if os.name == "nt":
            import msvcrt
            msvcrt.locking(fh.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl
            fcntl.flock(fh.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        fh.close()
        raise RuntimeError("Another %s worker already owns this room directory" % kind)
    _LOCKS.append(fh)
    atexit.register(fh.close)


class ArchiveWriteError(RuntimeError):
    pass


class TextArchive:
    def __init__(self, directory, room, kind):
        self.root = Path(directory) / "archive"
        self.room = int(room)
        self.kind = kind
        self.run_id = uuid.uuid4().hex
        self.sequence = 0
        self.write("coverage", {"event": "capture_started", "started_at": utc_now(),
                               "actual_live_started_at": None,
                               "note": "Capture start is not broadcast/recording start"})

    def write(self, stream, record):
        try:
            return self._write(stream, record)
        except OSError as exc:
            raise ArchiveWriteError("Full text archive write failed: " + str(exc)) from exc

    def _write(self, stream, record):
        self.sequence += 1
        now = datetime.now(UTC)
        day = now.astimezone(BEIJING).date().isoformat()
        folder = self.root / day
        folder.mkdir(parents=True, exist_ok=True)
        row = {"schema_version": 2, "room_id": self.room,
               "capture_kind": self.kind, "capture_run_id": self.run_id,
               "archive_sequence": self.sequence, "archived_at": now.isoformat(timespec="milliseconds"),
               **record}
        # Per-run files avoid competing append writers. Fail loudly on archive errors.
        path = folder / (stream + "-" + self.kind + "-" + self.run_id + ".jsonl")
        with path.open("a", encoding="utf-8") as fh:
            fh.write(json.dumps(row, ensure_ascii=False) + "\n")
            fh.flush()
        return row


def server_time(value):
    """Accept seconds/milliseconds epoch only. Unknown/local text stays explicitly unknown."""
    try:
        epoch = float(value)
        if epoch > 100000000000:
            epoch /= 1000
        dt = datetime.fromtimestamp(epoch, UTC)
        if not 2020 <= dt.year <= datetime.now(UTC).year + 1:
            return None
        return dt.isoformat(timespec="milliseconds")
    except (TypeError, ValueError, OverflowError, OSError):
        return None
