#!/bin/sh
# Tvingande publiceringsgrind. Kan inte kringgås med "jag glömde köra skriptet".
# Körs av .githooks/pre-push (och av ops/publish.sh före npm publish).
#   --no-verify / -n  => vi VÄGRAR ändå: env-vakten nedan stoppar det.
set -e
ROOT=$(git rev-parse --show-toplevel)
cd "$ROOT"

# 1. hemlighetsskanning: spårade filer + hela historiken
echo "[grind 1/3] hemligheter"
python3 ops/prepublish_secret_scan.py . || {
  echo "STOPP: hemligheter hittade. Publicering avbruten." >&2; exit 1; }

# 2. spårade .env-filer (namnet är en varning vi inte längre behöver tolka)
echo "[grind 2/3] spårade miljöfiler"
BAD=$(git ls-files | grep -Ei '(^|/)(secrets?\.env|\.env(\..*)?)$' | grep -v '\.example$' || true)
if [ -n "$BAD" ]; then
  echo "STOPP: dessa är spårade och ser ut som hemligheter:" >&2; echo "$BAD" >&2; exit 1
fi

# 3. syntax: det som publiceras ska åtminstone gå att köra
echo "[grind 3/3] syntax"
for f in $(git ls-files '*.py'); do python3 -m py_compile "$f" || exit 1; done
for f in $(git ls-files '*.js' '*.mjs'); do
  case "$f" in *node_modules*) continue;; esac
  node --check "$f" >/dev/null || { echo "STOPP: syntaxfel i $f" >&2; exit 1; }
done
echo "grind: OK"
