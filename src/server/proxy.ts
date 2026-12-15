/**
 * Shared proxy helper for optional external Python FastAPI backend mode.
 */
import { NextResponse } from "next/server";
import { env } from "./db";

export function shouldProxyToExternalPython(): string | null {
  const mode = env("USE_PYTHON_BACKEND", "").toLowerCase();
  const extUrl = env("BACKEND_INTERNAL_URL", "").replace(/\/$/, "");
  if (mode === "false") return null;
  if (mode === "true" && extUrl) return extUrl;
  if (extUrl && !extUrl.includes("127.0.0.1") && !extUrl.includes("localhost")) {
    return extUrl;
  }
  return null;
}

const HOP_BY_HOP_HEADERS = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailers",
  "transfer-encoding",
  "upgrade",
  "content-encoding",
  "content-length",
]);

export async function proxyToBackend(req: Request, backendBase: string): Promise<NextResponse> {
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
  try {
    const upstream = await fetch(target, init);
    const resHeaders = new Headers();
    upstream.headers.forEach((value, key) => {
      if (!HOP_BY_HOP_HEADERS.has(key.toLowerCase())) {
        resHeaders.append(key, value);
      }
    });
    return new NextResponse(upstream.body, { status: upstream.status, headers: resHeaders });
  } catch {
    return NextResponse.json(
      { detail: "Không thể kết nối đến máy chủ API backend." },
      { status: 502, headers: { "Cache-Control": "no-store" } },
    );
  }
}
