#!/bin/sh
# Read-only iOS submission checks. Repo mode reports pending operator evidence.
# Submit mode requires it before App Review, after TestFlight.

set -u
export LC_ALL=C

cd "$(dirname "$0")/.." || exit 1

LEDGER="docs/STORE_READINESS.md"
METADATA_DIR="store/metadata"
GUARD="${APP_STORE_GUARD:-$HOME/.claude/hooks/app-store-compliance-guard.sh}"
SKILL_DIR="${APP_STORE_SKILL_DIR:-$HOME/.claude/skills/app-store-compliance}"
LEGAL_URLS="https://dataaxis.org https://dataaxis.org/privacy https://dataaxis.org/terms https://dataaxis.org/guidelines https://dataaxis.org/support"

case "$#:${1:-}" in
  0:) SUBMIT=0 ;;
  1:--submit) SUBMIT=1 ;;
  *)
    echo "Usage: $0 [--submit]" >&2
    echo "STORE-READINESS: FAIL 1"
    exit 1
    ;;
esac

FAILS=0
TMP=$(mktemp -d) || exit 1
trap 'rm -rf "$TMP"' EXIT

pass() { echo "PASS: $1"; }
fail() { echo "FAIL: $1"; FAILS=$((FAILS + 1)); }
# Something only a person with store access can close: a failure once we are
# about to submit, a reminder before that.
needs_you() {
  if [ "$SUBMIT" -eq 1 ]; then fail "$1"; else echo "NEEDS YOU: $1"; fi
}

# Run a command quietly; on failure show the tail so the cause is in the log.
run_check() {
  label=$1
  shift
  if "$@" >"$TMP/out" 2>&1; then
    pass "$label"
  else
    fail "$label"
    tail -n 15 "$TMP/out" | sed 's/^/      /'
  fi
}

# Rows of the markdown table under a given "## Heading" in the ledger, without
# the header and separator rows.
ledger_rows() {
  awk -v h="## $1" '
    $0 == h { on = 1; next }
    /^## / { on = 0 }
    on && /^\|/ { n++; if (n > 2) print }
  ' "$LEDGER"
}

if [ "$SUBMIT" -eq 1 ]; then
  echo "==> Store readiness gate (iOS) — submit mode"
else
  echo "==> Store readiness gate (iOS) — repo mode"
fi

if [ ! -f "$LEDGER" ]; then
  echo "FATAL: $LEDGER not found. Every gate below reads it."
  echo "STORE-READINESS: FAIL 1"
  exit 1
fi

# ── G1 Code health ──────────────────────────────────────────────────────────
echo ""
echo "--- G1 Code health"
run_check "typecheck (tsc --noEmit)" npx --no-install tsc --noEmit
run_check "tests (jest)" npx --no-install jest --ci --silent --runInBand
run_check "architecture guard" sh scripts/check-architecture.sh

# ── G2 Compliance guard ─────────────────────────────────────────────────────
# A HIGH finding clears only by disappearing or by a waiver row that points at
# real evidence. The guard itself is pinned by checksum, so the cheap way out —
# editing the scanner — fails this gate instead of passing it.
echo ""
echo "--- G2 Compliance guard"
if [ ! -f "$GUARD" ]; then
  fail "compliance guard not found at $GUARD"
