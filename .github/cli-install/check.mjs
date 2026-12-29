import { spawn, spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { availableParallelism, homedir, release, tmpdir } from "node:os";
import { join } from "node:path";

const machine = process.env.MACHINE;
const asked = process.env.VERSION;
if (!/^[0-9A-Za-z.-]+$/.test(asked)) throw new Error("VERSION must be a version number or a tag");
const about = await fetch(`https://registry.npmjs.org/xenobox/${asked}`);
if (!about.ok) throw new Error(`npm answered ${about.status} for xenobox ${asked}`);
const { version } = await about.json();

const windows = process.platform === "win32";
const home = homedir();
const npmInstall = asked === "latest" ? "npm install -g xenobox" : `npm install -g xenobox@${asked}`;
const scriptFolder = windows ? join(process.env.LOCALAPPDATA, "Programs", "xenobox") : join(home, ".local", "bin");
const scriptProgram = join(scriptFolder, windows ? "xenobox.exe" : "xenobox");
const signInFolder = windows ? join(process.env.APPDATA, "xenobox") : join(home, ".config", "xenobox");

const repo = mkdtempSync(join(tmpdir(), "app-"));
const workflow = join(repo, ".github", "workflows", "build.yml");
const workflowText = "on: push\njobs:\n  build:\n    runs-on: macos-latest\n    steps:\n      - run: sw_vers\n";
mkdirSync(join(repo, ".github", "workflows"), { recursive: true });
writeFileSync(workflow, workflowText);
for (const args of [["init", "-q"], ["remote", "add", "origin", "https://github.com/example/app.git"]]) {
  if (spawnSync("git", args, { cwd: repo }).status !== 0) throw new Error(`git ${args[0]} failed`);
}

function start(program, args, env, options = {}) {
  return new Promise((done, fail) => {
    const child = spawn(program, args, { cwd: repo, env, stdio: ["ignore", "pipe", "pipe"], timeout: 180000, ...options });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (text) => (stdout += text));
    child.stderr.setEncoding("utf8").on("data", (text) => (stderr += text));
    child.on("error", fail);
    child.on("close", (status) => done({ status, stdout, stderr, all: `${stdout}\n${stderr}` }));
  });
}

async function registry(command) {
  const answer = await start("powershell.exe", ["-NoProfile", "-Command", command], process.env);
  if (answer.status !== 0) throw new Error(answer.all);
  return answer.stdout;
}

async function freshWindowsEnv() {
  const saved = JSON.parse(await registry("@{ machine = [Environment]::GetEnvironmentVariables('Machine'); user = [Environment]::GetEnvironmentVariables('User') } | ConvertTo-Json -Compress"));
  const session = ["SystemRoot", "SystemDrive", "USERPROFILE", "USERNAME", "USERDOMAIN", "COMPUTERNAME", "HOMEDRIVE", "HOMEPATH", "APPDATA", "LOCALAPPDATA", "PUBLIC", "ProgramData", "ALLUSERSPROFILE", "ProgramFiles", "ProgramFiles(x86)", "ProgramW6432", "CommonProgramFiles", "CommonProgramFiles(x86)", "CommonProgramW6432"];
  const env = Object.fromEntries(session.filter((name) => process.env[name]).map((name) => [name, process.env[name]]));
  const pathOf = (values) => Object.entries(values).find(([name]) => name.toLowerCase() === "path")?.[1];
  for (const values of [saved.machine, saved.user]) for (const [name, value] of Object.entries(values)) if (name.toLowerCase() !== "path") env[name] = value;
  env.Path = [pathOf(saved.machine), pathOf(saved.user)].filter(Boolean).join(";");
  return env;
}

