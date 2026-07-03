import { dequeue } from "../queue/jobQueue";
import { deliverJob } from "./deliver";
import { log } from "../lib/logger";

export async function startWorker(concurrency: number): Promise<void> {
  log("info", "worker.started", { concurrency });
  while (true) {
    const jobs = await dequeue(concurrency);
    if (jobs.length > 0) {
      await Promise.allSettled(jobs.map(deliverJob));
    }
    await Bun.sleep(1000);
  }
}
