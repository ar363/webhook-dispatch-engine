import express from "express";
import { SQL, RedisClient } from "bun";

const app = express();
const port = process.env.PORT || 8787;

const mysql = new SQL(process.env.DATABASE_URL);
const redis = new RedisClient(process.env.REDIS_URL);

app.get("/", (req, res) => {
  res.send("Hello webhook");
});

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

app.listen(port, async () => {
  console.log("Running migrations...");
  await migrate();
  console.log(`Listening on port ${port}...`);
});
