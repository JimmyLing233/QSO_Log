"""Check the real backup sender without allocating a database-size buffer."""
from pathlib import Path
import sqlite3
import struct
import sys
import tempfile
import time
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "app"))
from api.transfer import TransferAPI


class Download(TransferAPI):
    def __init__(self, method):
        self.command = method
        self.wfile = self
        self.total = self.largest = 0

    def send_headers(self, status, size, ctype, headers):
        self.size = size
        self.status = status

    def write(self, data):
        self.total += len(data)
        self.largest = max(self.largest, len(data))
        return len(data)


class StreamingTests(unittest.TestCase):
    def test_body_and_head(self):
        with tempfile.TemporaryDirectory() as root:
            path = Path(root, "snapshot.db")
            size = 8 * 1024 * 1024 + 73
            with path.open("wb") as f:
                f.truncate(size)
            for method in ("GET", "HEAD"):
                sink = Download(method)
                sink.send_file(path, "application/vnd.sqlite3", {})
                self.assertEqual(sink.status, 200)
                self.assertEqual(sink.size, size)
                self.assertEqual(sink.total, size if method == "GET" else 0)
                self.assertLessEqual(sink.largest, 256 * 1024)

    def test_large_offsets(self):
        with tempfile.TemporaryFile() as file:
            # Seek without writing: no multi-gigabyte file on small media.
            file.seek(2**31 + 17)
            self.assertEqual(file.tell(), 2**31 + 17)

    def test_wide_values(self):
        self.assertEqual(time.gmtime(2208988800).tm_year, 2040)
        db = sqlite3.connect(":memory:")
        try:
            self.assertEqual(db.execute("SELECT ?", (2**40,)).fetchone()[0], 2**40)
        finally:
            db.close()


if __name__ == "__main__":
    print("Pointer width", struct.calcsize("P") * 8)
    unittest.main(verbosity=2)
