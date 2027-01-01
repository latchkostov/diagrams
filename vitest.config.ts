import { defineConfig, mergeConfig } from "vitest/config";
import vite from "./vite.config";
import BalancedSequencer from "./scripts/ci/balanced-sequencer.mjs";
import { operationProbes } from "./scripts/operation-probes";

const include = ["src/**/*.test.ts", "src/**/*.test.tsx", "services/server/test/**/*.test.ts"];
// Keep the complete sampling sweep, without parallel coverage/probe overhead at Nightly's multiplier.
const heavy = ["src/**/*.heavy.test.ts", "src/sim/waits.review.test.ts"];

export default mergeConfig(
  vite,
  defineConfig({
    test: {
      // CI's shards, dealt out by measured time. Everyone else keeps Vitest's own order and split.
      ...(process.env.BALANCED_SHARDS === "1" ? { sequence: { sequencer: BalancedSequencer } } : {}),
      coverage: {
        provider: "istanbul",
        include: ["src/**/*.{ts,tsx}"],
        exclude: ["src/**/*.test.*", "src/examples/**", "src/lab/**", "src/test/**"],
        reporter: ["text-summary", "html", "json", "json-summary"],
      },
      projects: [
        {
          extends: true,
          plugins: [operationProbes()],
          test: { name: "unit", include, exclude: heavy },
        },
        {
          extends: true,
          test: {
            name: "heavy",
            include: heavy,
            fileParallelism: false,
            maxWorkers: 1,
          },
        },
      ],
    },
  }),
);
