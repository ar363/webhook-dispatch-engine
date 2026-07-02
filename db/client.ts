import { SQL, RedisClient } from "bun";

export const mysql = new SQL(process.env.DATABASE_URL!);
export const redis = new RedisClient(process.env.REDIS_URL!);
