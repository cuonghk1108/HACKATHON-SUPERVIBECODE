#!/usr/bin/env node
"use strict";
/**
 * Production CommonJS Entry Point for CashFlow Guard AI.
 *
 * Compatible with:
 * - cPanel / DirectAdmin / CloudLinux Phusion Passenger
 * - LiteSpeed / OpenLiteSpeed lsnode (Apache/LiteSpeed Node.js Hosting Panels)
 * - PM2, systemd, Docker, and standard Node.js v20–v25 VPS runtimes
 *
 * Runs Next.js in-process via `http.createServer(...).listen(port)` so Passenger/lsnode
 * can intercept the HTTP listener socket directly (preventing Apache/LiteSpeed HTTP 500),
 * while also supervising the FastAPI backend on 127.0.0.1:8000 when Python is available.
 */
const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const net = require("node:net");
const path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");

const rootDir = __dirname;
const frontendDir = path.join(rootDir, "frontend");
const isWin = process.platform === "win32";

const webPort = process.env.PORT || 3000;
const backendPort = String(process.env.BACKEND_PORT || "8000");
const externalBackend = (process.env.BACKEND_INTERNAL_URL || "").trim();
const backendInternalUrl = externalBackend || `http://127.0.0.1:${backendPort}`;

process.env.NODE_ENV = process.env.NODE_ENV || "production";
process.env.BACKEND_INTERNAL_URL = backendInternalUrl;
process.env.NEXT_TELEMETRY_DISABLED = "1";

function ensureBackendBootstrapFiles() {
  try {
    fs.mkdirSync(path.join(rootDir, "backend", "data"), { recursive: true });
    const envPath = path.join(rootDir, "backend", ".env");
    if (!fs.existsSync(envPath)) {
      const examplePath = path.join(rootDir, "backend", ".env.example");
      let content = fs.existsSync(examplePath) ? fs.readFileSync(examplePath, "utf8") : "";
      const gen = (n) => crypto.randomBytes(n).toString("base64url");
      content = content
        .replace(/^SESSION_SECRET=$/m, `SESSION_SECRET=${gen(36)}`)
        .replace(/^JWT_SECRET=$/m, `JWT_SECRET=${gen(36)}`)
        .replace(/^VIETQR_CALLBACK_USERNAME=$/m, "VIETQR_CALLBACK_USERNAME=vqr_cb_cashflowguard")
        .replace(/^VIETQR_CALLBACK_PASSWORD=$/m, `VIETQR_CALLBACK_PASSWORD=${gen(20)}`);
      fs.writeFileSync(envPath, content, { mode: 0o600 });
      console.log("[server] Initialized backend/.env from template.");
    }
  } catch (err) {
    console.warn("[server] Skipped backend/.env auto-init:", err.message);
  }
}

function isPortListening(port, host = "127.0.0.1") {
  return new Promise((resolve) => {
    const sock = net.createConnection({ port: Number(port), host });
    sock.setTimeout(500);
    sock.on("connect", () => {
      sock.destroy();
      resolve(true);
    });
    sock.on("error", () => resolve(false));
    sock.on("timeout", () => {
      sock.destroy();
      resolve(false);
    });
  });
}

function findPythonExecutable() {
  const candidates = isWin
    ? [path.join(rootDir, ".venv", "Scripts", "python.exe"), "python"]
    : [path.join(rootDir, ".venv", "bin", "python"), "python3", "python"];

  for (const cmd of candidates) {
    if (cmd.includes(path.sep) && !fs.existsSync(cmd)) continue;
    try {
      const chk = spawnSync(cmd, ["-c", "import fastapi, uvicorn"], {
        cwd: rootDir,
        stdio: "ignore",
      });
      if (chk.status === 0) return cmd;
    } catch {
      // try next candidate
    }
  }
  return null;
}

function resolveNextModule() {
  const nextPath = require.resolve("next", { paths: [rootDir, frontendDir] });
  return require(nextPath);
}

