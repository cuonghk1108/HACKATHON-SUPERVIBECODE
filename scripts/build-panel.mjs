#!/usr/bin/env node
/**
 * Hosting Panel Build Script for CashFlow Guard AI (Full-Stack Next.js + FastAPI).
 * Runs automatically when a VPS / Node.js Hosting Panel executes `npm run build` at repo root.
 */
import { existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const frontendDir = path.join(rootDir, "frontend");
const isWin = process.platform === "win32";
const npmCmd = isWin ? "npm.cmd" : "npm";

function run(cmd, args, cwd, extraEnv = {}) {
  console.log(`[build-panel] > ${cmd} ${args.join(" ")} (cwd: ${cwd})`);
  const res = spawnSync(cmd, args, {
    cwd,
    stdio: "inherit",
    shell: isWin,
    env: { ...process.env, ...extraEnv },
  });
  if (res.status !== 0) {
    process.exit(res.status || 1);
  }
}

// 1. Install frontend dependencies if not already installed by postinstall
if (!existsSync(path.join(frontendDir, "node_modules", ".bin", isWin ? "next.cmd" : "next"))) {
  const lockExists = existsSync(path.join(frontendDir, "package-lock.json"));
  run(npmCmd, [lockExists ? "ci" : "install", "--include=dev"], frontendDir);
}

// 2. Build Next.js production bundle
run(npmCmd, ["run", "build"], frontendDir, {
  NEXT_PUBLIC_API_BASE: process.env.NEXT_PUBLIC_API_BASE ?? "",
  NEXT_PUBLIC_USE_MOCKS: "false",
  NEXT_PUBLIC_USE_AI02: "true",
  NEXT_PUBLIC_SITE_URL: process.env.NEXT_PUBLIC_SITE_URL || "https://cashflowguardai.click",
  NEXT_TELEMETRY_DISABLED: "1",
});

// 3. Best-effort Python backend virtualenv preparation (when python3 is present on VPS)
const pyCmd = isWin ? "python" : "python3";
const venvPy = path.join(rootDir, ".venv", isWin ? "Scripts" : "bin", isWin ? "python.exe" : "python");
const pyCheck = spawnSync(pyCmd, ["--version"], { stdio: "ignore", shell: isWin });

if (pyCheck.status === 0 && !existsSync(venvPy)) {
  console.log("[build-panel] Preparing Python virtualenv (.venv) for FastAPI backend...");
  const mk = spawnSync(pyCmd, ["-m", "venv", path.join(rootDir, ".venv")], {
    cwd: rootDir,
    stdio: "inherit",
    shell: isWin,
  });
  if (mk.status === 0 && existsSync(venvPy)) {
    spawnSync(venvPy, ["-m", "pip", "install", "--no-cache-dir", "-r", path.join(rootDir, "backend", "requirements.txt")], {
      cwd: rootDir,
      stdio: "inherit",
      shell: isWin,
    });
  } else {
    console.warn("[build-panel] Could not create .venv (python3-venv may not be installed). Will retry with system python at startup.");
  }
} else if (pyCheck.status !== 0) {
  console.warn("[build-panel] Python 3 not found in PATH. Frontend built cleanly; point BACKEND_INTERNAL_URL to your FastAPI backend if running separately.");
}

console.log("[build-panel] CashFlow Guard AI build complete.");
