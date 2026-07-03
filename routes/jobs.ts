import { Router } from "express";

import { mysql } from "../db/client";

const router = Router();

router.get("/", async (req, res) => {
  const rows = await mysql`
    SELECT dj.id, dj.status, dj.attempts, dj.next_attempt_at, dj.last_error,
           dj.created_at, dj.updated_at,
           s.event_type, s.endpoint_url
    FROM delivery_jobs dj
    JOIN subscriptions s ON s.id = dj.subscription_id
    ORDER BY dj.updated_at DESC
    LIMIT 30
  `;
  res.json(rows);
});

export default router;
