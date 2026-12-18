export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { logLargeResponses } = await import("./lib/log-large-responses");
    logLargeResponses();
  }
}
