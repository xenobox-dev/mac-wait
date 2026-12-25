# mac-wait

How long do your macOS jobs in GitHub Actions wait for a Mac, and how many never get one?

```bash
curl -fsSLO https://raw.githubusercontent.com/xenobox-dev/mac-wait/main/mac-wait.sh
bash mac-wait.sh OWNER/REPO 30
```

```text
never got a Mac: 2
got a Mac: 8, failed after that: 0
wait: median 41m 52s, longest 4h 5m
Mac minutes used: 61
```

That is real output for the last 30 completed runs of a public React Native repo on December 25, 2026. Eight jobs got a Mac and none of them failed. They waited far longer than they ran.

You need [`gh`](https://cli.github.com), signed in to an account that can see the repo. The script only reads. It makes one API call for the list of runs and one more per run, up to 100 runs.

## Reading the numbers

- **never got a Mac**: the job ended with zero steps, so nothing in your project ran. Open the run to see why: a newer push may have replaced it, someone may have cancelled it, or GitHub gave up on finding a machine.
- **failed after that**: the job got a machine and then failed or timed out. These are the ones to debug.
- **wait**: from the moment GitHub created the job until it started. Your own `concurrency` and `max-parallel` limits can be part of it.
- **Mac minutes used**: run time only, without the wait.

Jobs are found by looking for "mac" in the runner label. A custom label without it is missed.

## If the wait is the problem

- Re-run only the failed jobs: `gh run rerun RUN_ID --failed`
- Move lint, JavaScript tests and Android builds to Linux
- Put a quick Linux job in front of the Mac job with `needs`, so a broken commit never asks for a Mac

## Who made this

The team behind [XenoBox](https://xenobox.dev/?utm_source=github), paid macOS runners for GitHub organizations. The script works with any runner and sends us nothing.

MIT license.
