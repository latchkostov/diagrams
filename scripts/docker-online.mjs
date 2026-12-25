import { spawnSync } from "node:child_process";
import console from "node:console";

const WAIT_MS = 10_000;
/** Sleeps without a timer: the smoke scripts run one command after the other. */
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/**
 * Runs a docker command that may download an image, and tries again when it fails: Docker Hub answers "502 Bad Gateway"
 * now and then, which says nothing about our image. Only for commands that can be repeated (`build`, `run --rm`).
 */
export function dockerOnline(args, { attempts = 3, wait = sleep, spawn = spawnSync } = {}) {
  for (let attempt = 1; ; attempt++) {
    const result = spawn("docker", args, { encoding: "utf8", stdio: "inherit" });
    if (result.status === 0) return;
    const why = result.error ?? result.status;
    if (result.error || attempt >= attempts) throw new Error(`docker ${args[0]} failed: ${why}`);
    console.warn(`docker ${args[0]} failed (${why}); trying again in ${WAIT_MS / 1000} s`);
    wait(WAIT_MS);
  }
}
