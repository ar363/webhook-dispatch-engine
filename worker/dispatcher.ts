import { dequeue } from "../queue/jobQueue";
import { deliverJob } from "./deliver";

export async function startWorker(concurrency: number): Promise<void> {
  console.log(`Worker started (concurrency: ${concurrency})`);
  while (true) {
    const jobs = await dequeue(concurrency);
    if (jobs.length > 0) {
      await Promise.allSettled(jobs.map(deliverJob));
    }
    await Bun.sleep(1000);
  }
}
