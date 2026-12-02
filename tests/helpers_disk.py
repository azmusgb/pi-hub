"""Shared helper for the never-stored tests (the Room view's camera, A17): which files a piece of code wrote, counting
only what it could have written, so files other processes write meanwhile (tests/gates.sh runs the browser gates beside
pytest) never count."""
import os
import sys
import tempfile


def walk_files(roots):
    """Every file under the roots."""
    out = set()
    for root in roots:
        for d, _, names in os.walk(root):
            out.update(os.path.join(d, n) for n in names)
    return out


_WRITE_FLAGS = os.O_WRONLY | os.O_RDWR | os.O_CREAT | os.O_APPEND | os.O_TRUNC
_opened_for_writing = []  # the list a watch is filling, or none: the hook below is for the whole process and stays


def _note_writes(event, args):
    if event != "open" or not _opened_for_writing or not isinstance(args[0], (str, bytes, os.PathLike)):
        return
    path, mode, flags = args
    path = os.path.abspath(os.fsdecode(path))
    writing = (flags or 0) & _WRITE_FLAGS or (isinstance(mode, str) and any(c in mode for c in "wax+"))
    if writing and path != os.devnull:  # the capture's stderr goes to os.devnull, which is not the disk
        _opened_for_writing[-1].append(path)


sys.addaudithook(_note_writes)


def disk_writes(monkeypatch, tmp_path, action):
    """The files written while action() runs, by what it can reach and nothing else: every file this process opens
    for writing, wherever it is, and every file that appears in a fresh working directory and temporary directory,
    which is where a capture started from here would put one. Other processes (tests/gates.sh runs browser gates
    beside pytest, and they write screenshots into the repo) never land in either."""
    work, scratch = tmp_path / "cwd", tmp_path / "tmp"
    work.mkdir()
    scratch.mkdir()
    monkeypatch.chdir(work)
    monkeypatch.setattr(tempfile, "tempdir", str(scratch))
    monkeypatch.setenv("TMPDIR", str(scratch))
    opened = []
    _opened_for_writing.append(opened)
    try:
        action()
    finally:
        _opened_for_writing.remove(opened)
    appeared = walk_files((str(work), str(scratch)))
    return {p for p in set(opened) | appeared if "__pycache__" not in p and not p.endswith(".pyc")}
