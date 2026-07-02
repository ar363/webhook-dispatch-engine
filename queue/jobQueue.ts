import { mysql } from "../db/client";

export interface DeliveryJob {
  id: string;
  event_id: string;
  subscription_id: string;
  status: string;
  attempts: number;
  next_attempt_at: Date;
  last_error: string | null;
  created_at: Date;
  updated_at: Date;
}

export async function enqueue(eventId: string, subscriptionId: string): Promise<void> {
  const id = crypto.randomUUID();
  await mysql`
    INSERT INTO delivery_jobs (id, event_id, subscription_id, status, next_attempt_at)
    VALUES (${id}, ${eventId}, ${subscriptionId}, 'pending', NOW())
  `;
}

export async function dequeue(limit: number): Promise<DeliveryJob[]> {
  return await mysql.transaction(async (tx) => {
    const rows = await tx<DeliveryJob[]>`
      SELECT * FROM delivery_jobs
      WHERE status = 'pending' AND next_attempt_at <= NOW()
      ORDER BY next_attempt_at ASC
      LIMIT ${limit}
      FOR UPDATE SKIP LOCKED
    `;

    if (rows.length > 0) {
      const ids = rows.map((r) => r.id);
      await tx`
        UPDATE delivery_jobs SET status = 'processing'
        WHERE id IN ${tx(ids)}
      `;
    }

    return rows;
  });
}

export async function ack(jobId: string): Promise<void> {
  await mysql`UPDATE delivery_jobs SET status = 'delivered' WHERE id = ${jobId}`;
}

export async function fail(jobId: string, error: string, maxRetries: number): Promise<void> {
  const [job] = await mysql<{ attempts: number }[]>`
    SELECT attempts FROM delivery_jobs WHERE id = ${jobId}
  `;
  const attempts = (job?.attempts ?? 0) + 1;

  if (attempts >= maxRetries) {
    await mysql`
      UPDATE delivery_jobs SET status = 'dead', last_error = ${error} WHERE id = ${jobId}
    `;
    await mysql`
      INSERT INTO dead_letter_queue (id, delivery_job_id, event_id, subscription_id, payload, failure_reason)
      SELECT ${crypto.randomUUID()}, dj.id, dj.event_id, dj.subscription_id, e.payload, ${error}
      FROM delivery_jobs dj JOIN events e ON dj.event_id = e.id
      WHERE dj.id = ${jobId}
    `;
  } else {
    const backoffSeconds = Math.pow(2, attempts) * 10;
    await mysql`
      UPDATE delivery_jobs
      SET status = 'pending', attempts = ${attempts}, last_error = ${error},
          next_attempt_at = DATE_ADD(NOW(), INTERVAL ${backoffSeconds} SECOND)
      WHERE id = ${jobId}
    `;
  }
}
