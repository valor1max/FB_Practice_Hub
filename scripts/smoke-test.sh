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
  /api/capture/outlook /api/reports/catalog /api/reports/saved
  /api/capacity/windows /api/growth/pathways /api/growth/pathways/progress /api/growth/topics
  /api/knowledge/reviews /api/knowledge/standards /api/culture/events /api/culture/cadence
)

PRACTICES=$(curl -s "${H[@]}" "$API/api/practices" | python3 -c 'import sys,json; [print(p["id"]+"|"+p["name"]) for p in json.load(sys.stdin)]')

echo "== firm-wide (no X-Practice)"
# These handlers require a practice and answer 422 without one (by design).
PRACTICE_ONLY=" /api/practices/members /api/knowledge/entries /api/knowledge/documents /api/knowledge/reviews /api/knowledge/standards /api/culture/events /api/culture/cadence "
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
check "pipeline as plain member -> 401"        401 -H 'X-Dev-User: x@y' "$API/api/capture/opportunities"
check "pursuit report as plain member -> 401"  401 -H 'X-Dev-User: x@y' -H 'Content-Type: application/json' -d '{"source":"pursuits"}' "$API/api/reports/run"
check "people report as plain member -> 200"   200 -H 'X-Dev-User: x@y' -H 'Content-Type: application/json' -d '{"source":"people"}' "$API/api/reports/run"
check "clearance report without role -> 401"   401 -H 'X-Dev-User: x@y' -H 'X-Dev-Roles: lead' -H 'Content-Type: application/json' -d '{"source":"clearances"}' "$API/api/reports/run"
check "report with unknown field -> 422"       422 "${H[@]}" -H 'Content-Type: application/json' -d '{"source":"people","columns":["salary"]}' "$API/api/reports/run"
check "pursuit that doesn't exist -> 404"      404 "${H[@]}" "$API/api/capture/opportunities/00000000-0000-0000-0000-000000000000"
check "my profile, not on roster -> 404"       404 "${H[@]}" "$API/api/profile/me"
check "my profile as a roster member -> 200"   200 -H 'X-Dev-User: hannah@footbridge.example' "$API/api/profile/me"
OTHER=$(curl -s "${H[@]}" "$API/api/people" | python3 -c 'import sys,json; print([p["id"] for p in json.load(sys.stdin) if not p["email"].startswith("hannah@")][0])')
check "someone else's profile as member -> 401" 401 -H 'X-Dev-User: hannah@footbridge.example' "$API/api/profile/$OTHER"
check "someone else's profile as lead -> 200"   200 "${H[@]}" "$API/api/profile/$OTHER"
check "enroll on a path as member -> 401"       401 -H 'X-Dev-User: x@y' -H 'Content-Type: application/json' -d '{"person_id":"00000000-0000-0000-0000-000000000000","pathway_id":"00000000-0000-0000-0000-000000000000"}' "$API/api/growth/pathways/enroll"
check "add window as member -> 401"             401 -H 'X-Dev-User: x@y' -H 'Content-Type: application/json' -d '{"name":"x","kind":"holiday","starts_on":"2027-01-01"}' "$API/api/capacity/windows"
for src in roster_360 gap_match pathway_progress peer_reviews culture_events; do
  check "report source $src as member -> 200" 200 -H 'X-Dev-User: x@y' -H 'Content-Type: application/json' -d "{\"source\":\"$src\"}" "$API/api/reports/run"
done

