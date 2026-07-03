import express from "express";

import { mysql, redis } from "./db/client";
import { startWorker } from "./worker/dispatcher";
import subscriptionsRouter from "./routes/subscriptions";
import eventsRouter from "./routes/events";
import dlqRouter from "./routes/dlq";

const app = express();
const port = process.env.PORT || 8787;

export { mysql, redis };

app.use(express.json());

app.get("/", (req, res) => {
  res.send("Hello webhook");
});

app.use("/subscriptions", subscriptionsRouter);
app.use("/events", eventsRouter);
app.use("/dlq", dlqRouter);

app.get("/api/test/mysql", async (req, res) => {
  const rows = await mysql`SELECT 'test'`.values();
  res.json({ data: rows });
});

app.get("/api/test/redis", async (req, res) => {
  const pingresp = await redis.ping();
  res.json({ data: pingresp });
});

async function migrate() {
  const schema = await Bun.file("db/schema.sql").text();
  for (const statement of schema.split(";").filter(s => s.trim())) {
    await mysql.unsafe(statement);
  }
}

async function main() {
  console.log("Running migrations...");
  await migrate();
  console.log(`Listening on port ${port}...`);

  startWorker(Number(process.env.WORKER_CONCURRENCY) || 5);
}

app.listen(port, main);
