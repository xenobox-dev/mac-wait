#!/usr/bin/env bash
set -euo pipefail

markdown=0
if [ "${1:-}" = "--markdown" ]; then
  markdown=1
  shift
fi
if [ $# -lt 1 ]; then
  echo "usage: mac-wait.sh [--markdown] OWNER/REPO [RUNS, up to 100]" >&2
  exit 2
fi
repo=$1
runs=${2:-50}

ids=$(gh api "repos/$repo/actions/runs?status=completed&per_page=$runs" --jq '.workflow_runs[].id')

for id in $ids; do
  gh api "repos/$repo/actions/runs/$id/jobs?filter=all&per_page=100" --jq '
    .jobs[]
    | select(.conclusion != "skipped")
    | select(.labels | any(test("mac"; "i")))
    | select(.started_at >= .created_at)
    | [ .conclusion,
        (.steps | length),
        ((.started_at | fromdate) - (.created_at | fromdate)),
        ((.completed_at | fromdate) - (.started_at | fromdate)),
        .id,
        .html_url,
        .created_at[0:10] ]
    | @tsv'
done |
while IFS=$'\t' read -r conclusion steps wait secs job url day; do
  if [ "$steps" -eq 0 ]; then
    conclusion=$(gh api "repos/$repo/check-runs/$job/annotations" \
      --jq 'if any(.[]; .message | test("not acquired by Runner")) then "gave_up" else "other" end' </dev/null)
  fi
  printf '%s\t%s\t%s\t%s\t%s\t%s\n' "$conclusion" "$steps" "$wait" "$secs" "$url" "$day"
done |
sort -n -k3,3 |
awk -F'\t' -v markdown="$markdown" -v repo="$repo" '
  function clock(s) {
    if (s < 60) return s "s"
    if (s < 3600) return int(s / 60) "m " s % 60 "s"
    return int(s / 3600) "h " int(s % 3600 / 60) "m"
  }
  { if (first == "" || $6 < first) first = $6; if ($6 > last) last = $6 }
  $2 == 0 { never++; if ($1 == "gave_up") gave_up++; next }
  { wait[++ran] = $3; url = $5; secs += $4; if ($1 == "failure" || $1 == "timed_out") broke++ }
  END {
    if (!ran && !never) { print "no macOS jobs in these runs"; exit }
    if (markdown) {
      printf "**macOS jobs in %s, %s to %s (UTC)**\n\n", repo, first, last
      item = "- "
    }
    printf "%snever got a Mac: %d (GitHub gave up: %d, cancelled or other: %d)\n", item, never, gave_up, never - gave_up
    printf "%sgot a Mac: %d, failed after that: %d\n", item, ran, broke
    if (ran) {
      printf "%swait: median %s, longest %s\n", item, clock(wait[int((ran + 1) / 2)]), clock(wait[ran])
      printf "%slongest wait: %s\n", item, url
    }
    printf "%sMac minutes used: %.0f\n", item, secs / 60
  }'
