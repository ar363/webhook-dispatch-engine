import { mysql, redis } from "../db/client";
import { checkRateLimit } from "../ratelimit/tokenBucket";
import { ack, fail } from "../queue/jobQueue";
import type { DeliveryJob } from "../queue/jobQueue";
import { log } from "../lib/logger";

export const MAX_RETRIES = 5;

interface SubscriberInfo {
  endpoint_url: string;
  secret: string | null;
  rate_limit_per_min: number;
  payload: unknown;
}

async function computeHmac(payload: string, secret: string): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(payload));
  return btoa(String.fromCharCode(...new Uint8Array(signature)));
}

export async function deliverJob(job: DeliveryJob): Promise<void> {
  try {
    const [info] = await mysql<SubscriberInfo[]>`
      SELECT s.endpoint_url, s.secret, s.rate_limit_per_min, e.payload
      FROM subscriptions s
      JOIN events e ON e.id = ${job.event_id}
      WHERE s.id = ${job.subscription_id}
    `;

    if (!info) {
      await handleFailure(job, "unknown", "Subscription or event not found");
      return;
    }

    const limited = await checkRateLimit(redis, job.subscription_id, info.rate_limit_per_min);
    if (!limited) {
      log("warn", "rate_limit.hit", { subscription_id: job.subscription_id, endpoint_url: info.endpoint_url });
      await mysql`
        UPDATE delivery_jobs
        SET status = 'pending', next_attempt_at = DATE_ADD(NOW(), INTERVAL 5 SECOND)
        WHERE id = ${job.id}
      `;
      return;
    }

    const payload = typeof info.payload === "string" ? info.payload : JSON.stringify(info.payload);
    const timestamp = Math.floor(Date.now() / 1000);

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "X-Webhook-ID": job.event_id,
      "X-Webhook-Timestamp": String(timestamp),
    };

    if (info.secret) {
      headers["X-Webhook-Signature"] = await computeHmac(payload, info.secret);
    }

    const startedAt = Date.now();
    const response = await fetch(info.endpoint_url, {
      method: "POST",
      headers,
      body: payload,
      signal: AbortSignal.timeout(10000),
    });
    const latencyMs = Date.now() - startedAt;

    log("info", "delivery.attempt", {
      job_id: job.id,
      endpoint_url: info.endpoint_url,
      status_code: response.status,
      latency_ms: latencyMs,
      attempt: job.attempts + 1,
    });

    if (response.ok) {
      await ack(job.id);
      log("info", "delivery.success", { job_id: job.id, endpoint_url: info.endpoint_url });
    } else {
      await handleFailure(job, info.endpoint_url, `HTTP ${response.status}: ${response.statusText}`);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const [info] = await mysql<{ endpoint_url: string }[]>`
      SELECT endpoint_url FROM subscriptions WHERE id = ${job.subscription_id}
    `;
    await handleFailure(job, info?.endpoint_url ?? "unknown", message);
  }
}

async function handleFailure(job: DeliveryJob, endpointUrl: string, error: string): Promise<void> {
  const attempts = job.attempts + 1;
  await fail(job.id, error, MAX_RETRIES);

  if (attempts >= MAX_RETRIES) {
    log("error", "delivery.dead", { job_id: job.id, endpoint_url: endpointUrl, total_attempts: attempts });
  } else {
    const backoffSeconds = Math.pow(2, attempts) * 10;
    const nextRetryAt = new Date(Date.now() + backoffSeconds * 1000).toISOString();
    log("warn", "delivery.failure", { job_id: job.id, endpoint_url: endpointUrl, error, next_retry_at: nextRetryAt });
  }
}
