#!/bin/sh
# Bump the version, run every test, and only then commit and push (GitHub Pages serves main,
# so a push is the deploy).
# Usage: tools/deploy.sh "commit message"
set -e
[ -n "$1" ] || { echo 'usage: tools/deploy.sh "commit message"'; exit 1; }
cd "$(dirname "$0")/.."
tools/bump-version.sh
[ -d tests/node_modules ] || (cd tests && npm install --no-audit --no-fund)
(cd tests && CI=1 npm test) || { echo 'Tests failed: nothing was pushed.'; exit 1; }
git add -A
git commit -qm "$1"
git push -q
echo "pushed $(git log -1 --format=%h)"