let terminalEnv;
const openTerminals = async () => {
  if (windows) terminalEnv = await freshWindowsEnv();
};
const powershell = (command) => start("powershell.exe", ["-NoLogo", "-Command", command], terminalEnv);
const powershellProgram = (command) => powershell(`${command}; if ($null -eq $LASTEXITCODE) { exit 99 }; exit $LASTEXITCODE`);
const cmd = (command) => start("cmd.exe", ["/d", "/s", "/c", `"${command}"`], terminalEnv, { windowsVerbatimArguments: true });
const zsh = (command) => start("/bin/zsh", ["-lic", command], { HOME: home, USER: process.env.USER, LOGNAME: process.env.USER, SHELL: "/bin/zsh", TERM: "xterm-256color", LANG: "en_US.UTF-8", TMPDIR: tmpdir() });

const line = (text) => text.replace(/\u001b\[[0-9;]*m/g, "").replace(/\s+/g, " ").trim();
const result = (ok, detail) => ({ ok, detail: line(detail) });
const exited = (answer, wanted, ok = true) => {
  const passed = answer.status === wanted && ok;
  return result(passed, `exit ${answer.status} expected ${wanted}${passed ? "" : ` output: ${answer.all.slice(0, 700)}`}`);
};

function commandChecks(way, terminal) {
  const run = (args) => terminal(`xenobox ${args}`);
  const signedOut = ["whoami", "status", "jobs", "runs", "logs", "timing", "usage", "bill", "bill payments", "bill alert", "storage list", "doctor"];
  const independent = [
    [`${way}-version`, async () => {
      const answer = await run("--version");
      return exited(answer, 0, answer.stdout.trim() === `xenobox ${version}`);
    }],
    [`${way}-help`, async () => {
      const answer = await run("--help");
      return exited(answer, 0, answer.stdout.includes("Usage: xenobox"));
    }],
    ...signedOut.map((args) => [`${way}-signed-out-${args.replace(" ", "-")}`, async () => {
      const answer = await run(args);
      return exited(answer, 4, answer.all.includes("not signed in"));
    }]),
    [`${way}-signed-out-json`, async () => {
      const answer = await run("status --json");
      return exited(answer, 4, answer.stdout.includes('"code":"sign_in_required"'));
    }],
    [`${way}-migrate-dry-run`, async () => {
      const answer = await run("migrate --dry-run");
      return exited(answer, 0, answer.stdout.includes("xenobox-macos-latest") && readFileSync(workflow, "utf8") === workflowText);
    }],
    [`${way}-wrong-flag`, async () => exited(await run("jobs --no-such-flag"), 2)],
    [`${way}-agent-signed-out`, async () => {
      const answer = await run("status --agent");
      return exited(answer, 7, JSON.parse(answer.stdout || "{}").error?.code === "sign_in_required");
    }],
    [`${way}-agent-wrong-command`, async () => {
      const answer = await run("no-such-command --agent");
      return exited(answer, 2, JSON.parse(answer.stdout || "{}").error?.code === "usage");
    }],
    [`${way}-agent-doctor`, async () => {
      const answer = await run("doctor --agent");
      return exited(answer, 7, JSON.parse(answer.stdout || "{}").checks?.[0]?.id === "sign_in");
    }],
  ];
  return [
    { together: independent },
    [`${way}-logout-signed-out`, async () => exited(await run("logout"), 0)],
  ];
}

const inside = (answer, folder) => {
  const found = answer.stdout.trim();
  const ok = answer.status === 0 && found.toLowerCase().includes(folder.toLowerCase());
  return result(ok, ok ? `found ${found}` : `expected in ${folder}, exit ${answer.status} output: ${answer.all.slice(0, 700)}`);
};
const missing = (answer) => {
  const found = answer.stdout.trim();
  return result(answer.status !== 0 && !found, found ? `still found ${found}` : "not found in a new terminal");
};
const scriptsDisabled = (answer) => {
  const stopped = answer.status !== 0 && answer.all.replace(/\s+/g, " ").includes("running scripts is disabled on this system");
  return result(stopped, `exit ${answer.status} output: ${answer.all.slice(0, 700)}`);
};
const left = (paths) => {
  const found = paths.filter((path) => existsSync(path));
  return result(!found.length, found.length ? `left ${found.join(", ")}` : `gone ${paths.join(", ")}`);
};

const plain = windows ? cmd : zsh;
const which = windows ? "where xenobox" : "command -v xenobox";
const whichPowershell = "$found = Get-Command xenobox -ErrorAction SilentlyContinue; if (-not $found) { exit 1 }; $found.Source; exit 0";

await openTerminals();
if (windows) {
  const reset = await powershell("foreach ($scope in 'LocalMachine', 'CurrentUser') { Set-ExecutionPolicy -Scope $scope -ExecutionPolicy Undefined -Force }; if (Get-ExecutionPolicy -List | Where-Object { $_.ExecutionPolicy -ne 'Undefined' }) { Get-ExecutionPolicy -List | Out-String; exit 1 }; exit 0");
  if (reset.status !== 0) throw new Error(`The execution policy is not the Windows default: ${reset.all}`);
}
if (!windows && (await zsh("command -v npm")).status !== 0) {
  appendFileSync(join(home, ".zprofile"), 'eval "$(/opt/homebrew/bin/brew shellenv)"\n');
  console.log(`SETUP ${machine} Homebrew added to .zprofile, as its installer asks`);
}
const npmPrefix = (await plain("npm prefix -g")).stdout.trim();
const npmFolder = windows ? npmPrefix : join(npmPrefix, "bin");
const npmPackage = windows ? join(npmPrefix, "node_modules", "xenobox") : join(npmPrefix, "lib", "node_modules", "xenobox");
const npmPrograms = (windows ? ["xenobox", "xenobox.cmd", "xenobox.ps1"] : ["xenobox"]).map((name) => join(npmFolder, name));

const system = await (windows ? powershell("(Get-CimInstance Win32_OperatingSystem).Caption; $PSVersionTable.PSVersion.ToString(); 'execution policy ' + (Get-ExecutionPolicy)") : zsh("sw_vers -productVersion; uname -m"));
const machineLine = `${machine} ${line(system.stdout)} kernel ${release()} node ${line((await plain("node --version")).stdout)} npm ${line((await plain("npm --version")).stdout)} prefix ${npmPrefix}`;
console.log(`MACHINE ${machineLine}`);
console.log(`PATH ${machine} ${line((await plain(windows ? "echo %Path%" : "echo $PATH")).stdout)}`);

const npmChecks = [
  ...(windows
    ? [
        ["npm-install-powershell-stops-as-documented", async () => scriptsDisabled(await powershellProgram(npmInstall))],
        ["npm-install-cmd", async () => exited(await cmd(npmInstall), 0)],
        ["npm-path-powershell", async () => inside(await powershell(whichPowershell), npmFolder)],
        ["npm-run-powershell-stops-as-documented", async () => scriptsDisabled(await powershellProgram("xenobox --version"))],
      ]
    : [
        ["npm-install", async () => exited(await zsh(npmInstall), 0)],
        ["npm-update", async () => exited(await zsh(npmInstall), 0)],
      ]),
  ["npm-path", async () => inside(await plain(which), npmFolder)],
  ...commandChecks("npm", plain),
  ["npm-uninstall", async () => exited(await plain("npm uninstall -g xenobox"), 0)],
  ["npm-command-gone", async () => missing(await plain(which))],
  ["npm-files-gone", () => left([npmPackage, ...npmPrograms, signInFolder])],
];

const install = windows
  ? `${asked === "latest" ? "" : `$env:XENOBOX_VERSION = '${asked}'; `}irm https://xenobox.dev/install.ps1 | iex`
  : `curl -fsSL https://xenobox.dev/install.sh | ${asked === "latest" ? "" : `XENOBOX_VERSION=${asked} `}sh`;
const installed = `xenobox ${version} is installed at ${scriptProgram}`;
let pathLine = "";

const scriptChecks = windows
  ? [
      ["script-install", async () => {
        const answer = await powershell(install);
        return exited(answer, 0, answer.stdout.includes(installed));
      }],
      ["script-update-same-shell", async () => {
        const answer = await powershellProgram(`${install}; xenobox --version`);
        return exited(answer, 0, answer.stdout.trim().endsWith(`xenobox ${version}`));
      }],
      ["script-path", async () => inside(await powershell(whichPowershell), scriptFolder)],
      ["script-path-cmd", async () => inside(await cmd(which), scriptFolder)],
      ...commandChecks("script", powershellProgram),
      ["script-uninstall", async () => {
        const answer = await powershell('Remove-Item "$env:LOCALAPPDATA\\Programs\\xenobox\\xenobox.exe"');
        await registry(`$kept = [Environment]::GetEnvironmentVariable('Path', 'User') -split ';' | Where-Object { $_ -ne '${scriptFolder}' }; [Environment]::SetEnvironmentVariable('Path', ($kept -join ';'), 'User')`);
        return exited(answer, 0);
      }],
      ["script-command-gone", async () => missing(await powershell(whichPowershell))],
    ]
  : [
      ["script-install", async () => {
        const answer = await zsh(install);
        pathLine = answer.stdout.match(/^Add it to your PATH: (.+)$/m)?.[1] ?? "";
        return exited(answer, 0, answer.stdout.includes(installed));
      }],
      ["script-update-same-shell", async () => {
        const answer = await zsh(`${install}\n${pathLine}\nxenobox --version`);
        return exited(answer, 0, answer.stdout.trim().endsWith(`xenobox ${version}`));
      }],
      ["script-path", async () => {
        const answer = inside(await zsh(which), scriptFolder);
        return result(answer.ok, `${answer.detail} after running what the installer printed: ${pathLine || "nothing"}`);
      }],
      ...commandChecks("script", zsh),
      ["script-uninstall", async () => exited(await zsh("rm ~/.local/bin/xenobox"), 0)],
      ["script-command-gone", async () => missing(await zsh(which))],
    ];
scriptChecks.push(["script-files-gone", () => {
  const answer = left([scriptProgram, signInFolder]);
  const folder = windows && existsSync(scriptFolder) ? `, folder ${scriptFolder} stays with ${readdirSync(scriptFolder).length} files` : "";
  return result(answer.ok, answer.detail + folder);
}]);

const stages = [...npmChecks, ...scriptChecks].map((stage) => stage.together ?? [stage]);
const defined = stages.flat().length;
console.log(`DEFINED ${machine} ${defined} checks for xenobox ${version}`);
let failed = 0;
const passed = [];
const broken = [];
for (const stage of stages) {
  await openTerminals();
  const results = [];
  const waiting = stage.entries();
  await Promise.all(Array.from({ length: availableParallelism() }, async () => {
    for (const [index, [, check]] of waiting) results[index] = await check();
  }));
  for (const [index, [name]] of stage.entries()) {
    const { ok, detail } = results[index];
    if (ok) passed.push(name);
    else {
      failed += 1;
      broken.push(`${name} ${detail.slice(0, 300)}`);
    }
    console.log(`CHECK ${machine} ${name} ${ok ? "PASS" : "FAIL"} ${detail}`);
  }
}
console.log(`DONE ${machine} ${defined} checks, ${failed} failed`);
const notice = (title, text) => console.log(`::notice title=${title}::${text.replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A")}`);
notice("machine", `xenobox ${version} on ${machineLine}\n${defined} defined, ${passed.length} passed, ${failed} failed\n${pathLine ? `The installer printed: ${pathLine}` : "The installer printed no PATH line"}`);
notice("passed", passed.join(" "));
if (broken.length) notice("failed", broken.join("\n"));
process.exitCode = failed ? 1 : 0;
