#!/usr/bin/env node
/**
 * Hosting Panel Build Script for CashFlow Guard AI (Node.js 20–25 + FastAPI).
 * Works cleanly whether dependencies were installed at repo root OR inside frontend/.
 */
import { existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const frontendDir = path.join(rootDir, "frontend");
const isWin = process.platform === "win32";

function findNextCli() {
  const candidates = [
    path.join(rootDir, "node_modules", "next", "dist", "bin", "next"),
    path.join(frontendDir, "node_modules", "next", "dist", "bin", "next"),
  ];
  for (const p of candidates) {
    if (existsSync(p)) return p;
  }
  return null;
}

function runNode(scriptPath, args, cwd, extraEnv = {}) {
  console.log(`[build-panel] > node ${scriptPath} ${args.join(" ")} (cwd: ${cwd})`);
  const res = spawnSync(process.execPath, [scriptPath, ...args], {
    cwd,
    stdio: "inherit",
    env: { ...process.env, ...extraEnv },
  });
  if (res.status !== 0) {
    process.exit(res.status || 1);
  }
}

// 1. Ensure Next.js binary is available (fallback install inside frontend only if root node_modules missing)
let nextCli = findNextCli();
if (!nextCli) {
  const npmBin = isWin ? "npm.cmd" : "npm";
  console.log("[build-panel] Installing frontend dependencies...");
  const installRes = spawnSync(npmBin, ["install", "--include=dev"], {
    cwd: frontendDir,
    stdio: "inherit",
    shell: isWin,
  });
  if (installRes.status !== 0) process.exit(installRes.status || 1);
  nextCli = findNextCli();
}

if (!nextCli) {
  console.error("[build-panel] Could not locate Next.js CLI after install.");
  process.exit(1);
}

// 2. Build Next.js production bundle inside frontend/
runNode(nextCli, ["build"], frontendDir, {
  NEXT_PUBLIC_API_BASE: process.env.NEXT_PUBLIC_API_BASE ?? "",
  NEXT_PUBLIC_USE_MOCKS: "false",
  NEXT_PUBLIC_USE_AI02: "true",
  NEXT_PUBLIC_SITE_URL: process.env.NEXT_PUBLIC_SITE_URL || "https://cashflowguardai.click",
  NEXT_TELEMETRY_DISABLED: "1",
});

// 3. Best-effort Python backend virtualenv preparation (when python3 is present on VPS)
const pyCmd = isWin ? "python" : "python3";
const venvPy = path.join(rootDir, ".venv", isWin ? "Scripts" : "bin", isWin ? "python.exe" : "python");
const pyCheck = spawnSync(pyCmd, ["--version"], { stdio: "ignore" });

if (pyCheck.status === 0 && !existsSync(venvPy)) {
  console.log("[build-panel] Preparing Python virtualenv (.venv) for FastAPI backend...");
  const mk = spawnSync(pyCmd, ["-m", "venv", path.join(rootDir, ".venv")], {
    cwd: rootDir,
    stdio: "inherit",
  });
  if (mk.status === 0 && existsSync(venvPy)) {
    spawnSync(venvPy, ["-m", "pip", "install", "--no-cache-dir", "-r", path.join(rootDir, "backend", "requirements.txt")], {
      cwd: rootDir,
      stdio: "inherit",
    });
  } else {
    console.warn("[build-panel] Could not create .venv; will retry with system python at startup.");
  }
}

console.log(`[build-panel] CashFlow Guard AI build complete on Node ${process.version}.`);
