import { spawn, spawnSync } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const [mode] = process.argv.slice(2);
const { MACHINE: machine, ORG: org, RUN: run } = process.env;
const windows = process.platform === "win32";
const home = homedir();
const program = windows ? join(process.env.LOCALAPPDATA, "Programs", "xenobox", "xenobox.exe") : join(home, ".local", "bin", "xenobox");
const signInFolder = windows ? join(process.env.APPDATA, "xenobox") : join(home, ".config", "xenobox");
const { PSModulePath: _, ...terminalEnv } = process.env;
const shell = (command, options = {}) => spawnSync(windows ? "powershell.exe" : "/bin/zsh", windows ? ["-NoLogo", "-NoProfile", "-Command", command] : ["-lic", command], { encoding: "utf8", timeout: 180000, env: terminalEnv, ...options });
const xenobox = (...args) => spawnSync(program, args, { encoding: "utf8", timeout: 120000, maxBuffer: 64 * 1024 * 1024 });
const results = [];
const check = (name, ok, detail) => {
  results.push({ name, ok, detail });
  console.log(`CHECK ${machine} ${name} ${ok ? "PASS" : "FAIL"} ${detail}`);
};
const parsed = (answer) => {
  try { return JSON.parse(answer.stdout); } catch { return null; }
};
const exits = (name, answer, wanted, ok = true) => check(name, answer.status === wanted && ok, `exit ${answer.status} expected ${wanted}${ok ? "" : ", the answer has another shape"}${answer.status === wanted ? "" : `, code ${parsed(answer)?.error?.code ?? "none"}`}`);

if (mode === "link") {
  const install = shell(windows ? "irm https://xenobox.dev/install.ps1 | iex" : "curl -fsSL https://xenobox.dev/install.sh | sh");
  if (install.status !== 0 || !existsSync(program)) throw new Error(`install ended with ${install.status}: ${`${install.stdout} ${install.stderr}`.slice(-600)}`);
  const answer = xenobox("login", "--no-wait", "--no-browser", "--json");
  writeFileSync("link.json", JSON.stringify({ url: parsed(answer).url }));
} else {
  if (windows) {
    const mark = shell(`Get-Item -LiteralPath '${program}' -Stream * | Select-Object -ExpandProperty Stream`);
    check("no-web-mark", !mark.stdout.includes("Zone.Identifier"), `streams ${mark.stdout.trim().replace(/\s+/g, " ")}`);
    const signed = shell(`(Get-AuthenticodeSignature -LiteralPath '${program}').Status`);
    console.log(`NOTE ${machine} signature ${signed.stdout.trim()}`);
  } else {
    const mark = shell(`xattr '${program}'`);
    check("no-quarantine-mark", !mark.stdout.includes("com.apple.quarantine"), `attributes ${mark.stdout.trim().replace(/\s+/g, " ") || "none"}`);
    const signed = shell(`codesign -dv '${program}' 2>&1 | grep -E '^(Signature|TeamIdentifier|Authority)'`);
    console.log(`NOTE ${machine} ${signed.stdout.trim().replace(/\s+/g, " ")}`);
  }
  const login = spawn(program, ["login", "--no-browser", "--timeout", "600"], { stdio: "ignore" });
  const ended = new Promise((done) => login.on("close", done));
  const branch = `callback-${run}-${machine}`;
  const until = Date.now() + 570000;
  let address;
  while (!address && Date.now() < until) {
    const fetched = spawnSync("git", ["fetch", "-q", "origin", `refs/heads/${branch}`], { encoding: "utf8" });
    if (fetched.status === 0) address = spawnSync("git", ["show", "FETCH_HEAD:callback.txt"], { encoding: "utf8" }).stdout.trim();
    else await sleep(4000);
  }
  if (!address?.startsWith("http://127.0.0.1:")) throw new Error("no approval came");
  const page = await fetch(address);
  check("browser-lands", page.status === 200, `page ${page.status}`);
  const status = await ended;
  check("login", status === 0, `exit ${status} expected 0`);
  const inOrg = ["--org", org, "--json"];
  const who = xenobox("whoami", "--json");
  exits("whoami", who, 0, parsed(who)?.signed_in === true);
  exits("status", xenobox("status", ...inOrg), 0);
  const jobs = xenobox("jobs", "--all", "--range", "7d", ...inOrg);
  const list = parsed(jobs)?.jobs;
  exits("jobs", jobs, 0, Array.isArray(list) && list.length > 0);
  const job = list?.find((one) => one.status === "completed" || one.conclusion) ?? list?.[0];
  const id = job?.id;
  const logs = xenobox("logs", String(id), ...inOrg);
  exits("logs", logs, 0, parsed(logs) !== null);
  exits("usage", xenobox("usage", ...inOrg), 0);
  const plain = [["status"], ["jobs", "--all"], ["usage"]].map((args) => xenobox(...args, "--org", org));
  check("plain-text", plain.every((answer) => answer.status === 0 && answer.stdout.trim()), `exits ${plain.map((answer) => answer.status).join(" ")}`);
  const logout = xenobox("logout", "--json");
  exits("logout", logout, 0, parsed(logout)?.ended_on_server === true);
  exits("status-after-logout", xenobox("status", "--json"), 4);
  const removed = shell(windows ? `Remove-Item '${program}'` : `rm '${program}'`);
  check("uninstall", removed.status === 0 && !existsSync(program), `exit ${removed.status}`);
  check("sign-in-gone", !existsSync(join(signInFolder, "credentials")), existsSync(join(signInFolder, "credentials")) ? "the sign-in stays" : "gone");
  const failed = results.filter(({ ok }) => !ok);
  console.log(`::notice title=signed-in::${machine} ${results.length} checks, ${failed.length} failed%0A${results.map(({ name, ok, detail }) => `${ok ? "PASS" : "FAIL"} ${name} ${detail}`).join("%0A")}`);
  process.exitCode = failed.length ? 1 : 0;
}
