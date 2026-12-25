#!/usr/bin/env bash
set -euo pipefail

if [ $# -lt 1 ]; then
  echo "usage: mac-wait.sh OWNER/REPO [RUNS, up to 100]" >&2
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
        ((.completed_at | fromdate) - (.started_at | fromdate)) ]
    | @tsv'
done |
sort -n -k3 |
awk -F'\t' '
  function clock(s) {
    if (s < 60) return s "s"
    if (s < 3600) return int(s / 60) "m " s % 60 "s"
    return int(s / 3600) "h " int(s % 3600 / 60) "m"
  }
  $2 == 0 { never++; next }
  { wait[++ran] = $3; secs += $4; if ($1 == "failure" || $1 == "timed_out") broke++ }
  END {
    if (!ran && !never) { print "no macOS jobs in these runs"; exit }
    printf "never got a Mac: %d\n", never
    printf "got a Mac: %d, failed after that: %d\n", ran, broke
    if (ran) printf "wait: median %s, longest %s\n", clock(wait[int((ran + 1) / 2)]), clock(wait[ran])
    printf "Mac minutes used: %.0f\n", secs / 60
  }'
