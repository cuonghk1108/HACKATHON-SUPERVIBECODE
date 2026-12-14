import { handleVietQrTransactionSync } from "@/server/auth-vietqr";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  return handleVietQrTransactionSync(req);
}
