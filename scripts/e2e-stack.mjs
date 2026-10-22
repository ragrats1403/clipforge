import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
const children = [];
let stopping = false;
function start(name, args) {
  const inferred = resolve(dirname(process.execPath), "../node_modules/pnpm/bin/pnpm.cjs");
  const pnpmScript = process.env.npm_execpath ?? (existsSync(inferred) ? inferred : undefined);
  if (!pnpmScript)
    throw new Error("npm_execpath is required to launch the E2E stack");
  const child = spawn(process.execPath, [pnpmScript, ...args], {
    cwd: process.cwd(),
    env: process.env,
    stdio: ["ignore", "pipe", "pipe"],
    shell: false,
    windowsHide: true,
    // Own a process group on Unix so pnpm's API/Web grandchildren cannot survive teardown.
    detached: process.platform !== "win32",
  });
  child.stdout.on("data", (chunk) =>
    process.stdout.write(`[${name}] ${String(chunk).replace(/([?&]token=)[^\s&]+/g, '$1[redacted]')}`),
  );
  child.stderr.on("data", (chunk) =>
    process.stderr.write(`[${name}] ${String(chunk).replace(/([?&]token=)[^\s&]+/g, '$1[redacted]')}`),
  );
  child.on("exit", (code) => {
    if (!stopping) {
      console.error(`${name} exited unexpectedly (${code})`);
      void stop(code ?? 1);
    }
  });
  children.push(child);
}
function terminate(child) {
  return new Promise((resolve) => {
    if (!child.pid) {
      resolve();
      return;
    }
    if (process.platform !== "win32") {
      const signalGroup = (signal) => {
        try { process.kill(-child.pid, signal); }
        catch (error) { if (error.code !== "ESRCH") throw error; }
      };
      signalGroup("SIGTERM");
      // Bounded graceful shutdown, then fence the entire owned group, including
      // grandchildren that outlive pnpm. Never signal an unowned/global process.
      setTimeout(() => { signalGroup("SIGKILL"); resolve(); }, 5_000);
      return;
    }
    const killer = spawn("taskkill", ["/pid", String(child.pid), "/t", "/f"], {
      stdio: "ignore",
    });
    killer.once("error", resolve);
    killer.once("exit", resolve);
  });
}
async function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  await Promise.all(children.map(terminate));
  process.exit(code);
}
async function waitFor(url, label) {
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`${label} did not become ready at ${url}`);
}
process.on("SIGINT", () => void stop());
process.on("SIGTERM", () => void stop());
if (process.env.E2E_URL_IMPORT_WORKER === "true")
  start("worker", ["exec", "tsx", "tests/e2e/url-import-worker.ts"]);
else
  start("worker", [
    "--filter",
    "@clip/jobs-worker",
    "exec",
    "tsx",
    "src/main.ts",
  ]);
start("api", ["--filter", "@clip/api", "exec", "tsx", "src/main.ts"]);
// Playwright observes the Web URL, so do not expose it until its API is ready.
// Otherwise a fast Web boot starts registration tests against a refused API port.
try {
  await waitFor("http://127.0.0.1:3101/ready", "API");
} catch (error) {
  console.error(error);
  await stop(1);
}
start("web", [
  "--filter",
  "@clip/web",
  "exec",
  "next",
  "dev",
  "-p",
  "3100",
  "-H",
  "127.0.0.1",
]);
try {
  await Promise.all([
    waitFor("http://127.0.0.1:3101/ready", "API"),
    waitFor("http://127.0.0.1:3100/projects", "web"),
  ]);
  console.log("E2E stack ready");
} catch (error) {
  console.error(error);
  await stop(1);
}
await new Promise(() => {});
