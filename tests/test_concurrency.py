"""Concurrent reads, idempotent writes and restore against an isolated server."""
from concurrent.futures import ThreadPoolExecutor
from http.client import HTTPConnection
import json
import os
import sqlite3
import sys
import time
from threading import Barrier

from test_security import B, Server


def main():
    password = "local-test-only-456"
    server = Server(ADMIN_PASSWORD=password)
    try:
        if server.req("POST", "/api/login", {"password": password})[0] != 200 or not server.cookie:
            raise RuntimeError("test session missing")
        cases = [("/api/health", 200), ("/api/settings", 401),
                 ("/api/settings", 200), ("/api/qso?limit=1", 200)]

        def read(i):
            path, expected = cases[i % len(cases)]
            headers = {"Cookie": server.cookie} if i % len(cases) >= 2 else {}
            client = HTTPConnection(B, server.port, timeout=15)
            try:
                client.request("GET", path, headers=headers)
                response = client.getresponse()
                data = json.loads(response.read())
                if response.status != expected or not isinstance(data, dict):
                    raise RuntimeError((path, response.status, expected))
            finally:
                client.close()

        rounds = int(os.environ.get("QSO_STRESS_ROUNDS", "16"))
        if rounds < 1:
            raise ValueError("expected positive round count")
        start = time.monotonic()
        with ThreadPoolExecutor(max_workers=8) as pool:
            for _ in range(rounds):
                list(pool.map(read, range(16)))
            barrier = Barrier(8, timeout=15)

            def submit(key):
                barrier.wait()
                status, body = server.req("POST", "/api/qso", {
                    "call": "JA1OFF", "ts": "2026-12-02 03:04", "band": "20m",
                    "mode": "CW", "client_id": "retry-test-%03d" % key})
                if status not in (200, 201):
                    raise RuntimeError((status, body[:160]))
                return status, json.loads(body)["id"]

            ids = set()
            retry_ids = {}
            for key in range(4):
                results = list(pool.map(submit, [key] * 8))
                if len(set(i for _, i in results)) != 1 or sum(s == 201 for s, _ in results) != 1:
                    raise RuntimeError(("concurrent retry", results))
                ids.add(results[0][1])
                retry_ids[key] = results[0][1]
            others = list(pool.map(submit, range(4, 12)))
            ids.update(i for _, i in others)
            if len(ids) != 12:
                raise RuntimeError("distinct submissions lost")

        def verify():
            status, body = server.req("GET", "/api/qso?limit=50")
            if status != 200 or {r["id"] for r in json.loads(body)["items"]} != ids:
                raise RuntimeError("unexpected set of records")

        verify()
        status, archive = server.req("GET", "/api/backup?full=1")
        if status != 200 or not archive.startswith(b"PK"):
            raise RuntimeError("backup failed")
        if server.req("POST", "/api/qso", {"call": "JA1ABC", "ts": "2026-12-02 04:05"})[0] != 201:
            raise RuntimeError("post-backup insert failed")
        status, body = server.req("POST", "/api/restore", archive, {"Content-Type": "application/octet-stream"})
        if status != 200 or not json.loads(body)["ok"]:
            raise RuntimeError(("restore failed", status, body[:160]))
        if server.req("GET", "/api/settings")[0] != 401:
            raise RuntimeError("session remained valid after restore")
        server.cookie = ""
        if server.req("POST", "/api/login", {"password": password})[0] != 200:
            raise RuntimeError("login after restore failed")
        verify()
        # Replay a queued operation after a lost acknowledgement. A stale
        # payload must not replace the record that was already committed.
        for key, original in retry_ids.items():
            status, body = server.req("POST", "/api/qso", {
                "call": "JA1ABC", "ts": "2026-12-02 03:04", "band": "20m",
                "mode": "CW", "client_id": "retry-test-%03d" % key})
            record = json.loads(body)
            if (status != 200 or record.get("duplicate_submit") is not True
                    or record.get("id") != original or record.get("call") != "JA1OFF"):
                raise RuntimeError(("unexpected replay response", key, status, record.get("id")))
        verify()
        print("PASS old session invalidated and four retries preserved original IDs and calls")
        print("PASS 40 concurrent writes, 12 unique records, backup and restore")
        db = sqlite3.connect(os.path.join(server.data, "qsolog.db"))
        try:
            if db.execute("PRAGMA quick_check").fetchall() != [("ok",)]:
                raise RuntimeError("SQLite quick_check failed")
        finally:
            db.close()
        print("PASS %d concurrent requests, SQLite quick_check (%.2fs)" %
              (16 * rounds, time.monotonic() - start))
    finally:
        server.stop()


if __name__ == "__main__":
    sys.exit(main())