else
  WANT_SHA=$(sed -n 's/^Guard checksum: `\([0-9a-f]*\)`.*/\1/p' "$LEDGER" | head -n 1)
  HAVE_SHA=$(shasum -a 256 "$GUARD" | cut -d' ' -f1)
  if [ -n "$WANT_SHA" ] && [ "$WANT_SHA" = "$HAVE_SHA" ]; then
    pass "guard matches the checksum recorded in the ledger"
  else
    fail "guard checksum differs from the ledger (have $HAVE_SHA)"
  fi

  GUARD_STATUS=0
  bash "$GUARD" "$PWD" >"$TMP/guard" 2>&1 || GUARD_STATUS=$?
  SUMMARY=$(grep -E '^Summary\. critical=[0-9]+ high=[0-9]+([[:space:]]|$)' "$TMP/guard" | tail -n 1)
  if [ -z "$SUMMARY" ]; then
    fail "guard printed no valid summary line"
    tail -n 15 "$TMP/guard" | sed 's/^/      /'
  else
    echo "    $SUMMARY"
    CRIT=$(echo "$SUMMARY" | sed 's/.*critical=\([0-9]*\).*/\1/')
    HIGH=$(echo "$SUMMARY" | sed 's/.* high=\([0-9]*\).*/\1/')
    if [ "$GUARD_STATUS" -ne 0 ] && { [ "$GUARD_STATUS" -ne 1 ] || { [ "$CRIT" = "0" ] && [ "$HIGH" = "0" ]; }; }; then
      fail "guard exited unexpectedly (status $GUARD_STATUS)"
    fi
    if [ "$CRIT" = "0" ]; then
      pass "no critical findings"
    else
      fail "$CRIT critical finding(s) — release blocker"
      grep -E '^[[:space:]]*\[CRITICAL\][[:space:]]+[A-Z]+-' "$TMP/guard" | sed 's/^/      /'
    fi

    ledger_rows "Guard waivers" >"$TMP/waivers"
    grep -E '^[[:space:]]*\[HIGH\][[:space:]]+' "$TMP/guard" >"$TMP/high-lines"
    if [ "$HIGH" -ne "$(awk 'END {print NR}' "$TMP/high-lines")"; then
      fail "guard HIGH summary does not match its finding lines"
    fi
    awk '{print $2}' "$TMP/high-lines" | sort -u >"$TMP/highs"
    while read -r ID; do
      [ -n "$ID" ] || continue
      ROW=$(grep -F "| $ID |" "$TMP/waivers" | head -n 1)
      if [ -z "$ROW" ]; then
        fail "HIGH $ID is neither fixed nor waived"
        continue
      fi
      # Evidence is `path:line` plus text that must be on that line. A bare
      # line number goes stale the moment the file above it changes — a
      # lockfile shifts on every install — and a stale citation proves nothing.
      EV=$(echo "$ROW" | awk -F'|' '{print $3}' | tr -d ' `')
      WANT=$(echo "$ROW" | awk -F'|' '{print $4}' | sed 's/^ *`*//; s/`* *$//')
      EV_FILE=${EV%%:*}
      EV_LINE=${EV##*:}
      case "$EV_LINE" in ''|*[!0-9]*) EV_LINE=0 ;; esac
      if [ ! -f "$EV_FILE" ] || [ "$EV_LINE" -le 0 ] || [ -z "$WANT" ]; then
        fail "HIGH $ID waiver needs a real file:line and the text on it (have '$EV')"
      elif sed -n "${EV_LINE}p" "$EV_FILE" | grep -qF -- "$WANT"; then
        pass "HIGH $ID waived with evidence $EV"
      else
        fail "HIGH $ID waiver is stale: $EV no longer contains '$WANT'"
      fi
    done <"$TMP/highs"
  fi
fi

# ── G3 Build configuration ──────────────────────────────────────────────────
echo ""
echo "--- G3 Build configuration"
run_check "EAS uses store distribution and targets the existing iOS app" node -e '
  const { build, submit, cli } = require("./eas.json");
  const ios = submit?.production?.ios;
  const production = build?.production;
  if (cli?.appVersionSource !== "remote" || production?.environment !== "production" ||
      production.distribution !== "store" || production.ios?.simulator === true ||
      !production.autoIncrement || ios?.appleTeamId !== "2BTM73D29W" ||
      (ios.ascAppId != null && String(ios.ascAppId) !== "6814599468") ||
      JSON.stringify(ios).includes("REPLACE_WITH_")) {
    throw new Error("Verify the production iOS build and submit profiles against the release ledger.");
  }
'
run_check "expo config resolves" npx --no-install expo config --type public --json
run_check "expo-doctor" npx --yes expo-doctor
run_check "app.json carries the submission fields" node -e '
  const ios = require("./app.json").expo.ios || {};
  const plugins = require("./app.json").expo.plugins || [];
  const picker = (plugins.find((p) => Array.isArray(p) && p[0] === "expo-image-picker") || [])[1] || {};
  const missing = [];
  if (ios.bundleIdentifier !== "org.dataaxis.axis") missing.push("ios.bundleIdentifier");
  if (ios.supportsTablet !== true) missing.push("ios.supportsTablet");
  if (!plugins.some((p) => p === "expo-notifications" || p?.[0] === "expo-notifications"))
    missing.push("expo-notifications config plugin");
  if (!require("./app.json").expo.extra?.eas?.projectId) missing.push("extra.eas.projectId");
  if (!ios.buildNumber) missing.push("ios.buildNumber");
  if (typeof (ios.infoPlist || {}).ITSAppUsesNonExemptEncryption !== "boolean")
    missing.push("ios.infoPlist.ITSAppUsesNonExemptEncryption");
  const pm = ios.privacyManifests || {};
  if (!(pm.NSPrivacyAccessedAPITypes || []).length) missing.push("privacyManifests.NSPrivacyAccessedAPITypes");
  if (!(pm.NSPrivacyCollectedDataTypes || []).length) missing.push("privacyManifests.NSPrivacyCollectedDataTypes");
  for (const k of ["photosPermission", "cameraPermission"])
    if (typeof picker[k] !== "string" || picker[k].length < 20) missing.push("expo-image-picker." + k);
  if (missing.length) { console.error("missing: " + missing.join(", ")); process.exit(1); }
'

# ── G4 Privacy consistency ──────────────────────────────────────────────────
# The privacy manifest, the App Store labels and the published policy were all
# written against a known set of SDKs. A dependency nobody reviewed is how those
# three drift apart from what the binary really does.
echo ""
echo "--- G4 Privacy consistency"
ledger_rows "Reviewed dependencies" | awk -F'|' '{print $2}' | tr -d ' `' | sort -u >"$TMP/reviewed"
if node -e 'Object.keys(require("./package.json").dependencies).sort().forEach(d => console.log(d))' >"$TMP/deps" &&
    [ -s "$TMP/deps" ]; then
  UNREVIEWED=$(comm -23 "$TMP/deps" "$TMP/reviewed")
  if [ -z "$UNREVIEWED" ]; then
    pass "every runtime dependency has a privacy review row"
  else
    fail "dependencies with no privacy review row in the ledger:"
    echo "$UNREVIEWED" | sed 's/^/      /'
  fi
else
  fail "could not read runtime dependencies from package.json"
fi

# ── G5 Legal URLs ───────────────────────────────────────────────────────────
echo ""
echo "--- G5 Legal URLs"
for URL in $LEGAL_URLS; do
  CODE=$(curl -sS -L -o /dev/null --max-time 20 -w '%{http_code}' "$URL" 2>/dev/null) || CODE=000
  if [ "$CODE" = "200" ]; then
    pass "$URL"
  else
    fail "$URL returned $CODE"
  fi
done

# ── G6 Listing and review notes ─────────────────────────────────────────────
# metadata-audit.py exits 0 when it finds no metadata at all, and when it finds
# only HIGH findings, so its exit code is not used here. The summary line is.
echo ""
echo "--- G6 Listing and review notes"
run_check "tracked metadata, review notes and privacy worksheet" node store/check-submission.mjs
AUDIT="$SKILL_DIR/scripts/metadata-audit.py"
if [ ! -d "$METADATA_DIR" ]; then
  fail "$METADATA_DIR does not exist — the listing has not been drafted"
elif [ ! -f "$AUDIT" ]; then
  fail "metadata audit not found at $AUDIT"
else
  # python.org builds on this machine have no CA bundle; without this every
  # URL check reports unreachable.
  CERTS=$(python3 -c 'import certifi;print(certifi.where())' 2>/dev/null || true)
  [ -n "$CERTS" ] && export SSL_CERT_FILE="$CERTS"

  python3 "$AUDIT" "$METADATA_DIR" --check-urls >"$TMP/meta" 2>&1
  FIELDS=$(sed -n 's/^Fields audited\. //p' "$TMP/meta")
  for F in name subtitle keywords description privacy_url support_url; do
    case ", $FIELDS," in
      *", $F,"*) ;;
      *) fail "listing field '$F' is missing from $METADATA_DIR" ;;
    esac
  done
  MSUM=$(grep -E '^Summary\. critical=' "$TMP/meta" | tail -n 1)
  case "$MSUM" in
    "Summary. critical=0 high=0 "*) pass "metadata audit: $MSUM" ;;
    "") fail "metadata audit found nothing to audit" ;;
    *)
      fail "metadata audit: $MSUM"
      grep -A2 -E '^[[:space:]]*\[(CRITICAL|HIGH)\]' "$TMP/meta" | sed 's/^/      /'
      ;;
  esac
