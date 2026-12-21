"""Concurrent public and private reads against an isolated server."""
from concurrent.futures import ThreadPoolExecutor
from http.client import HTTPConnection
import json
import os
import sqlite3
import sys
import time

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
