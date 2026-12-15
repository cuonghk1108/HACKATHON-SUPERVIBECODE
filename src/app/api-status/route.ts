import { NextResponse } from "next/server";
import { getDb } from "@/server/db";
import { getPublicGoogleStatus, getPublicVietQrCallbackStatus } from "@/server/auth-vietqr";
import { shouldProxyToExternalPython } from "@/server/proxy";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  const external = shouldProxyToExternalPython();
  if (external) {
    try {
      const r = await fetch(`${external}/api/healthz`, { cache: "no-store" });
      return NextResponse.json(
        {
          frontend: "ok",
          engine: "fastapi_proxy",
          node_version: process.version,
          platform: process.platform,
          backend_reachable: r.ok,
        },
        { status: r.ok ? 200 : 502, headers: { "Cache-Control": "no-store" } },
      );
    } catch {
      return NextResponse.json(
        {
          frontend: "ok",
          engine: "fastapi_proxy",
          node_version: process.version,
          platform: process.platform,
          backend_reachable: false,
        },
        { status: 502, headers: { "Cache-Control": "no-store" } },
      );
    }
  }
  try {
    const db = getDb();
    const userCount = (db.prepare("SELECT COUNT(*) AS c FROM users").get() as { c: number }).c;
    const saCount = (db.prepare("SELECT COUNT(*) AS c FROM users WHERE role='super_admin' AND status='active'").get() as { c: number }).c;
    const google = getPublicGoogleStatus();
    const vietqr = getPublicVietQrCallbackStatus();
    return NextResponse.json(
      {
        frontend: "ok",
        engine: "node_sqlite_native",
        node_version: process.version,
        platform: process.platform,
        backend_reachable: true,
        users_count: Number(userCount),
        superadmin_count: Number(saCount),
        google_oauth_configured: google.configured,
        vietqr_callback_configured: vietqr.callback_configured,
      },
      { status: 200, headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return NextResponse.json(
      {
        frontend: "ok",
        engine: "node_sqlite_native",
        node_version: process.version,
        platform: process.platform,
        backend_reachable: false,
      },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}
