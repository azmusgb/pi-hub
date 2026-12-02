"""The disk-write watch the room camera's never-stored test relies on (tests/helpers_disk.py): it sees this process
write anywhere and a child write where a capture would, and never counts another process's files."""
import os
import subprocess
import sys

from helpers_disk import REPO, disk_writes, gate_output_folders


def test_disk_writes_ignores_files_another_process_writes_into_the_repo(monkeypatch, tmp_path):
    repo_tmp = os.path.join(os.path.dirname(os.path.abspath(__file__)), "browser", "out")
    os.makedirs(repo_tmp, exist_ok=True)
    shot = os.path.join(repo_tmp, f"disk-writes-{os.getpid()}.png")
    try:
        assert disk_writes(monkeypatch, tmp_path, lambda: subprocess.run(
            [sys.executable, "-c", f"open({shot!r}, 'wb').write(b'png')"], check=True)) == set()
    finally:
        if os.path.exists(shot):
            os.remove(shot)


def test_disk_writes_sees_this_process_write_anywhere(monkeypatch, tmp_path):
    elsewhere = tmp_path / "elsewhere.jpg"
    assert disk_writes(monkeypatch, tmp_path, lambda: elsewhere.write_bytes(b"jpg")) == {str(elsewhere)}


def test_disk_writes_sees_a_child_write_in_the_working_or_temporary_directory(monkeypatch, tmp_path):
    code = "import os, tempfile; open('here.jpg', 'wb'); open(os.path.join(tempfile.gettempdir(), 'there.jpg'), 'wb')"
    got = disk_writes(monkeypatch, tmp_path, lambda: subprocess.run([sys.executable, "-c", code], check=True))
    assert {os.path.basename(p) for p in got} == {"here.jpg", "there.jpg"}


def test_disk_writes_sees_a_child_write_into_the_repo(monkeypatch, tmp_path):
    leak = os.path.join(REPO, "hub", f"disk-writes-{os.getpid()}.jpg")
    try:
        assert disk_writes(monkeypatch, tmp_path, lambda: subprocess.run(
            [sys.executable, "-c", f"open({leak!r}, 'wb').write(b'jpg')"], check=True)) == {leak}
    finally:
        if os.path.exists(leak):
            os.remove(leak)


def test_only_the_gates_output_folders_are_left_out_of_the_repo_walk():
    assert gate_output_folders() == {os.path.join(REPO, "out"), os.path.join(REPO, "tests", "browser", "out")}
