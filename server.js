#!/usr/bin/env node
"use strict";
/**
 * Production CommonJS Entry Point for CashFlow Guard AI (Pure Node.js v24/v25 + node:sqlite).
 *
 * Compatible with Phusion Passenger (Plesk/DirectAdmin/cPanel), LiteSpeed lsnode,
 * Node.js Hosting Panels, PM2, systemd, and Docker.
 * Binds `http.createServer(...).listen(...)` synchronously at load so Passenger never times out.
 */
if (typeof PhusionPassenger !== "undefined") {
  PhusionPassenger.configure({ autoInstall: false });
}

const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { spawn } = require("node:child_process");

const rootDir = __dirname;
const logFile = path.join(rootDir, "panel-boot.log");
const webPort = typeof PhusionPassenger !== "undefined" ? "passenger" : process.env.PORT || 3000;

process.env.NODE_ENV = process.env.NODE_ENV || "production";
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

function runAsyncBuild(nextCli) {
  return new Promise((resolve, reject) => {
    writeBootLog("INFO", ".next build missing — running automatic Next.js production build...");
    const p = spawn(process.execPath, [nextCli, "build"], {
      cwd: rootDir,
      stdio: "inherit",
      env: {
        ...process.env,
        NEXT_PUBLIC_API_BASE: "",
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

let nextHandler = null;
let bootError = null;
let bootState = "initializing";

const readyPromise = (async () => {
  try {
    writeBootLog("INFO", `Booting CashFlow Guard AI (pure Node.js ${process.version} + node:sqlite, port=${webPort})...`);
    fs.mkdirSync(path.join(rootDir, "backend", "data"), { recursive: true });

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
    const next = require("next");
    const app = next({ dev: false, dir: rootDir });
    const handle = app.getRequestHandler();
    await app.prepare();

    nextHandler = handle;
    bootState = "ready";
    writeBootLog("INFO", "Next.js + native Node.js SQLite API engine ready.");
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
        engine: "node_sqlite_native",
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
