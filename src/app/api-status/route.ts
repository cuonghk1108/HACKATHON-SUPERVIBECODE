import fs from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  const backendBase = (process.env.BACKEND_INTERNAL_URL || "http://127.0.0.1:8000").replace(/\/$/, "");
  const statusFile = path.join(process.cwd(), "backend", "data", ".backend-setup-status.json");

  let setupStatus: Record<string, unknown> | null = null;
  try {
    if (fs.existsSync(statusFile)) {
      setupStatus = JSON.parse(fs.readFileSync(statusFile, "utf8"));
    }
  } catch {
    setupStatus = null;
  }

  let backendReachable = false;
  let backendStatus: number | null = null;
  let backendError: string | null = null;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    const res = await fetch(`${backendBase}/api/healthz`, {
      cache: "no-store",
      signal: controller.signal,
    });
    clearTimeout(timer);
    backendStatus = res.status;
    backendReachable = res.ok;
  } catch (err) {
    backendError = err instanceof Error ? err.message : String(err);
  }

  return NextResponse.json(
    {
      frontend: "ok",
      node_version: process.version,
      platform: process.platform,
      backend_target: backendBase.includes("127.0.0.1") || backendBase.includes("localhost") ? "local:8000" : "external",
      backend_reachable: backendReachable,
      backend_http_status: backendStatus,
      backend_error: backendError,
      backend_setup: setupStatus,
    },
    {
      status: backendReachable ? 200 : 503,
      headers: { "Cache-Control": "no-store" },
    },
  );
}
