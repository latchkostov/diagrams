import { useEffect, useEffectEvent, useMemo, useState } from "react";
import type { LiveState } from "../live/controller";
import type { CapacityAnalysis } from "../sim/capacity";
import type { CheckRequest, CheckResponse } from "../checks/worker";
import { planningRun } from "./run";
import { SelectedCacheInputs, selectedCacheProps, type PlanningReader } from "./selectedCacheInput";

export interface SelectedCache {
  demand: NonNullable<CapacityAnalysis["cacheDemand"]>[string];
  origin: string;
}

/** Compare analysis inputs without snapshotting; coalesce demand edits before copying/posting the graph.
 * The existing Checks worker uses the engine's routing analysis without raising the synchronous ceiling. */
export function useSelectedCache(
  enabled: boolean,
  read: PlanningReader | undefined,
  version: { identity: unknown; revision: unknown },
  node: string,
  state?: LiveState | null,
) {
  const [inputTokens] = useState(() => new SelectedCacheInputs());
  const inputKey = useMemo(() => {
    const source = enabled ? read?.inputs?.() : undefined;
    return source && inputTokens.key(source);
    // Stable imperative readers need their document version to invalidate this projection too.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, read, inputTokens, version.identity, version.revision]);
  const revision = inputKey ?? version.revision;
  // Saving an edited example gives the same configuration a new document identity.
  // Semantic input tokens already distinguish actual document/analysis changes.
  const identity = inputKey === undefined ? version.identity : undefined;
  const fallbackReader = inputKey === undefined ? read : undefined;
  // Live republishes metrics without replacing these immutable configuration references.
  // Disabled analysis must not inspect any Live inputs, including when the synchronous path answers.
  const running = state?.running,
    inputs = state?.inputs,
    configuration = state?.configuration;
  const runningKey = useMemo(() => enabled && JSON.stringify(running), [enabled, running]);
  const inputsKey = useMemo(() => enabled && JSON.stringify(inputs), [enabled, inputs]);
  const configurationKey = useMemo(
    () =>
      enabled &&
      JSON.stringify(
        Object.fromEntries(Object.entries(configuration ?? {}).map(([id, props]) => [id, selectedCacheProps(props)])),
      ),
    [enabled, configuration],
  );
  const status = enabled
    ? Object.fromEntries(Object.entries(state?.snapshot.nodes ?? {}).map(([id, n]) => [id, n.status]))
    : {};
  const statusKey = enabled && JSON.stringify(status);
  const available = enabled && !!read && typeof Worker !== "undefined";
  const key = useMemo(
    () => ({
      available,
      identity,
      revision,
      fallbackReader,
      node,
      runningKey,
      inputsKey,
      configurationKey,
      statusKey,
    }),
    [available, identity, revision, fallbackReader, node, runningKey, inputsKey, configurationKey, statusKey],
  );
  const request = useEffectEvent((): CheckRequest => {
    const diagram = read!();
    return { id: 0, diagram, cacheTarget: { node, simulation: planningRun(diagram, state), status } };
  });
  const [result, setResult] = useState<{ key: typeof key; value?: SelectedCache }>();
  useEffect(() => {
    if (!key.available) return;
    let worker: Worker | undefined;
    let active = true;
    const timer = setTimeout(() => {
      try {
        const message = request();
        worker = new Worker(new URL("../checks/worker.ts", import.meta.url), {
          type: "module",
          name: "cache-expected",
        });
        worker.onmessage = ({ data }: MessageEvent<CheckResponse>) => {
          if (active) setResult({ key, value: "cacheExpected" in data ? data.cacheExpected : undefined });
          worker?.terminate();
        };
        worker.onerror = () => {
          if (active) setResult({ key });
          worker?.terminate();
        };
        worker.postMessage(message);
      } catch {
        if (active) setResult({ key });
        worker?.terminate();
      }
    }, 150);
    return () => {
      active = false;
      clearTimeout(timer);
      worker?.terminate();
    };
  }, [key]);
  return {
    value: result?.key === key ? result.value : undefined,
    pending: key.available && result?.key !== key,
  };
}
