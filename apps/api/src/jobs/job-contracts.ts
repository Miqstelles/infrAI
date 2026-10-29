export const GENERATION_QUEUES = ["source", "terraform", "codebase"] as const;
export const JOB_QUEUES = [...GENERATION_QUEUES, "deployment"] as const;
export type JobQueue = (typeof JOB_QUEUES)[number];
export type DeliveryJob = {
  entityId: string;
  failure?: { queue: JobQueue; queueJobId: string };
};
export type JobAttempt = { queueJobId: string; lastAttempt: boolean };

export function retryableGeneration(code: string) {
  return [
    "PROVIDER_RATE_LIMIT",
    "PROVIDER_UNAVAILABLE",
    "GENERATION_INTERRUPTED",
    "TERRAFORM_RUNTIME_UNAVAILABLE",
    "GENERATION_PROGRESS_FAILED",
    "TERRAFORM_UNAVAILABLE",
  ].includes(code);
}
