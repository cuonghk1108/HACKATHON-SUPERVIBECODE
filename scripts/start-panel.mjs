#!/usr/bin/env node
/**
 * Hosting Panel Runtime Launcher for CashFlow Guard AI (Node.js 20–25 + FastAPI).
 * Starts BOTH FastAPI backend (127.0.0.1:8000) and Next.js frontend ($PORT or 3000)
 * under one supervised Node.js process (zero DEP0190 shell warnings on Node 24/25).
 */
import crypto from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import net from "node:net";
import { spawn, spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const frontendDir = path.join(rootDir, "frontend");
const isWin = process.platform === "win32";

const webPort = String(process.env.PORT || "3000");
const backendPort = String(process.env.BACKEND_PORT || "8000");
const externalBackend = (process.env.BACKEND_INTERNAL_URL || "").trim();
const backendInternalUrl = externalBackend || `http://127.0.0.1:${backendPort}`;

function ensureBackendBootstrapFiles() {
  mkdirSync(path.join(rootDir, "backend", "data"), { recursive: true });
  const envPath = path.join(rootDir, "backend", ".env");
  if (!existsSync(envPath)) {
    const examplePath = path.join(rootDir, "backend", ".env.example");
    let content = existsSync(examplePath) ? readFileSync(examplePath, "utf8") : "";
    const gen = (n) => crypto.randomBytes(n).toString("base64url");
    content = content
      .replace(/^SESSION_SECRET=$/m, `SESSION_SECRET=${gen(36)}`)
      .replace(/^JWT_SECRET=$/m, `JWT_SECRET=${gen(36)}`)
      .replace(/^VIETQR_CALLBACK_USERNAME=$/m, "VIETQR_CALLBACK_USERNAME=vqr_cb_cashflowguard")
      .replace(/^VIETQR_CALLBACK_PASSWORD=$/m, `VIETQR_CALLBACK_PASSWORD=${gen(20)}`);
    writeFileSync(envPath, content, { mode: 0o600 });
    console.log("[start-panel] Initialized backend/.env from template with generated runtime secrets.");
  }
}

function isPortListening(port, host = "127.0.0.1") {
  return new Promise((resolve) => {
    const sock = net.createConnection({ port: Number(port), host });
    sock.setTimeout(600);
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

function findPythonExecutable() {
  const candidates = isWin
    ? [path.join(rootDir, ".venv", "Scripts", "python.exe"), "python"]
    : [path.join(rootDir, ".venv", "bin", "python"), "python3", "python"];

  for (const cmd of candidates) {
    if (cmd.includes(path.sep) && !existsSync(cmd)) continue;
    const chk = spawnSync(cmd, ["-c", "import fastapi, uvicorn"], {
      cwd: rootDir,
      stdio: "ignore",
    });
    if (chk.status === 0) return cmd;
  }
  return null;
}

async function main() {
  ensureBackendBootstrapFiles();

  const children = [];
  let shuttingDown = false;

  const shutdown = (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[start-panel] Received ${signal}, stopping services...`);
    for (const child of children) {
      try {
        child.kill("SIGTERM");
      } catch {
        // ignore
      }
    }
    setTimeout(() => process.exit(0), 1500).unref();
  };

  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));

  // 1. Start FastAPI backend locally unless external BACKEND_INTERNAL_URL is set or port is already up
  if (!externalBackend) {
    const alreadyUp = await isPortListening(backendPort);
    if (!alreadyUp) {
      const pyExe = findPythonExecutable();
      if (pyExe) {
        console.log(`[start-panel] Starting FastAPI backend on 127.0.0.1:${backendPort} using ${pyExe}...`);
        const apiProc = spawn(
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
        children.push(apiProc);
        apiProc.on("exit", (code) => {
          if (!shuttingDown) {
            console.error(`[start-panel] FastAPI backend exited unexpectedly with code ${code}`);
          }
        });
      } else {
        console.warn(
          "[start-panel] Python with fastapi/uvicorn not found. Install backend/requirements.txt on the VPS or set BACKEND_INTERNAL_URL.",
        );
      }
    } else {
      console.log(`[start-panel] Reusing already-running backend on 127.0.0.1:${backendPort}.`);
    }
  }

  // 2. Start Next.js production server bound to 0.0.0.0:$PORT using process.execPath directly
  const nextCli = findNextCli();
  if (!nextCli) {
    console.error("[start-panel] Could not locate Next.js CLI. Run `npm install && npm run build` first.");
    process.exit(1);
  }

  console.log(
    `[start-panel] Starting Next.js on 0.0.0.0:${webPort} (Node ${process.version}, proxy -> ${backendInternalUrl})...`,
  );
  const webProc = spawn(process.execPath, [nextCli, "start", "-H", "0.0.0.0", "-p", webPort], {
    cwd: frontendDir,
    stdio: "inherit",
    env: {
      ...process.env,
      NODE_ENV: "production",
      PORT: webPort,
      BACKEND_INTERNAL_URL: backendInternalUrl,
      NEXT_TELEMETRY_DISABLED: "1",
    },
  });
  children.push(webProc);

  webProc.on("exit", (code) => {
    if (!shuttingDown) {
      shutdown("web-exit");
      process.exit(code || 1);
    }
  });
}

main().catch((err) => {
  console.error("[start-panel] Fatal error:", err);
  process.exit(1);
});
