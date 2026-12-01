#!/usr/bin/env bash
# Smoke test: hit every GET endpoint as a lead+clearance user, once per
# practice and once firm-wide, then exercise each write endpoint once.
# Prints status + row count per call and exits non-zero on any failure.
#
#   scripts/smoke-test.sh                 # API on localhost:8080
#   API=http://localhost:8090 scripts/smoke-test.sh
#
# Writes create real rows; re-run db/seed/seed.sh afterwards for a clean demo.
set -uo pipefail
API="${API:-http://localhost:8080}"
FAIL=0
H=(-H 'X-Dev-User: smoke@footbridge.example' -H 'X-Dev-Roles: lead,clearance')

count() { python3 -c 'import sys,json
try:
  d=json.load(sys.stdin)
  print(len(d) if isinstance(d,list) else ("obj" if "error" not in d else "ERR: "+d["error"]))
except Exception as e: print("non-json")'; }

check() {  # check <label> <expected-status> <curl args...>
  local label=$1 want=$2; shift 2
  local out code body
  out=$(curl -s -w '\n%{http_code}' "$@")
  code=${out##*$'\n'}; body=${out%$'\n'*}
  local n; n=$(printf '%s' "$body" | count)
  if [[ "$code" == "$want" ]]; then printf '  ok   %3s  %-48s %s\n' "$code" "$label" "$n"
  else printf '  FAIL %3s  %-48s %s\n' "$code" "$label" "$body"; FAIL=1; fi
}

GETS=(
  /api/health/ready /api/dashboard /api/people /api/practices /api/practices/members
  /api/capacity/utilization /api/capacity/pto /api/capacity/gaps /api/capacity/demand
  /api/capacity/matches /api/capacity/slots
  /api/creds/catalog /api/creds/certs /api/creds/clearances
  /api/recognition/ledger /api/recognition/scores /api/recognition/absent /api/recognition/flags
  /api/growth/skills /api/growth/matrix /api/growth/spof /api/growth/suggestions /api/growth/check-ins
  /api/challenge /api/challenge/teams /api/challenge/accelerators
  /api/voice/ideas /api/voice/gigs
  /api/capture/opportunities /api/capture/clawouts /api/capture/reports
  /api/knowledge/entries /api/knowledge/documents
)

PRACTICES=$(curl -s "${H[@]}" "$API/api/practices" | python3 -c 'import sys,json; [print(p["id"]+"|"+p["name"]) for p in json.load(sys.stdin)]')

echo "== firm-wide (no X-Practice)"
# These handlers require a practice and answer 422 without one (by design).
PRACTICE_ONLY=" /api/practices/members /api/knowledge/entries /api/knowledge/documents "
for p in "${GETS[@]}"; do
  if [[ "$PRACTICE_ONLY" == *" $p "* ]]; then check "$p (needs practice)" 422 "${H[@]}" "$API$p"
  else check "$p" 200 "${H[@]}" "$API$p"; fi
done
while IFS='|' read -r id name; do
  [[ -z "$id" ]] && continue
  echo "== practice: $name"
  for p in "${GETS[@]}"; do check "$p" 200 "${H[@]}" -H "X-Practice: $id" "$API$p"; done
done <<< "$PRACTICES"

echo "== authorization"
check "clearances without clearance role -> 401" 401 -H 'X-Dev-User: x@y' -H 'X-Dev-Roles: lead' "$API/api/creds/clearances"
check "people as plain member -> 200"            200 -H 'X-Dev-User: x@y' "$API/api/people"
check "create person as member -> 401"           401 -H 'X-Dev-User: x@y' -H 'Content-Type: application/json' -d '{"full_name":"A","email":"a@b.c"}' "$API/api/people"
check "ledger write without practice -> 422"     422 "${H[@]}" -H 'Content-Type: application/json' -d '{"person_id":"00000000-0000-0000-0000-000000000000","category":"peer_kudos"}' "$API/api/recognition/ledger"

echo "== writes"
PID=$(echo "$PRACTICES" | head -1 | cut -d'|' -f1)
J=(-H 'Content-Type: application/json')
PERSON=$(curl -s "${H[@]}" "$API/api/people" | python3 -c 'import sys,json; print(json.load(sys.stdin)[0]["id"])')
SKILL=$(curl -s "${H[@]}" "$API/api/growth/skills" | python3 -c 'import sys,json; print(json.load(sys.stdin)[0]["id"])')
CERT=$(curl -s "${H[@]}" "$API/api/creds/catalog" | python3 -c 'import sys,json; print(json.load(sys.stdin)[0]["id"])')
IDEA=$(curl -s "${H[@]}" -H "X-Practice: $PID" "$API/api/voice/ideas" | python3 -c 'import sys,json; print([i for i in json.load(sys.stdin) if i["status"]=="open"][0]["id"])')
STAMP=$(date +%s)
check "POST people"            200 "${H[@]}" "${J[@]}" -d "{\"full_name\":\"Smoke Test\",\"email\":\"smoke$STAMP@footbridge.example\"}" "$API/api/people"
check "POST capacity/pto"      200 "${H[@]}" "${J[@]}" -d "{\"person_id\":\"$PERSON\",\"starts_on\":\"2027-03-01\",\"ends_on\":\"2027-03-03\"}" "$API/api/capacity/pto"
check "POST creds/certs"       200 "${H[@]}" "${J[@]}" -d "{\"person_id\":\"$PERSON\",\"cert_id\":\"$CERT\",\"status\":\"current\",\"earned_on\":\"2026-11-01\"}" "$API/api/creds/certs"
check "POST creds/clearances"  200 "${H[@]}" "${J[@]}" -d "{\"person_id\":\"$PERSON\",\"level\":\"secret\",\"facility_access\":[\"HQ\"]}" "$API/api/creds/clearances"
check "POST creds/expiry-run"  200 "${H[@]}" -X POST "$API/api/creds/expiry-run"
check "POST growth/matrix"     200 "${H[@]}" "${J[@]}" -d "{\"person_id\":\"$PERSON\",\"skill_id\":\"$SKILL\",\"level\":3}" "$API/api/growth/matrix"
check "POST recognition/ledger" 200 "${H[@]}" -H "X-Practice: $PID" "${J[@]}" -d "{\"person_id\":\"$PERSON\",\"category\":\"peer_kudos\",\"notes\":\"smoke\"}" "$API/api/recognition/ledger"
check "POST voice/ideas/:id/respond" 200 "${H[@]}" -H "X-Practice: $PID" "${J[@]}" -d "{\"status\":\"accepted\",\"response\":\"Yes — smoke test\",\"responded_by\":\"$PERSON\"}" "$API/api/voice/ideas/$IDEA/respond"
check "POST capture/opportunities" 200 "${H[@]}" "${J[@]}" -d '{"name":"Smoke Pursuit","agency":"Test","stage":"watch"}' "$API/api/capture/opportunities"

echo
[[ $FAIL == 0 ]] && echo "ALL PASSED" || { echo "FAILURES ABOVE"; exit 1; }
