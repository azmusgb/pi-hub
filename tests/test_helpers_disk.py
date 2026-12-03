"""The disk-write watch the room camera's never-stored test relies on (tests/helpers_disk.py): it sees this process
write anywhere and a child write where a capture would or into the repo, and never counts the gates' output folders.
These tests point the watch at a stand-in repo under tmp_path: under pytest-xdist another worker may be walking the
real one for the room camera's test, and a file written there would fail it."""
import os
import subprocess
import sys

import pytest

from helpers_disk import REPO, disk_writes, gate_output_folders, repo_touches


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
    writes, commands = repo_touches(seen)  # a child's interpreter path is not a touch; every other mention of the repo is
    assert sum(e == "subprocess.Popen" for e, _ in seen) == 3  # the three children were seen, so their command lines were checked
    assert writes == []
    assert commands == []


# repo_touches on recorded events: the real repo may hold the interpreter (a venv inside it) and still be judged by what is done to it.
def _popen(*argv):
    return ("subprocess.Popen", (argv[0], list(argv), None, None))


def _open(path, mode="w"):
    return ("open", (path, mode, 0))


@pytest.mark.parametrize("repo,interpreter", [
    ("/work/primary", "/work/primary/.venv/bin/python"),      # the primary checkout with its venv inside
    ("/work/.worktrees/pi-hub/wt", "/work/primary/.venv/bin/python"),  # an isolated worktree, venv in the primary checkout
    ("/work/primary", "/opt/venv/bin/python"),                # a venv outside the repo
    ("/work/.worktrees/pi-hub/wt", "/work/.worktrees/pi-hub/wt/.venv/bin/python"),  # a worktree with its own venv
])
def test_the_interpreters_install_path_is_not_a_touch_of_the_repo(repo, interpreter):
    child = _popen(interpreter, "-c", "open('/tmp/x/shot.png', 'wb').write(b'x')")
    assert repo_touches([child], repo=repo, interpreter=interpreter) == ([], [])


@pytest.mark.parametrize("repo,interpreter", [
    ("/work/primary", "/work/primary/.venv/bin/python"),
    ("/work/.worktrees/pi-hub/wt", "/work/primary/.venv/bin/python"),
    ("/work/primary", "/opt/venv/bin/python"),
])
def test_a_child_that_names_the_repo_is_still_a_touch(repo, interpreter):
    child = _popen(interpreter, "-c", f"open({repo + '/hub/h.jpg'!r}, 'wb').write(b'x')")
    assert repo_touches([child], repo=repo, interpreter=interpreter) == ([], [child[1][1][1] + " " + child[1][1][2]])


def test_a_different_program_inside_the_repo_is_still_a_touch():
    script = _popen("/work/primary/deploy/pi-hub-release", "--run")
    assert repo_touches([script], repo="/work/primary", interpreter="/opt/venv/bin/python")[1] == [
        "/work/primary/deploy/pi-hub-release --run"]


def test_a_write_inside_the_repo_is_a_touch_and_a_read_or_another_folder_is_not():
    events = [_open("/work/primary/hub/h.jpg"), _open("/work/primary/hub/h.py", "r"), _open("/tmp/elsewhere.jpg"),
              _open("/work/primary/hub/__pycache__/x.pyc"), _open("/work/primary-copy/h.jpg")]
    assert repo_touches(events, repo="/work/primary") == (["/work/primary/hub/h.jpg"], [])


def test_the_real_checkouts_interpreter_is_exempt_whether_the_venv_is_inside_or_not():
    child = _popen(sys.executable, "-c", "pass")
    assert repo_touches([child], repo=REPO) == ([], [])
