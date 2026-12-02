"""The disk-write watch the room camera's never-stored test relies on (tests/helpers_disk.py): it sees this process
write anywhere and a child write where a capture would or into the repo, and never counts the gates' output folders.
These tests point the watch at a stand-in repo under tmp_path: under pytest-xdist another worker may be walking the
real one for the room camera's test, and a file written there would fail it."""
import os
import subprocess
import sys

import pytest

from helpers_disk import REPO, disk_writes, gate_output_folders


@pytest.fixture
def repo(tmp_path):
    """A stand-in repo with the folders these tests write into."""
    root = tmp_path / "repo"
    (root / "hub").mkdir(parents=True)
    (root / "tests" / "browser" / "out").mkdir(parents=True)
    return root


def child_writes(path):
    return lambda: subprocess.run([sys.executable, "-c", f"open({str(path)!r}, 'wb').write(b'x')"], check=True)


def test_disk_writes_ignores_files_another_process_writes_into_the_gates_output(monkeypatch, tmp_path, repo):
    shot = repo / "tests" / "browser" / "out" / "shot.png"
    assert disk_writes(monkeypatch, tmp_path, child_writes(shot), repo=str(repo)) == set()
    assert shot.exists()


def test_disk_writes_sees_this_process_write_anywhere(monkeypatch, tmp_path, repo):
    elsewhere = tmp_path / "elsewhere.jpg"
    assert disk_writes(monkeypatch, tmp_path, lambda: elsewhere.write_bytes(b"jpg"), repo=str(repo)) == {str(elsewhere)}


def test_disk_writes_sees_this_process_write_a_database_file(monkeypatch, tmp_path, repo):
    frame = tmp_path / "frame.db"
    assert disk_writes(monkeypatch, tmp_path, lambda: frame.write_bytes(b"jpg"), repo=str(repo)) == {str(frame)}


def test_disk_writes_sees_a_child_write_in_the_working_or_temporary_directory(monkeypatch, tmp_path, repo):
    code = "import os, tempfile; open('here.jpg', 'wb'); open(os.path.join(tempfile.gettempdir(), 'there.jpg'), 'wb')"
    got = disk_writes(monkeypatch, tmp_path, lambda: subprocess.run([sys.executable, "-c", code], check=True),
                      repo=str(repo))
    assert {os.path.basename(p) for p in got} == {"here.jpg", "there.jpg"}


def test_disk_writes_sees_a_child_write_into_the_repo(monkeypatch, tmp_path, repo):
    leak = repo / "hub" / "h.jpg"
    assert disk_writes(monkeypatch, tmp_path, child_writes(leak), repo=str(repo)) == {str(leak)}


def test_only_the_gates_output_folders_are_left_out_of_the_repo_walk():
    assert gate_output_folders() == {os.path.join(REPO, "out"), os.path.join(REPO, "tests", "browser", "out")}


_seen = []  # the list the test below is filling, or none: the hook is for the whole process and stays


def _note(event, args):
    if _seen and event in ("open", "subprocess.Popen"):
        _seen[-1].append((event, args))


sys.addaudithook(_note)


def test_the_tests_of_the_watch_leave_the_real_repo_untouched(tmp_path_factory):
    """Runs each test_disk_writes_ test above, noting every file this process opens for writing and every command it
    starts: none may name a path in the real repo (a child's write is in its command line)."""
    tests = [f for name, f in sorted(globals().items()) if name.startswith("test_disk_writes_")]
    assert len(tests) == 5
    seen = []
    _seen.append(seen)
    try:
        for test in tests:
            tmp = tmp_path_factory.mktemp("watch")
            (tmp / "repo" / "hub").mkdir(parents=True)
            (tmp / "repo" / "tests" / "browser" / "out").mkdir(parents=True)
            with pytest.MonkeyPatch.context() as mp:
                test(mp, tmp, tmp / "repo")
    finally:
        _seen.remove(seen)
    write_flags = os.O_WRONLY | os.O_RDWR | os.O_CREAT | os.O_APPEND | os.O_TRUNC
    writes = [os.path.abspath(os.fsdecode(a[0])) for e, a in seen if e == "open" and isinstance(a[0], (str, bytes))
              and ((a[2] or 0) & write_flags or any(c in (a[1] or "") for c in "wax+"))]
    commands = [" ".join(map(os.fsdecode, a[1])) for e, a in seen if e == "subprocess.Popen"]
    assert len(commands) == 3  # the three children were seen, so their command lines were checked
    real = REPO + os.sep
    assert [p for p in writes if p.startswith(real) and "__pycache__" not in p] == []
    assert [c for c in commands if real in c] == []
