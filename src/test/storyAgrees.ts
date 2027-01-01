import { expect } from "vitest";
import type { LiveController } from "../live/controller";
import { tellStory } from "../live/storyFacts";
import { jumpable, jumpTo } from "../live/storyJump";
import { storyRequest } from "../live/storyRequest";
import { judge, plain, stateAt } from "./storyJudge";

const ORDER = ["threads", "retries", "queue"];
const after = (line: string) => ORDER.indexOf(line.split(" ")[1]);

/** The story has exactly the judge's lines, in order of time, faults first. Returns them. */
export function storyAgrees(c: LiveController): string[] {
  const request = structuredClone(storyRequest(c));
  const moments = tellStory(request);
  expect(moments).toBeDefined();
  const told = plain(moments!);
  expect([...told].sort()).toEqual(judge(request.context, request.untilMs).sort());
  for (let i = 1; i < told.length; i++) {
    const [a, b] = [parseInt(told[i - 1]), parseInt(told[i])];
    expect(a < b || (a === b && after(told[i - 1]) <= after(told[i])), told.join("\n")).toBe(true);
  }
  return told;
}

/** Every line that can be jumped to shows a run at that moment, and the end is the same again after it. */
export function jumpsAgree(c: LiveController): number {
  const request = storyRequest(c);
  const moments = tellStory(structuredClone(request))!;
  const can = moments.filter(jumpable(request.context, c.getState().run!));
  const end = c.realSnapshot().nodes;
  for (const moment of can) {
    jumpTo(c, moment);
    const { time: at, nodes, edges } = c.realSnapshot();
    const played = stateAt(request.context, moment.atMs);
    expect({ at, nodes, edges }).toEqual({ at: moment.atMs, nodes: played.nodes, edges: played.edges });
    const { totalMs, time } = c.getState().run!;
    c.seek(Math.round(Math.max(totalMs, time) / 10) * 10);
    while (c.getState().run!.waiting) c.resume();
    expect(c.getState().run!.done).toBe(true);
    expect(c.realSnapshot().nodes).toEqual(end);
    expect(tellStory(structuredClone(storyRequest(c)))).toEqual(moments);
  }
  return can.length;
}
