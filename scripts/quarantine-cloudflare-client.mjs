import { createHmac } from "node:crypto";

export function createCloudflareQuarantineSync({
  endpoint = "https://roboscopia.com/_internal/quarantine",
  secret,
  fetchImpl = fetch,
  now = () => Date.now(),
} = {}) {
  if (typeof endpoint !== "string" || !endpoint.startsWith("https://")) {
    throw new TypeError("a secure HTTPS quarantine endpoint is required");
  }
  if (typeof secret !== "string" || secret.length < 32) {
    throw new TypeError("quarantine ingest secret must contain at least 32 characters");
  }
  if (typeof fetchImpl !== "function" || typeof now !== "function") {
    throw new TypeError("fetchImpl and now must be functions");
  }
  return async function syncQuarantineItem(item) {
    if (!item || typeof item.candidateId !== "string" || typeof item.decisionId !== "string") {
      throw new TypeError("a quarantine item with candidateId and decisionId is required");
    }
    const body = JSON.stringify({ item });
    const timestamp = String(Math.floor(now() / 1000));
    const signature = createHmac("sha256", secret).update(timestamp + "." + body).digest("hex");
    const response = await fetchImpl(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Roboscopia-Timestamp": timestamp,
        "X-Roboscopia-Signature": signature,
      },
      body,
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || result.ok !== true) {
      throw new Error(typeof result.code === "string" ? result.code : "REMOTE_QUARANTINE_SYNC_FAILED");
    }
    return { synced: true, duplicate: result.duplicate === true };
  };
}
