#!/bin/sh
cd "$(dirname "$0")/.." || exit 1
exec "${QSO_TEST_PYTHON:-python3}" tests/run.py "$@"