echo "== writes"
PID=$(echo "$PRACTICES" | head -1 | cut -d'|' -f1)
J=(-H 'Content-Type: application/json')
PERSON=$(curl -s "${H[@]}" "$API/api/people" | python3 -c 'import sys,json; print(json.load(sys.stdin)[0]["id"])')
SKILL=$(curl -s "${H[@]}" "$API/api/growth/skills" | python3 -c 'import sys,json; print(json.load(sys.stdin)[0]["id"])')
CERT=$(curl -s "${H[@]}" "$API/api/creds/catalog" | python3 -c 'import sys,json; print(json.load(sys.stdin)[0]["id"])')
# Submit a fresh idea to respond to, so every run has an open one (re-runnable).
IDEA=$(curl -s "${H[@]}" -H "X-Practice: $PID" "${J[@]}" -d "{\"submitted_by\":\"$PERSON\",\"title\":\"Smoke idea\"}" "$API/api/voice/ideas" | python3 -c 'import sys,json; print(json.load(sys.stdin)["id"])')
STAMP=$(date +%s)
check "POST people"            200 "${H[@]}" "${J[@]}" -d "{\"full_name\":\"Smoke Test\",\"email\":\"smoke$STAMP@footbridge.example\"}" "$API/api/people"
check "POST capacity/pto"      200 "${H[@]}" "${J[@]}" -d "{\"person_id\":\"$PERSON\",\"starts_on\":\"2027-03-01\",\"ends_on\":\"2027-03-03\"}" "$API/api/capacity/pto"
check "POST creds/certs"       200 "${H[@]}" "${J[@]}" -d "{\"person_id\":\"$PERSON\",\"cert_id\":\"$CERT\",\"status\":\"current\",\"earned_on\":\"2026-11-01\"}" "$API/api/creds/certs"
check "POST creds/clearances"  200 "${H[@]}" "${J[@]}" -d "{\"person_id\":\"$PERSON\",\"level\":\"secret\",\"facility_access\":[\"HQ\"]}" "$API/api/creds/clearances"
check "POST creds/expiry-run"  200 "${H[@]}" -X POST "$API/api/creds/expiry-run"
# Proof-of-certification file on the cert just recorded: attach, view, refuse, delete.
PC=$(curl -s "${H[@]}" "$API/api/creds/certs?person_id=$PERSON&cert_id=$CERT" | python3 -c 'import sys,json; print(json.load(sys.stdin)[0]["id"])')
PDF=(--data-binary $'%PDF-1.4\n%%EOF\n')
check "PUT  creds/certs/:id/file (pdf)"     200 "${H[@]}" -X PUT "${PDF[@]}" "$API/api/creds/certs/$PC/file?name=smoke.pdf"
check "GET  creds/certs/:id/file"           200 "${H[@]}" "$API/api/creds/certs/$PC/file"
check "PUT  cert file, svg -> 422"          422 "${H[@]}" -X PUT --data-binary '<svg/>' "$API/api/creds/certs/$PC/file"
check "PUT  cert file as member -> 401"     401 -H 'X-Dev-User: x@y' -X PUT "${PDF[@]}" "$API/api/creds/certs/$PC/file"
check "DELETE creds/certs/:id/file"         204 "${H[@]}" -X DELETE "$API/api/creds/certs/$PC/file"
check "DELETE cert file again -> 404"       404 "${H[@]}" -X DELETE "$API/api/creds/certs/$PC/file"
check "POST growth/matrix"     200 "${H[@]}" "${J[@]}" -d "{\"person_id\":\"$PERSON\",\"skill_id\":\"$SKILL\",\"level\":3}" "$API/api/growth/matrix"
check "POST recognition/ledger" 200 "${H[@]}" -H "X-Practice: $PID" "${J[@]}" -d "{\"person_id\":\"$PERSON\",\"category\":\"peer_kudos\",\"notes\":\"smoke\"}" "$API/api/recognition/ledger"
check "POST voice/ideas/:id/respond" 200 "${H[@]}" -H "X-Practice: $PID" "${J[@]}" -d "{\"status\":\"accepted\",\"response\":\"Yes — smoke test\",\"responded_by\":\"$PERSON\"}" "$API/api/voice/ideas/$IDEA/respond"
OPP=$(curl -s "${H[@]}" "${J[@]}" -d '{"name":"Smoke Pursuit","agency":"Test","stage":"watch"}' "$API/api/capture/opportunities" | python3 -c 'import sys,json; print(json.load(sys.stdin)["id"])')
[[ -n "$OPP" ]] && echo "  ok        POST capture/opportunities                       $OPP" || { echo "  FAIL      POST capture/opportunities"; FAIL=1; }
check "GET  capture/opportunities/:id"   200 "${H[@]}" "$API/api/capture/opportunities/$OPP"
check "POST capture/opportunities/:id"   200 "${H[@]}" "${J[@]}" -d '{"name":"Smoke Pursuit (edited)","stage":"shaping","pwin_pct":30,"est_value":1000000}' "$API/api/capture/opportunities/$OPP"
check "edit with bad stage -> 422"       422 "${H[@]}" "${J[@]}" -d '{"name":"x","stage":"maybe"}' "$API/api/capture/opportunities/$OPP"
check "POST .../:id/notes"               200 "${H[@]}" "${J[@]}" -d '{"notes":"Smoke notes"}' "$API/api/capture/opportunities/$OPP/notes"
check "POST .../:id/comments"            200 "${H[@]}" "${J[@]}" -d '{"body":"Smoke comment"}' "$API/api/capture/opportunities/$OPP/comments"
check "empty comment -> 422"             422 "${H[@]}" "${J[@]}" -d '{"body":"  "}' "$API/api/capture/opportunities/$OPP/comments"
check "GET  .../:id/comments"            200 "${H[@]}" "$API/api/capture/opportunities/$OPP/comments"
check "POST .../:id/staffing"            200 "${H[@]}" "${J[@]}" -d "{\"person_id\":\"$PERSON\",\"role\":\"Smoke\",\"phase\":\"delivery\",\"allocation_pct\":50}" "$API/api/capture/opportunities/$OPP/staffing"
check "staffing again updates (upsert)"  200 "${H[@]}" "${J[@]}" -d "{\"person_id\":\"$PERSON\",\"phase\":\"delivery\",\"allocation_pct\":25,\"status\":\"committed\"}" "$API/api/capture/opportunities/$OPP/staffing"
check "staffing 150% -> 422"             422 "${H[@]}" "${J[@]}" -d "{\"person_id\":\"$PERSON\",\"allocation_pct\":150}" "$API/api/capture/opportunities/$OPP/staffing"
check "GET  .../:id/staffing"            200 "${H[@]}" "$API/api/capture/opportunities/$OPP/staffing"
SPEC='{"source":"pursuits","group_by":["stage"],"measures":[{"agg":"sum","field":"weighted_value"}]}'
check "POST reports/run (summary)"       200 "${H[@]}" "${J[@]}" -d "$SPEC" "$API/api/reports/run"
code=$(curl -s -o /dev/null -w '%{http_code}|%{content_type}' "${H[@]}" "${J[@]}" -d "$SPEC" "$API/api/reports/csv")
[[ "$code" == 200\|text/csv* ]] && echo "  ok   200  POST reports/csv                                 text/csv" || { echo "  FAIL      POST reports/csv $code"; FAIL=1; }
REPORT=$(curl -s "${H[@]}" "${J[@]}" -d "{\"name\":\"Smoke report\",\"spec\":$SPEC}" "$API/api/reports/saved" | python3 -c 'import sys,json; print(json.load(sys.stdin)["id"])')
check "GET  reports/saved/:id/run"       200 "${H[@]}" "$API/api/reports/saved/$REPORT/run"
check "POST reports/saved/:id (update)"  200 "${H[@]}" "${J[@]}" -d "{\"name\":\"Smoke report 2\",\"spec\":$SPEC}" "$API/api/reports/saved/$REPORT"
check "POST reports/saved/:id/archive"   200 "${H[@]}" -X POST "$API/api/reports/saved/$REPORT/archive"
check "archived report -> 404"           404 "${H[@]}" "$API/api/reports/saved/$REPORT"

