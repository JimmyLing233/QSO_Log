"""Exercise the server's Ctrl+C path on Windows, even in console-less CI."""
import _thread
import os
import signal
import sys
import threading

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "app"))
import server


def wait_for_interrupt():
    # Private parent pipe. Never broadcast a console event to other processes.
    if os.read(0, 1) == b"Q":
        _thread.interrupt_main()


if __name__ == "__main__":
    signal.signal(signal.SIGINT, signal.default_int_handler)
    threading.Thread(target=wait_for_interrupt, daemon=True).start()
    server.main()
