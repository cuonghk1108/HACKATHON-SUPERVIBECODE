/**
 * Node.js-only co-located FastAPI backend supervisor.
 * Imported lazily from `src/instrumentation.ts` strictly when `NEXT_RUNTIME === "nodejs"`.
 */
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";

export async function ensureLocalBackendRunning() {
  if (process.env.NEXT_PHASE === "phase-production-build") {
    return;
  }

  const configuredUrl = (process.env.BACKEND_INTERNAL_URL || "").trim();
  if (configuredUrl && !configuredUrl.includes("127.0.0.1") && !configuredUrl.includes("localhost")) {
    return;
  }

  const g = globalThis as unknown as { __cfgFastApiStarted?: boolean };
  if (g.__cfgFastApiStarted) {
    return;
  }
  g.__cfgFastApiStarted = true;

  const rootDir = process.cwd();
  const backendPort = String(process.env.BACKEND_PORT || "8000");
  const isWin = process.platform === "win32";

  const isListening = await new Promise<boolean>((resolve) => {
    const sock = net.createConnection({ port: Number(backendPort), host: "127.0.0.1" });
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

  if (isListening) {
    return;
  }

  const pyDepsDir = path.join(rootDir, "backend", ".pydeps");
  const venvPy = path.join(rootDir, ".venv", isWin ? "Scripts" : "bin", isWin ? "python.exe" : "python");
  const candidates = isWin ? [venvPy, "python", "python3"] : [venvPy, "python3", "python3.12", "python3.11", "python"];

  const getPyPath = () =>
    fs.existsSync(/*turbopackIgnore: true*/ pyDepsDir)
      ? [pyDepsDir, process.env.PYTHONPATH || ""].filter(Boolean).join(path.delimiter)
      : process.env.PYTHONPATH || "";

  const detectReadyPython = (): { cmd: string; pyPath: string } | null => {
    const pyPath = getPyPath();
    for (const cmd of candidates) {
      if (cmd.includes(path.sep) && !fs.existsSync(/*turbopackIgnore: true*/ cmd)) continue;
      try {
        const chk = spawnSync(/*turbopackIgnore: true*/ cmd, ["-c", "import fastapi, uvicorn"], {
          cwd: rootDir,
          env: { ...process.env, PYTHONPATH: pyPath },
          stdio: "ignore",
        });
        if (chk.status === 0) return { cmd, pyPath };
      } catch {
        // try next
      }
    }
    return null;
  };

  const spawnFastApi = (pyBin: string, pyPath: string) => {
    try {
      fs.mkdirSync(path.join(rootDir, "backend", "data"), { recursive: true });
      console.log(`[instrumentation] Starting FastAPI backend on 127.0.0.1:${backendPort} (${pyBin})...`);
      const child = spawn(
        /*turbopackIgnore: true*/ pyBin,
        ["-m", "uvicorn", "backend.app.main:app", "--host", "127.0.0.1", "--port", backendPort],
        {
          cwd: rootDir,
          stdio: "inherit",
          env: {
            ...process.env,
            PYTHONPATH: pyPath,
            CASHFLOW_DB_PATH: process.env.CASHFLOW_DB_PATH || "backend/data/cashflow-prod.sqlite3",
            CASHFLOW_INIT: process.env.CASHFLOW_INIT || "demo",
            AI02_MODE: process.env.AI02_MODE || "local",
          },
        },
      );
      child.on("exit", (code) => {
        console.warn(`[instrumentation] FastAPI backend exited with code ${code}`);
        g.__cfgFastApiStarted = false;
      });
    } catch (err) {
      console.error("[instrumentation] Failed to spawn FastAPI backend:", err);
      g.__cfgFastApiStarted = false;
    }
  };

  const ready = detectReadyPython();
  if (ready) {
    spawnFastApi(ready.cmd, ready.pyPath);
    return;
  }

  const setupScript = path.join(rootDir, "scripts", "setup-backend.cjs");
  if (fs.existsSync(/*turbopackIgnore: true*/ setupScript)) {
    console.log("[instrumentation] FastAPI runtime missing — running setup-backend.cjs in background...");
    const setupProc = spawn(process.execPath, [/*turbopackIgnore: true*/ setupScript], {
      cwd: rootDir,
      stdio: "inherit",
    });
    setupProc.on("exit", () => {
      const retry = detectReadyPython();
      if (retry) {
        spawnFastApi(retry.cmd, retry.pyPath);
      } else {
        g.__cfgFastApiStarted = false;
      }
    });
  } else {
    g.__cfgFastApiStarted = false;
  }
}
