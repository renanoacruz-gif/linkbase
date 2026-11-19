export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs" && process.env.INPROCESS_WORKER !== "false" && process.env.DATABASE_URL) {
    const { startWorker } = await import("./server/worker");
    startWorker();
  }
}
