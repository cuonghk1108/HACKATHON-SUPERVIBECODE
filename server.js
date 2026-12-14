#!/usr/bin/env node
"use strict";
/**
 * Production CommonJS Entry Point for CashFlow Guard AI (Pure Node.js v24/v25 + node:sqlite).
 *
 * Compatible with Plesk / Tenten Phusion Passenger, LiteSpeed lsnode, DirectAdmin, cPanel, and VPS.
 * - Binds `http.createServer(...).listen(...)` synchronously at load so Passenger never times out.
 * - Self-heals missing `node_modules` (runs `npm install` using the exact sibling npm-cli of process.execPath)
 *   and missing `.next/BUILD_ID` automatically in the background while serving a friendly auto-refresh status page.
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
const nodeBinDir = path.dirname(process.execPath);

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

function buildChildEnv(extra = {}) {
  const sep = process.platform === "win32" ? ";" : ":";
  const curPath = process.env.PATH || "";
  return {
    ...process.env,
    PATH: curPath ? `${nodeBinDir}${sep}${curPath}` : nodeBinDir,
    NEXT_PUBLIC_API_BASE: "",
    NEXT_PUBLIC_USE_MOCKS: "false",
    NEXT_PUBLIC_USE_AI02: "true",
    NEXT_PUBLIC_SITE_URL: process.env.NEXT_PUBLIC_SITE_URL || "https://cashflowguardai.click",
    NEXT_TELEMETRY_DISABLED: "1",
    ...extra,
  };
}

function canResolveNext() {
  try {
    require.resolve("next", { paths: [rootDir, path.join(rootDir, "node_modules")] });
    return true;
  } catch {
    return false;
  }
}

function findNpmCli() {
  const candidates = [
    path.resolve(nodeBinDir, "..", "lib", "node_modules", "npm", "bin", "npm-cli.js"),
    path.resolve(nodeBinDir, "node_modules", "npm", "bin", "npm-cli.js"),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

function runCommandAsync(cmd, args, label, extraEnv = {}) {
  return new Promise((resolve, reject) => {
    writeBootLog("INFO", `Running ${label}: ${cmd} ${args.join(" ")}`);
    const p = spawn(cmd, args, {
      cwd: rootDir,
      stdio: "inherit",
      env: buildChildEnv(extraEnv),
    });
    p.on("error", reject);
    p.on("exit", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${label} exited with code ${code}`));
    });
  });
}

async function ensureDependenciesInstalled() {
  if (canResolveNext()) return false;
  writeBootLog("INFO", "Module 'next' missing in node_modules — running automatic npm install...");
  const npmCli = findNpmCli();
  if (npmCli) {
    await runCommandAsync(
      process.execPath,
      [npmCli, "install", "--include=dev", "--no-audit", "--no-fund"],
      "npm install",
      { NODE_ENV: "development" },
    );
  } else {
    const npmBin = path.join(nodeBinDir, process.platform === "win32" ? "npm.cmd" : "npm");
    const cmd = fs.existsSync(npmBin) ? npmBin : "npm";
    await runCommandAsync(cmd, ["install", "--include=dev", "--no-audit", "--no-fund"], "npm install", {
      NODE_ENV: "development",
    });
  }
  if (!canResolveNext()) {
    throw new Error("npm install finished but module 'next' is still not resolvable.");
  }
  return true;
}

async function ensureNextBuilt(forceRebuild = false) {
  const buildIdPath = path.join(rootDir, ".next", "BUILD_ID");
  if (!forceRebuild && fs.existsSync(buildIdPath)) return;
  const nextCli = path.join(rootDir, "node_modules", "next", "dist", "bin", "next");
  if (!fs.existsSync(nextCli)) {
    throw new Error("Next.js CLI missing after npm install.");
  }
  await runCommandAsync(process.execPath, [nextCli, "build"], "next build", { NODE_ENV: "production" });
}

let nextHandler = null;
let bootError = null;
let bootState = "initializing";

const readyPromise = (async () => {
  try {
    writeBootLog("INFO", `Booting CashFlow Guard AI (Node ${process.version} + node:sqlite, port=${webPort})...`);
    fs.mkdirSync(path.join(rootDir, "backend", "data"), { recursive: true });

    if (!canResolveNext()) {
      bootState = "installing";
      const installedFresh = await ensureDependenciesInstalled();
      bootState = "building";
      await ensureNextBuilt(installedFresh);
    } else if (!fs.existsSync(path.join(rootDir, ".next", "BUILD_ID"))) {
      bootState = "building";
      await ensureNextBuilt(false);
    }

    bootState = "preparing";
    const nextPath = require.resolve("next", { paths: [rootDir, path.join(rootDir, "node_modules")] });
    const next = require(nextPath);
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
        has_next_module: canResolveNext(),
        has_next_build: fs.existsSync(path.join(rootDir, ".next", "BUILD_ID")),
        error: bootError ? bootError.message : null,
      }),
    );
    return;
  }

  if (!nextHandler && !bootError) {
    if (bootState === "installing" || bootState === "building") {
      res.statusCode = 503;
      res.setHeader("Retry-After", "8");
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      const label =
        bootState === "installing"
          ? "Đang tự động cài đặt gói thư viện Node.js (npm install)..."
          : "Đang tự động biên dịch CashFlow Guard AI (next build)...";
      res.end(
        `<!doctype html><html lang="vi"><body style="font-family:sans-serif;padding:48px;text-align:center;color:#101828"><h2 style="color:#D71920">CashFlow Guard AI</h2><p>${label}</p><p style="color:#667085;font-size:14px">Trang sẽ tự tải lại sau 8 giây (chỉ chạy 1 lần sau khi đồng bộ).</p><script>setTimeout(()=>location.reload(),8000)</script></body></html>`,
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
