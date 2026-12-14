/**
 * Unified Next.js API Router (`/api/*`).
 *
 * - Runs natively on Node.js v24/v25 (`node:sqlite`) with zero Python dependency on Node hosting panels.
 * - Optionally proxies to an external FastAPI server if `USE_PYTHON_BACKEND=true` or an external `BACKEND_INTERNAL_URL` is set.
 */
import { NextResponse } from "next/server";
import { env, recordMetric } from "@/server/db";
import { handleAuthAndVietQrRoute } from "@/server/auth-vietqr";
import { handleCashflowAndOpsRoute } from "@/server/cashflow";
import { handleSuperAdminRoute } from "@/server/superadmin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function shouldProxyToExternalPython(): string | null {
  const mode = env("USE_PYTHON_BACKEND", "").toLowerCase();
  const extUrl = env("BACKEND_INTERNAL_URL", "").replace(/\/$/, "");
  if (mode === "false") return null;
  if (mode === "true" && extUrl) return extUrl;
  if (extUrl && !extUrl.includes("127.0.0.1") && !extUrl.includes("localhost")) {
    return extUrl;
  }
  return null;
}

async function proxyToBackend(req: Request, backendBase: string): Promise<NextResponse> {
  const url = new URL(req.url);
  const target = `${backendBase}${url.pathname}${url.search}`;
  const headers = new Headers(req.headers);
  headers.delete("host");
  const init: RequestInit = {
    method: req.method,
    headers,
    redirect: "manual",
  };
  if (req.method !== "GET" && req.method !== "HEAD") {
    init.body = await req.arrayBuffer();
  }
  const upstream = await fetch(target, init);
  const resHeaders = new Headers(upstream.headers);
  return new NextResponse(upstream.body, { status: upstream.status, headers: resHeaders });
}

async function dispatch(req: Request, context: { params: Promise<{ path: string[] }> }): Promise<NextResponse> {
  const t0 = performance.now();
  try {
    const external = shouldProxyToExternalPython();
    if (external) {
      const proxied = await proxyToBackend(req, external);
      recordMetric(proxied.status, performance.now() - t0);
      return proxied;
    }

    const { path: segments = [] } = await context.params;
    let res: NextResponse | null = null;

    if (segments[0] === "superadmin") {
      res = await handleSuperAdminRoute(req, segments.slice(1));
    }
    if (!res) {
      res = await handleAuthAndVietQrRoute(req, segments);
    }
    if (!res) {
      res = await handleCashflowAndOpsRoute(req, segments);
    }
    if (!res) {
      res = NextResponse.json(
        { detail: `Không tìm thấy API endpoint ${req.method} /api/${segments.join("/")}` },
        { status: 404, headers: { "Cache-Control": "no-store" } },
      );
    }
    recordMetric(res.status, performance.now() - t0);
    return res;
  } catch (err) {
    console.error("[api-router] Unhandled error:", err);
    recordMetric(500, performance.now() - t0);
    return NextResponse.json(
      { detail: err instanceof Error ? err.message : "Lỗi xử lý máy chủ nội bộ." },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}

export const GET = dispatch;
export const POST = dispatch;
export const PUT = dispatch;
export const PATCH = dispatch;
export const DELETE = dispatch;
export const OPTIONS = dispatch;
