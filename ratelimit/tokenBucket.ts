import type { RedisClient } from "bun";

export async function checkRateLimit(
  redis: RedisClient,
  subscriptionId: string,
  limitPerMin: number
): Promise<boolean> {
  const key = `ratelimit:${subscriptionId}`;
  const count = await redis.incr(key);
  if (count === 1) {
    await redis.expire(key, 60);
  }
  return count <= limitPerMin;
}
