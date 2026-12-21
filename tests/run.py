"""Run the existing standalone suites from the repository root."""
import argparse
import importlib.util
import os
from pathlib import Path
import shutil
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
GROUPS = {
    "backend": "refdata.py api.py concurrency.py streaming.py",
    "security": "security.py mcp.py https.py",
    "radio": "repeaters.py aprs.js calc.js famous.js",
    "dsp": "dsp.js sstv_interop.py",
    "cw": "cwfix.js cwview.js cwlang.js cwkey.js cwreview.js cwhsmm.js cw_ramp.js cw_normal.js",
    "browser": "ui.js xss.js passkey.js",
}


def missing(test, group):
    if test.endswith(".js") or test == "sstv_interop.py":
        if not shutil.which("node"):
            return "Node.js"
    if test == "sstv_interop.py":
        for package in ("numpy", "PIL", "sstv"):
            if importlib.util.find_spec(package) is None:
                return package
    if group == "browser":
        if subprocess.call(["node", "-e", "require('playwright')"], cwd=ROOT,
                           stderr=subprocess.DEVNULL):
            return "Playwright"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("groups", nargs="*", help="quick or " + ", ".join(GROUPS))
    parser.add_argument("--strict", action="store_true", help="fail on missing dependencies")
    args = parser.parse_args()
    quick = args.groups == ["quick"]
    selected = args.groups or list(GROUPS)
    if quick:
        selected = [g for g in GROUPS if g != "browser"]
    if set(selected) - GROUPS.keys():
        parser.error("unknown group or quick combined with other groups")
    registered = ["test_" + t for names in GROUPS.values() for t in names.split()]
    found = [p.name for p in (ROOT / "tests").glob("test_*") if p.suffix in (".py", ".js")]
    if sorted(registered) != sorted(found):
        parser.error("check duplicate or missing test entries in GROUPS: " +
                     str(set(registered) ^ set(found)))
    failed, skipped, passed = [], [], []
    for group in dict.fromkeys(selected):
        for test in GROUPS[group].split():
            script = "tests/test_" + test
            print("\n====", script, flush=True)
            reason = missing(test, group)
            if reason:
                print("SKIP (missing %s)" % reason, flush=True)
                skipped.append(test)
                continue
            env = dict(os.environ, QSO_TEST_PYTHON=sys.executable)
            if quick and test == "dsp.js":
                env["QUICK"] = "1"
            cmd = sys.executable if test.endswith(".py") else "node"
            status = subprocess.call([cmd, script], cwd=ROOT, env=env)
            (failed if status else passed).append(test)
    print("\nPassed:", len(passed), "Failed:", failed, "Skipped:", skipped)
    return int(bool(failed or (args.strict and skipped)))


if __name__ == "__main__":
    sys.exit(main())