# Migration 0012: pathways, topics, windows, demand with a cert, coaching, culture, gates.
PATHWAY=$(curl -s "${H[@]}" "$API/api/growth/pathways" | python3 -c 'import sys,json; print(json.load(sys.stdin)[0]["id"])')
check "POST growth/pathways/enroll"      200 "${H[@]}" "${J[@]}" -d "{\"person_id\":\"$PERSON\",\"pathway_id\":\"$PATHWAY\"}" "$API/api/growth/pathways/enroll"
check "leave the path"                   200 "${H[@]}" "${J[@]}" -d "{\"person_id\":\"$PERSON\",\"pathway_id\":\"$PATHWAY\",\"leave\":true}" "$API/api/growth/pathways/enroll"
TOPIC=$(curl -s "${H[@]}" "${J[@]}" -d '{"title":"Smoke topic","source":"manual"}' "$API/api/growth/topics" | python3 -c 'import sys,json; print(json.load(sys.stdin)["id"])')
check "scheduled topic without date -> 422" 422 "${H[@]}" "${J[@]}" -d '{"status":"scheduled"}' "$API/api/growth/topics/$TOPIC/status"
check "POST growth/topics/:id/status"    200 "${H[@]}" "${J[@]}" -d '{"status":"retired"}' "$API/api/growth/topics/$TOPIC/status"
WINDOW=$(curl -s "${H[@]}" "${J[@]}" -d '{"name":"Smoke CR window","kind":"change_window","starts_on":"2027-04-01"}' "$API/api/capacity/windows" | python3 -c 'import sys,json; print(json.load(sys.stdin)["id"])')
check "window with bad kind -> 422"      422 "${H[@]}" "${J[@]}" -d '{"name":"x","kind":"party","starts_on":"2027-04-01"}' "$API/api/capacity/windows"
check "POST capacity/windows/:id/delete" 200 "${H[@]}" -X POST "$API/api/capacity/windows/$WINDOW/delete"
PROJECT=$(curl -s "${H[@]}" "$API/api/capacity/slots" | python3 -c 'import sys,json; print(json.load(sys.stdin)[0]["project_id"])')
check "POST capacity/demand with cert"   200 "${H[@]}" "${J[@]}" -d "{\"project_id\":\"$PROJECT\",\"skill\":\"ITSM\",\"needed_from\":\"2027-05-01\",\"required_cert_id\":\"$CERT\"}" "$API/api/capacity/demand"
REVIEWER=$(curl -s "${H[@]}" "$API/api/people" | python3 -c 'import sys,json; print(json.load(sys.stdin)[1]["id"])')
check "POST knowledge/reviews"           200 "${H[@]}" -H "X-Practice: $PID" "${J[@]}" -d "{\"author_id\":\"$PERSON\",\"reviewer_id\":\"$REVIEWER\",\"standards\":[\"oob_first\"]}" "$API/api/knowledge/reviews"
check "review with unknown standard -> 422" 422 "${H[@]}" -H "X-Practice: $PID" "${J[@]}" -d "{\"author_id\":\"$PERSON\",\"reviewer_id\":\"$REVIEWER\",\"standards\":[\"tabs_vs_spaces\"]}" "$API/api/knowledge/reviews"
check "self-review -> 422"               422 "${H[@]}" -H "X-Practice: $PID" "${J[@]}" -d "{\"author_id\":\"$PERSON\",\"reviewer_id\":\"$PERSON\",\"coaching_note\":\"x\"}" "$API/api/knowledge/reviews"
EVENT=$(curl -s "${H[@]}" -H "X-Practice: $PID" "${J[@]}" -d '{"kind":"office_hours","title":"Smoke office hours","held_on":"2027-04-02"}' "$API/api/culture/events" | python3 -c 'import sys,json; print(json.load(sys.stdin)["id"])')
check "POST culture/events/:id/attendance" 200 "${H[@]}" -H "X-Practice: $PID" "${J[@]}" -d "{\"person_ids\":[\"$PERSON\"]}" "$API/api/culture/events/$EVENT/attendance"
check "event with bad kind -> 422"       422 "${H[@]}" -H "X-Practice: $PID" "${J[@]}" -d '{"kind":"party","title":"x","held_on":"2027-04-02"}' "$API/api/culture/events"
KBTITLE="Smoke entry $(date +%s)-$RANDOM"   # unique per run, so the ledger check below is re-runnable
ENTRY=$(curl -s "${H[@]}" -H "X-Practice: $PID" "${J[@]}" -d "{\"contributor_id\":\"$PERSON\",\"type\":\"gotcha\",\"title\":\"$KBTITLE\",\"repo_path\":\"smoke.md\"}" "$API/api/knowledge/entries" | python3 -c 'import sys,json; print(json.load(sys.stdin)["id"])')
check "skip a review gate -> 422"        422 "${H[@]}" -H "X-Practice: $PID" "${J[@]}" -d '{"review_state":"merged"}' "$API/api/knowledge/entries/$ENTRY/state"
check "gate 1: technical review"         200 "${H[@]}" -H "X-Practice: $PID" "${J[@]}" -d '{"review_state":"technical_ok"}' "$API/api/knowledge/entries/$ENTRY/state"
check "gate 2: sanitization"             200 "${H[@]}" -H "X-Practice: $PID" "${J[@]}" -d '{"review_state":"sanitized"}' "$API/api/knowledge/entries/$ENTRY/state"
check "merge"                            200 "${H[@]}" -H "X-Practice: $PID" "${J[@]}" -d '{"review_state":"merged"}' "$API/api/knowledge/entries/$ENTRY/state"
KB=$(curl -s "${H[@]}" -H "X-Practice: $PID" "$API/api/recognition/ledger" | KBTITLE="$KBTITLE" python3 -c "import os,sys,json; print(sum(1 for r in json.load(sys.stdin) if r.get('category')=='kb_contribution' and r.get('notes')==os.environ['KBTITLE']))")
[[ "$KB" == 1 ]] && echo "  ok        merge wrote one kb_contribution ledger row" || { echo "  FAIL      merge ledger rows: $KB"; FAIL=1; }

echo
[[ $FAIL == 0 ]] && echo "ALL PASSED" || { echo "FAILURES ABOVE"; exit 1; }
