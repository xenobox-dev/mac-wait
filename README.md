# mac-wait

How long do your macOS jobs in GitHub Actions wait for a Mac, and how many never get one?

```bash
curl -fsSLO https://raw.githubusercontent.com/xenobox-dev/mac-wait/main/mac-wait.sh
bash mac-wait.sh OWNER/REPO 40
```

```text
never got a Mac: 10 (GitHub gave up: 8, cancelled or other: 2)
got a Mac: 17, failed after that: 0
wait: median 3s, longest 10m 12s
longest wait: https://github.com/OWNER/REPO/actions/runs/RUN_ID/job/JOB_ID
Mac minutes used: 29
```

That is real output for the last 40 completed runs of a public repo on December 27, 2026 (UTC). We replaced the job address.

To paste the result into a pull request, an issue or a team chat, add `--markdown`:

```bash
bash mac-wait.sh --markdown OWNER/REPO 40
```

You need [`gh`](https://cli.github.com), signed in to an account that can see the repo. The script only reads. It makes one API call for the list of runs, one more per run (up to 100 runs), and one for each job that never got a Mac.

It runs on your computer and uses your own `gh` sign-in to talk to GitHub. It sends us nothing. The waiting times come from the times GitHub records for each job.

## Reading the numbers

- **never got a Mac**: the job ended with zero steps, so nothing in your project ran.
  - **GitHub gave up**: GitHub wrote "The job was not acquired by Runner of type hosted" on the job.
  - **cancelled or other**: any other reason, for example a newer push replaced the run or someone cancelled it. Open the job to see why.
- **failed after that**: the job got a machine and then failed or timed out. These are the ones to debug.
- **wait**: from the moment GitHub created the job until it started. Your own `concurrency` and `max-parallel` limits can be part of it. Jobs that never got a Mac are not in these numbers.
- **longest wait**: the job that waited longest and then ran.
- **Mac minutes used**: run time only, without the wait.

Jobs are found by looking for "mac" in the runner label. A custom label without it is missed.

## If the wait is the problem

- Re-run only the failed jobs: `gh run rerun RUN_ID --failed`
- Move lint, JavaScript tests and Android builds to Linux
- Put a quick Linux job in front of the Mac job with `needs`, so a broken commit never asks for a Mac

## Who made this

The team behind [XenoBox](https://xenobox.dev/?utm_source=mac-wait), paid macOS runners for GitHub organizations. This is our own repository. The script works with any runner.

MIT license.
