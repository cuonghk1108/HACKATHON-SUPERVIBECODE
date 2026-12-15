import { handleVietQrTransactionSync } from "@/server/auth-vietqr";
import { proxyToBackend, shouldProxyToExternalPython } from "@/server/proxy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const external = shouldProxyToExternalPython();
  if (external) return proxyToBackend(req, external);
  return handleVietQrTransactionSync(req);
}
