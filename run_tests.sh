#!/bin/sh
# Runs every test: backend (Python), frontend units (Node) and the browser smoke test (headless Chrome).
# None of them touch your real data or call the real model.  Usage:  ./run_tests.sh   (or ./run_tests.sh fast  to skip the browser)
cd "$(dirname "$0")" || exit 1
status=0
echo "== backend";  .venv/bin/python -m unittest discover -s tests/backend -t . 2>&1 | grep -E "^(Ran|OK|FAIL|ERROR|Traceback|AssertionError)" || status=1
.venv/bin/python -m unittest discover -s tests/backend -t . > /dev/null 2>&1 || status=1
echo "== frontend"; node --test tests/frontend/ 2>&1 | grep -E "^ℹ (pass|fail)" ; node --test tests/frontend/ > /dev/null 2>&1 || status=1
if [ "$1" != "fast" ]; then
  echo "== browser";  node tests/browser/smoke.mjs 2>&1 | grep -E "✗|checks passed"; node tests/browser/smoke.mjs > /dev/null 2>&1 || status=1
fi
[ $status -eq 0 ] && echo "ALL PASSED" || echo "SOMETHING FAILED (run the failing part on its own for details)"
exit $status