fi

# ── G7 Ledger ───────────────────────────────────────────────────────────────
echo ""
echo "--- G7 Ledger"
ledger_rows "Items" >"$TMP/items"
touch "$TMP/pending"
awk -F'|' -v pending="$TMP/pending" '
  function trim(value) {
    sub(/^[[:space:]]+/, "", value)
    sub(/[[:space:]]+$/, "", value)
    return value
  }
  FILENAME == ARGV[1] {
    if (/^## /) evidence = $0 == "## Evidence"
    if (evidence && /^- R[0-9][0-9] [0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9] — .+/)
      verified[substr($0, 3, 3)] = 1
    next
  }
  {
    id = trim($2); owner = trim($4); status = trim($5); detail = trim($6)
    if (NF != 7 || id !~ /^R[0-9][0-9]$/ || seen[id]++ || trim($3) == "" ||
        (owner != "agent" && owner != "you") || (status != "open" && status != "done") || detail == "") {
      print "invalid or duplicate release row: " $0
    } else if (status == "done" && !verified[id]) {
      print id " is marked done without dated verification evidence"
    }
    if (status == "open") print owner "|" id " — " detail > pending
    rows++
  }
  END { if (rows == 0) print "release verification table is missing or empty" }
' "$LEDGER" "$TMP/items" >"$TMP/ledger-errors" || fail "could not validate the release ledger"
if [ -s "$TMP/ledger-errors" ]; then
  fail "invalid release ledger entries"
  sed 's/^/      /' "$TMP/ledger-errors"
fi

OPEN_AGENT=0
NEEDS=0
while IFS='|' read -r owner description; do
  case "$owner" in
    agent)
      fail "$description"
      OPEN_AGENT=$((OPEN_AGENT + 1))
      ;;
    you)
      needs_you "$description"
      NEEDS=$((NEEDS + 1))
      ;;
  esac
done <"$TMP/pending"
[ "$OPEN_AGENT" -ne 0 ] || pass "no open candidate code items"
[ "$NEEDS" -ne 0 ] || pass "no open operator verification items"

echo ""
if [ "$FAILS" -eq 0 ]; then
  if [ "$SUBMIT" -eq 1 ]; then
    echo "Repository checks passed and the release ledger has dated operator evidence."
  else
    echo "Repository checks passed. Operator verification pending: $NEEDS."
    echo "Run check:store:submit before App Review."
  fi
  echo "STORE-READINESS: PASS"
  exit 0
else
  echo "STORE-READINESS: FAIL $FAILS"
  exit 1
fi
