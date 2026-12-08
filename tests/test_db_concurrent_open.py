"""Several threads opening a connection on a fresh database at once all succeed.

Each thread has its own connection (hub/db.py), and a request thread's first query opens it. On a database that is not yet in
WAL, `PRAGMA journal_mode=WAL` in that open can refuse at once with "database is locked" while another thread's open is
changing the mode: the busy timeout is not waited out. The claims test's six concurrent claimants hit it now and then under
load, and the route answered 503 "can't be written" for a claim that was fine.
"""
import threading

from hub import db

THREADS = 6
ROUNDS = 200  # the unpatched open fails in several rounds of every 200 run, so a pass is not luck


def test_first_connections_opened_together_on_a_fresh_database_all_succeed(tmp_path, monkeypatch):
    failures = []
    for n in range(ROUNDS):
        monkeypatch.setenv("HUB_DB", str(tmp_path / f"fresh-{n}.db"))
        barrier = threading.Barrier(THREADS)

        def open_together():
            barrier.wait()
            try:
                assert db.conn().execute("PRAGMA journal_mode").fetchone()[0] == "wal"
            except Exception as e:  # noqa: BLE001 - every failure is the finding
                failures.append(f"round {n}: {type(e).__name__}: {e}")

        threads = [threading.Thread(target=open_together) for _ in range(THREADS)]
        [t.start() for t in threads]
        [t.join() for t in threads]
    assert not failures, f"{len(failures)} first connections failed, e.g. {failures[0]}"
