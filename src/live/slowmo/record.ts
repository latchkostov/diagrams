// Recording the journey slow motion replays (session.ts drives it). It ships with the script (replay.ts), which a
// start waits for before it records anything.

import type { MessageTrace } from "../../sim/types";
import type { LookAhead } from "../controller";
import type { ScriptInput, SlowScript } from "./script";

/** How far ahead to look for the journey's end, in simulated ms. */
export const LOOK_AHEAD_MS = 30_000;
/** One look-ahead slice: at most this much simulated time or this many ms of work, then yield. */
const SLICE_SIM_MS = 2000;
const SLICE_WORK_MS = 6;
const CHECK_EVERY_MS = 50;

/** Looks one slice further ahead, in a recording begun at `from`. True once there's nothing more to record. */
export function recordSlice(sandbox: LookAhead, from: number): boolean {
  const { tracer } = sandbox;
  const began = Date.now();
  const until = Math.min(from + LOOK_AHEAD_MS, sandbox.time() + SLICE_SIM_MS);
  for (;;) {
    // Done, at the cap, or nothing more can happen (no traffic, a finished run).
    if (tracer.current()?.done || sandbox.time() >= from + LOOK_AHEAD_MS) return true;
    if (sandbox.idle() && !tracer.current()) return true;
    if (!sandbox.step(CHECK_EVERY_MS)) return true;
    if (sandbox.time() >= until || Date.now() - began >= SLICE_WORK_MS) return false;
  }
}

/** The backlog or lag of the node an unfinished journey is waiting at, and its partition where a topic has a hot key. */
export function waitingAt(sandbox: LookAhead, trace: MessageTrace): NonNullable<ScriptInput["waiting"]> {
  const { node, id: message } = unfinishedAt(trace);
  const lag = node ? sandbox.lag(node) : undefined;
  const line = node && message !== undefined ? sandbox.partitionLag(node, message) : undefined;
  return {
    lag: (id) => (id === node ? lag : undefined),
    partition: (id, copy) => (id === node && copy === message ? line : undefined),
  };
}

/** `script` in the words of the same journey told again; nothing if that one turned out differently. */
export function withWordsOf(script: SlowScript, { beats, summary }: SlowScript): SlowScript | undefined {
  if (beats.length !== script.beats.length) return; // Another journey's words are worse than the old language's.
  return {
    ...script,
    summary,
    beats: script.beats.map((b, i) => ({ ...b, caption: beats[i].caption, short: beats[i].short })),
  };
}

/** Where an unfinished journey is waiting: the last node of a copy that hasn't ended. */
export function unfinishedAt(trace: MessageTrace): { node?: string; id?: number } {
  const last = new Map<number, { node?: string; over: boolean }>();
  for (const s of trace.steps) {
    // A copy whose last step is a dead letter stayed in its broker's built-in dead-letter queue (P4).
    const over =
      s.kind === "end" ||
      s.kind === "drop" ||
      s.kind === "recover" ||
      s.kind === "block" ||
      s.kind === "park" ||
      s.kind === "deadletter";
    const prev = last.get(s.id);
    last.set(s.id, { node: s.node ?? prev?.node, over });
  }
  for (const [id, { node, over }] of last) if (!over) return { node, id };
  return { node: trace.steps.at(-1)?.node };
}
