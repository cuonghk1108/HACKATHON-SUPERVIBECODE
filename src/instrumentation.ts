/**
 * Next.js 16 Server Instrumentation Hook.
 * Lazily loads the Node.js FastAPI supervisor only in the Node.js runtime (zero Edge warnings).
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { ensureLocalBackendRunning } = await import("./lib/backend-supervisor");
    await ensureLocalBackendRunning();
  }
}
