import { Router } from "express";

import { mysql } from "../db/client";

const router = Router();

router.get("/", async (req, res) => {
  const rows = await mysql`
    SELECT dlq.*, e.payload AS event_payload
    FROM dead_letter_queue dlq
    JOIN events e ON e.id = dlq.event_id
    ORDER BY dlq.created_at DESC
  `;
  res.json(rows);
});

router.post("/:id/retry", async (req, res) => {
  const [entry] = await mysql`
    SELECT * FROM dead_letter_queue WHERE id = ${req.params.id}
  `;

  if (!entry) {
    res.status(404).json({ error: "DLQ entry not found" });
    return;
  }

  const jobId = crypto.randomUUID();
  await mysql`
    INSERT INTO delivery_jobs (id, event_id, subscription_id, status, attempts, next_attempt_at)
    VALUES (${jobId}, ${entry.event_id}, ${entry.subscription_id}, 'pending', 0, NOW())
  `;

  res.status(201).json({ job_id: jobId });
});

export default router;
