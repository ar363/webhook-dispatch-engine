import { Router } from "express";

import { mysql } from "../db/client";
import { enqueue } from "../queue/jobQueue";
import { log } from "../lib/logger";

const router = Router();

router.post("/", async (req, res) => {
  const { event_type, payload, idempotency_key } = req.body;

  if (!event_type || !payload || !idempotency_key) {
    res.status(400).json({ error: "event_type, payload and idempotency_key are required" });
    return;
  }

  const [existing] = await mysql`
    SELECT * FROM events WHERE idempotency_key = ${idempotency_key}
  `;
  if (existing) {
    res.status(200).json(existing);
    return;
  }

  const id = crypto.randomUUID();
  await mysql`
    INSERT INTO events (id, idempotency_key, event_type, payload)
    VALUES (${id}, ${idempotency_key}, ${event_type}, ${JSON.stringify(payload)})
  `;

  const subscriptions = await mysql<{ id: string }[]>`
    SELECT id FROM subscriptions WHERE event_type = ${event_type}
  `;

  for (const sub of subscriptions) {
    await enqueue(id, sub.id);
  }

  log("info", "event.ingested", { event_id: id, event_type, jobs_enqueued: subscriptions.length });

  res.status(201).json({ event_id: id, jobs_enqueued: subscriptions.length });
});

export default router;
