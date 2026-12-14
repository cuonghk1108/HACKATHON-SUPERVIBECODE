#!/usr/bin/env node
"use strict";
/**
 * Non-fatal postbuild helper: prepares the Python FastAPI runtime on Linux/Windows VPS panels.
 * Writes non-secret setup diagnostics to `backend/data/.backend-setup-status.json`.
 * Never fails `npm run build` even on Node-only hosts without Python.
 */
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const rootDir = path.resolve(__dirname, "..");
const dataDir = path.join(rootDir, "backend", "data");
const statusFile = path.join(dataDir, ".backend-setup-status.json");
const reqFile = path.join(rootDir, "backend", "requirements.txt");
const isWin = process.platform === "win32";

fs.mkdirSync(dataDir, { recursive: true });

function saveStatus(status) {
  try {
    fs.writeFileSync(
      statusFile,
      JSON.stringify({ updated_at: new Date().toISOString(), ...status }, null, 2),
      "utf8",
    );
  } catch {
    // ignore
  }
}

function ensureBackendEnv() {
  const envPath = path.join(rootDir, "backend", ".env");
  if (fs.existsSync(envPath)) return;
  const examplePath = path.join(rootDir, "backend", ".env.example");
  let content = fs.existsSync(examplePath) ? fs.readFileSync(examplePath, "utf8") : "";
  const gen = (n) => crypto.randomBytes(n).toString("base64url");
  content = content
    .replace(/^SESSION_SECRET=$/m, `SESSION_SECRET=${gen(36)}`)
    .replace(/^JWT_SECRET=$/m, `JWT_SECRET=${gen(36)}`)
    .replace(/^VIETQR_CALLBACK_USERNAME=$/m, "VIETQR_CALLBACK_USERNAME=vqr_cb_cashflowguard")
    .replace(/^VIETQR_CALLBACK_PASSWORD=$/m, `VIETQR_CALLBACK_PASSWORD=${gen(20)}`)
    .replace(/^COOKIE_SECURE=false$/m, "COOKIE_SECURE=true");
  try {
    fs.writeFileSync(envPath, content, { mode: 0o600 });
  } catch {
    // ignore
  }
}

function hasFastApi(pyCmd) {
  if (!pyCmd) return false;
  if (pyCmd.includes(path.sep) && !fs.existsSync(pyCmd)) return false;
  const r = spawnSync(pyCmd, ["-c", "import fastapi, uvicorn, pydantic, httpx, dotenv"], {
    cwd: rootDir,
    stdio: "ignore",
  });
  return r.status === 0;
}

function findSystemPython() {
  const candidates = isWin ? ["python", "python3"] : ["python3", "python3.12", "python3.11", "python"];
  for (const cmd of candidates) {
    const r = spawnSync(cmd, ["--version"], { encoding: "utf8" });
    if (r.status === 0) {
      return { cmd, version: (r.stdout || r.stderr || "").trim() };
    }
  }
  return null;
}

ensureBackendEnv();

const venvDir = path.join(rootDir, ".venv");
const venvPy = path.join(venvDir, isWin ? "Scripts" : "bin", isWin ? "python.exe" : "python");

if (hasFastApi(venvPy)) {
  console.log("[setup-backend] Existing .venv already has FastAPI & Uvicorn ready.");
  saveStatus({ python_found: true, fastapi_ready: true, python_bin: ".venv", method: "existing_venv", error: null });
  process.exit(0);
}

const sysPy = findSystemPython();
if (!sysPy) {
  console.warn("[setup-backend] Python 3 not found on this host. Set BACKEND_INTERNAL_URL to an external FastAPI server.");
  saveStatus({ python_found: false, fastapi_ready: false, python_bin: null, method: "none", error: "python3_not_found" });
  process.exit(0);
}

if (hasFastApi(sysPy.cmd)) {
  console.log(`[setup-backend] System ${sysPy.cmd} (${sysPy.version}) already has FastAPI & Uvicorn ready.`);
  saveStatus({ python_found: true, python_version: sysPy.version, fastapi_ready: true, python_bin: sysPy.cmd, method: "system_python", error: null });
  process.exit(0);
}

console.log(`[setup-backend] Found ${sysPy.cmd} (${sysPy.version}). Attempting .venv setup...`);
const mk = spawnSync(sysPy.cmd, ["-m", "venv", venvDir], { cwd: rootDir, encoding: "utf8" });
if (mk.status === 0 && fs.existsSync(venvPy)) {
  const pip = spawnSync(venvPy, ["-m", "pip", "install", "--no-cache-dir", "-r", reqFile], {
    cwd: rootDir,
    encoding: "utf8",
  });
  if (pip.status === 0 && hasFastApi(venvPy)) {
    console.log("[setup-backend] FastAPI backend installed cleanly in .venv.");
    saveStatus({ python_found: true, python_version: sysPy.version, fastapi_ready: true, python_bin: ".venv", method: "venv_pip", error: null });
    process.exit(0);
  }
  console.warn("[setup-backend] .venv pip install failed:", (pip.stderr || "").slice(-400));
}

// Fallback: install into local backend/.pydeps via pip --target (works even without python3-venv!)
const pyDepsDir = path.join(rootDir, "backend", ".pydeps");
fs.mkdirSync(pyDepsDir, { recursive: true });
console.log("[setup-backend] Trying fallback `pip install --target backend/.pydeps`...");
const pipTarget = spawnSync(
  sysPy.cmd,
  ["-m", "pip", "install", "--no-cache-dir", "--upgrade", "--target", pyDepsDir, "-r", reqFile],
  { cwd: rootDir, encoding: "utf8" },
);

const targetCheck = spawnSync(sysPy.cmd, ["-c", "import fastapi, uvicorn, pydantic, httpx, dotenv"], {
  cwd: rootDir,
  env: { ...process.env, PYTHONPATH: pyDepsDir },
  stdio: "ignore",
});

if (pipTarget.status === 0 && targetCheck.status === 0) {
  console.log("[setup-backend] FastAPI backend installed cleanly into backend/.pydeps.");
  saveStatus({ python_found: true, python_version: sysPy.version, fastapi_ready: true, python_bin: sysPy.cmd, method: "pydeps_target", error: null });
  process.exit(0);
}

const errSummary = (pipTarget.stderr || mk.stderr || "pip_unavailable").trim().slice(-500);
console.warn("[setup-backend] Could not auto-install Python dependencies:", errSummary);
saveStatus({
  python_found: true,
  python_version: sysPy.version,
  fastapi_ready: false,
  python_bin: sysPy.cmd,
  method: "failed",
  error: errSummary,
});
process.exit(0);
