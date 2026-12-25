import { hpaLesson, resourceLesson } from "../model/autoscalingLessons";

/** Workers that scale on how many of their threads are busy, from 1 to 8 copies, with a new copy ready in 2 s and spare ones gone after 10. */
export function autoscaledWorkers() {
  const autoscaling = hpaLesson();
  const { controller } = autoscaling;
  Object.assign(controller, { minReplicas: 1, maxReplicas: 8, initialReplicas: 1 });
  controller.settings.down.stabilizationMs = 10_000;
  Object.assign(controller.settings, {
    syncMs: 1000,
    initialReadinessDelayMs: 0,
    cpuInitializationPeriodMs: 0,
    metrics: [
      {
        source: { kind: "pods", metric: "busyThreads" },
        target: { kind: "utilization", percentOfRequest: 70 },
        windowMs: 1000,
        metricDelayMs: 0,
      },
    ],
  });
  return {
    replicas: 1,
    concurrency: 4,
    latencyMs: 400,
    jitter: 0,
    resources: { ...resourceLesson(), cpuMsPerMessage: 40, startup: { delayMs: 2000, jitterFraction: 0 } },
    autoscaling,
  };
}
