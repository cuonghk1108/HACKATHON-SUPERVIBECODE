import { NextResponse } from "next/server";
import { handleVietQrTokenGenerate, handleVietQrTransactionSync } from "@/server/auth-vietqr";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request, context: { params: Promise<{ path: string[] }> }) {
  const { path: segs = [] } = await context.params;
  const sub = segs.join("/");
  if (sub === "token_generate") return handleVietQrTokenGenerate(req);
  if (sub === "transaction-sync") return handleVietQrTransactionSync(req);
  return NextResponse.json({ error: true, errorReason: "NOT_FOUND", toastMessage: "Unknown VQR endpoint", object: null }, { status: 404 });
}
