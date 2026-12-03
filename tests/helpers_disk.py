"""Shared helper for the never-stored tests (the Room view's camera, A17): which files a piece of code wrote, counting
only what it could have written, so files other processes write meanwhile (tests/gates.sh runs the browser gates beside
pytest) never count."""
import glob
import os
import re
import sys
import tempfile

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def gate_output_folders(root=REPO):
    """The repo folders tests/gates.sh and its browser gates write into while pytest runs beside them, under root (the
    repo, or a stand-in for it), read from this repo's scripts: the top folder of gates.sh's GATES_OUT default (out/,
    which also holds its sprawl report and release evidence), and each folder a tests/browser script sends its
    screenshots and reports to (tests/browser/out/)."""
    with open(os.path.join(REPO, "tests", "gates.sh")) as f:
        gates_out = re.search(r"^GATES_OUT=\$\{GATES_OUT:-([^}]+)\}", f.read(), re.M).group(1)
    folders = {gates_out.split("/")[0]}
    for script in glob.glob(os.path.join(REPO, "tests", "browser", "*.mjs")):
        with open(script) as f:
            for line in f:
                if "OUT" in line or "screenshot" in line:
                    folders.update(os.path.join("tests", "browser", m)
                                   for m in re.findall(r"new URL\(['`]\./([^/'`]+)/", line))
    return {os.path.join(root, d) for d in folders}


def walk_files(roots, skip=()):
    """Every file under the roots, except dependencies, git, and the folders in skip."""
    out = set()
    for root in roots:
        for d, dirs, names in os.walk(root):
            dirs[:] = [n for n in dirs if n not in ("node_modules", ".git") and os.path.join(d, n) not in skip]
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


def disk_writes(monkeypatch, tmp_path, action, repo=REPO):
    """The files written while action() runs, by what it can reach: every file this process opens for writing,
    wherever it is; every file that appears in a fresh working directory and temporary directory, which is where a
    capture started from here would put one; and every file that appears in the repo, outside the folders the gates
    write into beside pytest (gate_output_folders). repo is the real one unless a test of this helper passes a
    stand-in, so those tests never write into the real tree while another worker's watch is walking it.
    Only bytecode is left out (another worker importing a module writes it into the repo); a .db or -journal file
    counts like any other, since the hub's database is never in the repo (HUB_DB, /var/lib/pi-hub by default)."""
    work, scratch = tmp_path / "cwd", tmp_path / "tmp"
    work.mkdir()
    scratch.mkdir()
    monkeypatch.chdir(work)
    monkeypatch.setattr(tempfile, "tempdir", str(scratch))
    monkeypatch.setenv("TMPDIR", str(scratch))
    skip = gate_output_folders(repo)
    repo_before = walk_files((repo,), skip)
    opened = []
    _opened_for_writing.append(opened)
    try:
        action()
    finally:
        _opened_for_writing.remove(opened)
    appeared = walk_files((str(work), str(scratch))) | (walk_files((repo,), skip) - repo_before)
    return {p for p in set(opened) | appeared if "__pycache__" not in p and not p.endswith(".pyc")}


def repo_touches(events, repo=REPO, interpreter=None):
    """What the recorded audit events show touching `repo`: (paths opened for writing inside it, commands that name it).
    The interpreter that starts a child (argv[0] equal to `interpreter`, default sys.executable) is where Python is
    installed, not something the child touches: a virtual environment inside the repo must not count as a violation, but
    any other argument that names the repo, and any write inside it, does. events are (event, args) from sys.addaudithook:
    ("open", (path, mode, flags)) and ("subprocess.Popen", (executable, args, cwd, env))."""
    interpreter = os.path.abspath(interpreter or sys.executable)
    real = os.path.abspath(repo) + os.sep
    write_flags = os.O_WRONLY | os.O_RDWR | os.O_CREAT | os.O_APPEND | os.O_TRUNC
    writes, commands = [], []
    for event, args in events:
        if event == "open" and isinstance(args[0], (str, bytes)):
            path = os.path.abspath(os.fsdecode(args[0]))
            if ((args[2] or 0) & write_flags or any(c in (args[1] or "") for c in "wax+")) and path.startswith(real) \
                    and "__pycache__" not in path:
                writes.append(path)
        elif event == "subprocess.Popen":
            argv = [os.fsdecode(a) for a in args[1]]
            if argv and os.path.abspath(argv[0]) == interpreter:
                argv = argv[1:]
            line = " ".join(argv)
            if real in line:
                commands.append(line)
    return writes, commands