function findNextCli() {
  const candidates = [
    path.join(rootDir, "node_modules", "next", "dist", "bin", "next"),
    path.join(frontendDir, "node_modules", "next", "dist", "bin", "next"),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

function ensureFrontendBuilt() {
  const buildIdPath = path.join(frontendDir, ".next", "BUILD_ID");
  if (fs.existsSync(buildIdPath)) return;
  const nextCli = findNextCli();
  if (!nextCli) {
    throw new Error("Next.js CLI not found. Run `npm install && npm run build` first.");
  }
  console.log("[server] frontend/.next missing — running automatic production build...");
  const res = spawnSync(process.execPath, [nextCli, "build"], {
    cwd: frontendDir,
    stdio: "inherit",
    env: {
      ...process.env,
      NEXT_PUBLIC_API_BASE: process.env.NEXT_PUBLIC_API_BASE ?? "",
      NEXT_PUBLIC_USE_MOCKS: "false",
      NEXT_PUBLIC_USE_AI02: "true",
      NEXT_PUBLIC_SITE_URL: process.env.NEXT_PUBLIC_SITE_URL || "https://cashflowguardai.click",
      NEXT_TELEMETRY_DISABLED: "1",
    },
  });
  if (res.status !== 0) {
    throw new Error(`Automatic Next.js build failed with exit code ${res.status}`);
  }
}

let backendProc = null;

async function startBackendIfAvailable() {
  if (externalBackend) return;
  const up = await isPortListening(backendPort);
  if (up) {
    console.log(`[server] Reusing already-running FastAPI backend on 127.0.0.1:${backendPort}.`);
    return;
  }
  const pyExe = findPythonExecutable();
  if (!pyExe) {
    console.warn(
      "[server] FastAPI Python runtime not found locally. UI will still serve; set BACKEND_INTERNAL_URL or install backend/requirements.txt for API routes.",
    );
    return;
  }
  console.log(`[server] Starting FastAPI backend on 127.0.0.1:${backendPort} (${pyExe})...`);
  backendProc = spawn(
    pyExe,
    ["-m", "uvicorn", "backend.app.main:app", "--host", "127.0.0.1", "--port", backendPort],
    {
      cwd: rootDir,
      stdio: "inherit",
      env: {
        ...process.env,
        CASHFLOW_DB_PATH: process.env.CASHFLOW_DB_PATH || "backend/data/cashflow-prod.sqlite3",
        CASHFLOW_INIT: process.env.CASHFLOW_INIT || "demo",
        AI02_MODE: process.env.AI02_MODE || "local",
      },
    },
  );
  backendProc.on("exit", (code) => {
    console.warn(`[server] FastAPI backend exited with code ${code}`);
    backendProc = null;
  });
}

function cleanup() {
  if (backendProc) {
    try {
      backendProc.kill("SIGTERM");
    } catch {
      // ignore
    }
    backendProc = null;
  }
}

process.on("SIGTERM", () => {
  cleanup();
  process.exit(0);
});
process.on("SIGINT", () => {
  cleanup();
  process.exit(0);
});

async function bootstrap() {
  ensureBackendBootstrapFiles();
  ensureFrontendBuilt();
  await startBackendIfAvailable();

  const next = resolveNextModule();
  const app = next({
    dev: false,
    dir: frontendDir,
  });
  const handle = app.getRequestHandler();

  await app.prepare();

  const server = http.createServer((req, res) => {
    Promise.resolve(handle(req, res)).catch((err) => {
      console.error("[server] Request error:", err);
      if (!res.headersSent) {
        res.statusCode = 500;
        res.setHeader("Content-Type", "text/plain; charset=utf-8");
        res.end("Internal Server Error");
      }
    });
  });

  // Single-argument listen(port) is required for Phusion Passenger & LiteSpeed lsnode socket hooking
  server.listen(webPort, () => {
    console.log(
      `[server] CashFlow Guard AI listening on port ${webPort} (Node ${process.version}, API -> ${backendInternalUrl})`,
    );
  });

  return server;
}

const serverPromise = bootstrap().catch((err) => {
  console.error("[server] Fatal startup error:", err);
  process.exit(1);
});

module.exports = serverPromise;
