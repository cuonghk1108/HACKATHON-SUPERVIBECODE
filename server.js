#!/usr/bin/env node
"use strict";
/**
 * Production CommonJS Entry Point for CashFlow Guard AI (Root Next.js + FastAPI).
 *
 * Compatible with Phusion Passenger (Plesk/DirectAdmin/cPanel), LiteSpeed lsnode,
 * Node.js v20-v25 Hosting Panels, PM2, systemd, and Docker.
 * Binds `http.createServer(...).listen(...)` synchronously at load so Passenger never times out.
 */
if (typeof PhusionPassenger !== "undefined") {
  PhusionPassenger.configure({ autoInstall: false });
}

const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const net = require("node:net");
const path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");

const rootDir = __dirname;
const isWin = process.platform === "win32";
const logFile = path.join(rootDir, "panel-boot.log");

const webPort = typeof PhusionPassenger !== "undefined" ? "passenger" : process.env.PORT || 3000;
const backendPort = String(process.env.BACKEND_PORT || "8000");
const externalBackend = (process.env.BACKEND_INTERNAL_URL || "").trim();
const backendInternalUrl = externalBackend || `http://127.0.0.1:${backendPort}`;

process.env.NODE_ENV = process.env.NODE_ENV || "production";
process.env.BACKEND_INTERNAL_URL = backendInternalUrl;
process.env.NEXT_TELEMETRY_DISABLED = "1";

function writeBootLog(level, msg) {
  const line = `[${new Date().toISOString()}] [${level}] ${msg}\n`;
  if (level === "ERROR") console.error(line.trim());
  else console.log(line.trim());
  try {
    fs.appendFileSync(logFile, line);
  } catch {
    // ignore read-only fs
  }
}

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
      writeBootLog("INFO", "Initialized backend/.env from template.");
    }
  } catch (err) {
    writeBootLog("WARN", `Skipped backend/.env auto-init: ${err.message}`);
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
  const pyDepsDir = path.join(rootDir, "backend", ".pydeps");
  const extraPyPath = fs.existsSync(pyDepsDir)
    ? [pyDepsDir, process.env.PYTHONPATH || ""].filter(Boolean).join(path.delimiter)
    : process.env.PYTHONPATH || "";
  const candidates = isWin
    ? [path.join(rootDir, ".venv", "Scripts", "python.exe"), "python"]
    : [path.join(rootDir, ".venv", "bin", "python"), "python3", "python3.12", "python3.11", "python"];

  for (const cmd of candidates) {
    if (cmd.includes(path.sep) && !fs.existsSync(cmd)) continue;
    try {
      const chk = spawnSync(cmd, ["-c", "import fastapi, uvicorn"], {
        cwd: rootDir,
        env: { ...process.env, PYTHONPATH: extraPyPath },
        stdio: "ignore",
      });
      if (chk.status === 0) return { cmd, pythonPath: extraPyPath };
    } catch {
      // continue
    }
  }
  return null;
}

function runAsyncBuild(nextCli) {
  return new Promise((resolve, reject) => {
    writeBootLog("INFO", ".next build missing — running automatic Next.js production build...");
    const p = spawn(process.execPath, [nextCli, "build"], {
      cwd: rootDir,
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
    p.on("error", reject);
    p.on("exit", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`Next.js build exited with code ${code}`));
    });
  });
}

let backendProc = null;

async function startBackendIfAvailable() {
  if (externalBackend) return;
  const up = await isPortListening(backendPort);
  if (up) {
    writeBootLog("INFO", `Reusing already-running FastAPI backend on 127.0.0.1:${backendPort}.`);
    return;
  }
  const pyInfo = findPythonExecutable();
  if (!pyInfo) {
    writeBootLog(
      "WARN",
      "FastAPI Python runtime not found locally. UI will serve; install backend/requirements.txt or set BACKEND_INTERNAL_URL for API routes.",
    );
    return;
  }
  writeBootLog("INFO", `Starting FastAPI backend on 127.0.0.1:${backendPort} (${pyInfo.cmd})...`);
  backendProc = spawn(
    pyInfo.cmd,
    ["-m", "uvicorn", "backend.app.main:app", "--host", "127.0.0.1", "--port", backendPort],
    {
      cwd: rootDir,
      stdio: "inherit",
      env: {
        ...process.env,
        PYTHONPATH: pyInfo.pythonPath,
        CASHFLOW_DB_PATH: process.env.CASHFLOW_DB_PATH || "backend/data/cashflow-prod.sqlite3",
        CASHFLOW_INIT: process.env.CASHFLOW_INIT || "demo",
        AI02_MODE: process.env.AI02_MODE || "local",
      },
    },
  );
  backendProc.on("exit", (code) => {
    writeBootLog("WARN", `FastAPI backend exited with code ${code}`);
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

let nextHandler = null;
let bootError = null;
let bootState = "initializing";

const readyPromise = (async () => {
  try {
    writeBootLog("INFO", `Booting CashFlow Guard AI on Node ${process.version} (port=${webPort})...`);
    ensureBackendBootstrapFiles();

    const buildIdPath = path.join(rootDir, ".next", "BUILD_ID");
    if (!fs.existsSync(buildIdPath)) {
      bootState = "building";
      const nextCli = path.join(rootDir, "node_modules", "next", "dist", "bin", "next");
      if (!fs.existsSync(nextCli)) {
        throw new Error("Next.js package not found in node_modules. Run `npm install` first.");
      }
      await runAsyncBuild(nextCli);
    }

    bootState = "preparing";
    startBackendIfAvailable().catch((err) => writeBootLog("WARN", `Backend start skipped: ${err.message}`));

    const next = require("next");
    const app = next({ dev: false, dir: rootDir });
    const handle = app.getRequestHandler();
    await app.prepare();

    nextHandler = handle;
    bootState = "ready";
    writeBootLog("INFO", `Next.js ready at root (API -> ${backendInternalUrl}).`);
  } catch (err) {
    bootError = err;
    bootState = "error";
    writeBootLog("ERROR", `Bootstrap failed: ${err && err.stack ? err.stack : String(err)}`);
  }
})();

const server = http.createServer(async (req, res) => {
  if (req.url === "/_panel_health") {
    res.statusCode = bootState === "error" ? 500 : 200;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.end(
      JSON.stringify({
        status: bootState,
        node: process.version,
        has_next_build: fs.existsSync(path.join(rootDir, ".next", "BUILD_ID")),
        error: bootError ? bootError.message : null,
      }),
    );
    return;
  }

  if (!nextHandler && !bootError) {
    if (bootState === "building") {
      res.statusCode = 503;
      res.setHeader("Retry-After", "8");
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.end(
        "<!doctype html><html><body style='font-family:sans-serif;padding:40px;text-align:center'><h2>CashFlow Guard AI đang hoàn tất build lần đầu...</h2><p>Vui lòng tải lại trang sau 10 giây.</p><script>setTimeout(()=>location.reload(),8000)</script></body></html>",
      );
      return;
    }
    await readyPromise;
  }

  if (bootError || !nextHandler) {
    res.statusCode = 500;
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.end(`CashFlow Guard AI startup error: ${bootError ? bootError.message : "Handler unavailable"}`);
    return;
  }

  try {
    await nextHandler(req, res);
  } catch (err) {
    writeBootLog("ERROR", `Request error on ${req.url}: ${err && err.stack ? err.stack : String(err)}`);
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader("Content-Type", "text/plain; charset=utf-8");
      res.end("Internal Server Error");
    }
  }
});

server.listen(webPort, () => {
  writeBootLog("INFO", `HTTP server listening on ${webPort}`);
});

module.exports = server;
