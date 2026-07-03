export function log(level: "info" | "warn" | "error", event: string, data: object = {}) {
  console.log(JSON.stringify({
    timestamp: new Date().toISOString(),
    level,
    event,
    ...data,
  }));
}
