import { useEffect, useMemo, useState } from "react";
import type { DiagramFile } from "../model/types";
import type { LiveState } from "../live/controller";
import type { CapacityAnalysis } from "../sim/capacity";
import type { CheckRequest, CheckResponse } from "../checks/worker";
import { planningRun } from "./run";

export interface SelectedCache {
  demand: NonNullable<CapacityAnalysis["cacheDemand"]>[string];
  origin: string;
}

/** Above the synchronous planning ceiling, ask the existing Checks worker for this cache's demand and fetch time.
 * It uses the engine's routing analysis; the inspector neither copies routing rules nor raises the ceiling. */
export function useSelectedCache(
  enabled: boolean,
  read: (() => DiagramFile) | undefined,
  version: { identity: unknown; revision: unknown },
  node: string,
  state?: LiveState | null,
) {
  const statusKey = JSON.stringify(
    Object.fromEntries(Object.entries(state?.snapshot.nodes ?? {}).map(([id, n]) => [id, n.status])),
  );
  const running = state?.running,
    inputs = state?.inputs,
    tweaks = state?.tweaks,
    configuration = state?.configuration;
  const key = useMemo(
    () => ({
      enabled,
      read,
      identity: version.identity,
      revision: version.revision,
      node,
      running,
      inputs,
      tweaks,
      configuration,
      statusKey,
    }),
    [enabled, read, version.identity, version.revision, node, running, inputs, tweaks, configuration, statusKey],
  );
  const [result, setResult] = useState<{ key: typeof key; value: SelectedCache }>();
  useEffect(() => {
    if (!key.enabled || !key.read || typeof Worker === "undefined") return;
    let worker: Worker | undefined;
    let active = true;
    try {
      worker = new Worker(new URL("../checks/worker.ts", import.meta.url), { type: "module", name: "cache-expected" });
      const diagram = key.read();
      worker.onmessage = ({ data }: MessageEvent<CheckResponse>) => {
        if (active && "cacheExpected" in data && data.cacheExpected) setResult({ key, value: data.cacheExpected });
        worker?.terminate();
      };
      worker.onerror = () => worker?.terminate();
      worker.postMessage({
        id: 0,
        diagram,
        cacheTarget: {
          node: key.node,
          simulation: planningRun(
            diagram,
            key.configuration && key.inputs && key.tweaks
              ? {
                  running: key.running ?? null,
                  inputs: key.inputs,
                  tweaks: key.tweaks,
                  configuration: key.configuration,
                }
              : undefined,
          ),
          status: JSON.parse(key.statusKey),
        },
      } satisfies CheckRequest);
    } catch {
      worker?.terminate();
    }
    return () => {
      active = false;
      worker?.terminate();
    };
  }, [key]);
  return result?.key === key ? result.value : undefined;
}
