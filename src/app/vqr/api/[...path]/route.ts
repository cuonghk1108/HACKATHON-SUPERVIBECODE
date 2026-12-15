import { NextResponse } from "next/server";
import { handleVietQrTokenGenerate, handleVietQrTransactionSync } from "@/server/auth-vietqr";
import { proxyToBackend, shouldProxyToExternalPython } from "@/server/proxy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request, context: { params: Promise<{ path: string[] }> }) {
  const external = shouldProxyToExternalPython();
  if (external) return proxyToBackend(req, external);
  const { path: segs = [] } = await context.params;
  const sub = segs.join("/");
  if (sub === "token_generate") return handleVietQrTokenGenerate(req);
  if (sub === "transaction-sync") return handleVietQrTransactionSync(req);
  return NextResponse.json({ error: true, errorReason: "NOT_FOUND", toastMessage: "Unknown VQR endpoint", object: null }, { status: 404 });
}
