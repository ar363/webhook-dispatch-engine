import { Router } from "express";

import { mysql } from "../db/client";

const router = Router();

router.post("/", async (req, res) => {
  const { event_type, endpoint_url, secret, rate_limit_per_min } = req.body;

  if (!event_type || !endpoint_url) {
    res.status(400).json({ error: "event_type and endpoint_url are required" });
    return;
  }

  const id = crypto.randomUUID();
  await mysql`
    INSERT INTO subscriptions (id, event_type, endpoint_url, secret, rate_limit_per_min)
    VALUES (${id}, ${event_type}, ${endpoint_url}, ${secret ?? null}, ${rate_limit_per_min ?? 60})
  `;

  const [row] = await mysql`SELECT * FROM subscriptions WHERE id = ${id}`;
  res.status(201).json(row);
});

router.get("/", async (req, res) => {
  const rows = await mysql`SELECT * FROM subscriptions`;
  res.json(rows);
});

router.delete("/:id", async (req, res) => {
  await mysql`DELETE FROM subscriptions WHERE id = ${req.params.id}`;
  res.status(204).send();
});

export default router;
