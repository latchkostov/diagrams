import { beforeAll, describe, expect, it } from "vitest";
import type { Fault } from "../model/faults";
import type { DiagramFile } from "../model/types";
import { snapshotDigest } from "../sim/digest";
import { randomDraws } from "../sim/engine";
import { mulberry32 } from "../sim/rng";
import { loadScaling } from "../sim/scalingBridge";
import type { NodeSimProps } from "../sim/types";
import { stencilRole } from "../stencils/roles";
import { savedWorld, whole, type SavedWorld } from "../test/additionWorlds";
import { LiveController } from "./controller";
import { replayLive } from "./deploy/replay";
import { emptyInputs } from "./playbackInputs";
import * as record from "./slowmo/record";
import * as script from "./slowmo/script";
import { SlowMotion } from "./slowmo/session";

// What was done by hand in a run of a saved simulation, at random times around the moment a consumer joins it, and the
// timeline back and forth over it. A replay may use nothing of today: each of these is compared with a run that did the
// same things in order and never went back.

beforeAll(() => loadScaling());

const digest = (c: LiveController) => snapshotDigest(c["engine"].snapshot(), randomDraws(c["engine"]));
const seen = (c: LiveController) => {
  const { time, done, expectations, drills, multipliers } = c.runNow!;
  return [time, digest(c), c.getState().traffic, done, multipliers, expectations, drills];
};
const now = (c: LiveController) => c.runNow!.time;
const goOn = (c: LiveController) => {
  while (c.runNow!.waiting) c.resume();
};
const live = (d: DiagramFile, w: SavedWorld) => {
  const c = new LiveController(d, { replayDelayMs: 0 });
  c.selectSimulation(w.simulation);
  return c;
};
type Draw = <T>(of: readonly T[]) => T;
type Act = { said: string; on?: boolean; act: (c: LiveController) => void };

/** Something to do by hand: the switch, a fault, a setting, messages. Of the new one only once it is there. */
function byHand(pick: Draw, w: SavedWorld, c: LiveController, there: boolean): Act {
  const node = pick(there ? ["busy", "db", "added", "added"] : ["busy", "db"]);
  const faults: Fault[] = [
    { kind: "node", node, down: true },
    { kind: "node", node, down: false },
    { kind: "slow", node, factor: pick([1, 5]) },
    { kind: "fail", node, rate: pick([0, 0.5]) },
  ];
  if (w.diagram.edges.some((e) => e.id === "api-bus"))
    faults.push({ kind: "link", edge: "api-bus", cut: pick([true, false]) });
  if (there) faults.push({ kind: "link", edge: "bus-added", cut: pick([true, false]) });
  if (w.diagram.groups) faults.push({ kind: "boundary", boundary: "zone", down: pick([true, false]) });
  const fault = pick(faults);
  const on = !c.getState().traffic;
  const status = pick(["paused", "up"] as const);
  const patch = pick<NodeSimProps>([{ latencyMs: 30 }, { latencyMs: 300 }, { concurrency: 2 }]);
  const to = pick(["src", "bus"]);
  const acts: Act[] = [
    { said: `traffic ${on}`, on, act: (c) => c.setTraffic(on) },
    { said: JSON.stringify(fault), act: (c) => void c.setFault(fault) },
    { said: `${node} ${status}`, act: (c) => c.setNodeStatus(node, status) },
    { said: `${node} ${JSON.stringify(patch)}`, act: (c) => c.setNodeProps(node, patch) },
    { said: `inject ${to}`, act: (c) => c.inject(to, 20, { spreadMs: 300 }) },
    { said: `send ${to}`, act: (c) => c.sendOne(to) },
  ];
  return pick([acts[0], ...acts]);
}

/** Slow motion that looks some way ahead, and is there when the next thing is done. Returns its end. */
function slowMotion(node: string | undefined, slicesAhead: number, c: LiveController): () => void {
  const slices: (() => void)[] = [];
  const slow = new SlowMotion(c, {
    code: { ...script, ...record },
    build: (trace, waiting) => {
      const stencils = new Map(c.currentDiagram.nodes.map((n) => [n.id, n.stencil]));
      const roleOf = (id: string) => stencilRole(stencils.get(id) ?? "");
      return script.buildScript({ trace, diagram: c.currentDiagram, roleOf, waiting });
    },
    schedule: (work) => {
      slices.push(work);
      return () => void slices.splice(slices.indexOf(work), 1);
    },
  });
  slow.start({ kind: "next", node });
  for (let i = slicesAhead; i > 0 && slices.length; i--) slices.shift()!();
  return () => slow.end();
}

/** To `time` in steps of 100 ms, past every note. `at`: what is done at a moment on the way, and it says when. */
function play(c: LiveController, time: number, at?: number, then?: (c: LiveController) => void) {
  goOn(c);
  c.setPlaying(true);
  while (now(c) < time && !c.runNow!.done) {
    c.advance(100 / c.settings.speed);
    if (now(c) === at) then!(c);
    goOn(c);
  }
}

/** The addition, before or after the note of its moment. */
const added = (w: SavedWorld, add: (c: LiveController) => void) => (c: LiveController) => {
  if (w.note === "after") goOn(c);
  add(c);
};

const seeds = Array.from({ length: 24 }, (_, i) => i + 1);
const worlds = seeds.map(savedWorld).filter((w) => w.joins);

describe("a run that the timeline goes back and forth in", () => {
  it.each(worlds.flatMap((w) => [true, false].map((joins) => ({ w, joins, seed: w.seed }))))(
    "is the run in which the same things were done once (seed $seed, joins: $joins)",
    ({ w, joins }) => {
      const random = mulberry32(w.seed * 31 + Number(joins));
      const pick: Draw = (of) => of[Math.floor(random() * of.length)];
      const start = joins || random() < 0.5 ? w.diagram : whole(w);
      const join = added(w, (c) => expect(c.updateDiagram(whole(w))).toBe("joined"));
      const last = w.at + 7000;
      const c = live(start, w);
      let acts: (Act & { time: number })[] = [];
      const said: string[] = [w.said];
      let end: (() => void) | undefined;
      let held = 0;
      let joining = joins;
      const over = () => {
        end?.();
        end = undefined;
      };
      const on = () => acts.reduce((on, act) => act.on ?? on, false);
      const compare = () => {
        const other = live(start, w);
        const to = now(c);
        for (const { time, act } of acts) {
          play(other, time, joining && !other.hasJoins ? w.at : undefined, join);
          act(other);
        }
        play(other, to, joining && !other.hasJoins ? w.at : undefined, join);
        goOn(c);
        expect(seen(c), said.join("\n")).toEqual(seen(other));
      };
      for (let i = 0; i < 16; i++) {
        const clock = end ? held : now(c);
        const what = pick(["play", "play", "act", "act", "act", "seek", "seek", "slow", "speed", "undo"]);
        if (what === "act" && clock !== w.at && clock < last) {
          // Slow motion may still be looking ahead: that is over first.
          const act = byHand(pick, w, c, start !== w.diagram || (c.hasJoins && clock > w.at));
          act.act(c);
          expect(now(c), said.join("\n")).toBe(clock);
          said.push(`${clock} ${act.said}`);
          acts.push({ ...act, time: clock });
          continue;
        }
        if (what === "undo") {
          if (!c.hasJoins || random() < 0.5) continue;
          const waits = clock < w.at;
          // As when they were too big to keep, or an input changed and was reset.
          if (random() < 0.3) c["checkpoints"] = [];
          expect(c.updateDiagram(w.diagram), said.join("\n")).toBe(waits ? "none" : "back");
          goOn(c);
          said.push(`${clock} undo`);
          if (!waits) acts = acts.filter(({ time }) => time < w.at);
          joining = false;
          end = undefined;
          compare();
          continue;
        }
        over();
        if (what === "speed") c.setSpeed(pick([1, 2, 4]));
        else if (what === "slow") {
          held = now(c);
          end = slowMotion(pick([undefined, "db", "busy", "blocked"]), pick([0, 1, 3, 20]), c);
          said.push(`${held} slow motion`);
        } else if (what === "seek") {
          // What joined stays. At a note of that very moment it may wait: that has a test of its own.
          const reached = joining && !c.hasJoins ? now(c) : last;
          const to = Math.min(reached, 100 * Math.floor((random() * last) / 100));
          if (to === w.at) continue;
          if (random() < 0.3) c["checkpoints"] = [];
          const before = on();
          const from = now(c);
          c.seek(to);
          goOn(c);
          said.push(`${from} seek ${to}`);
          acts = acts.filter(({ time }) => time <= to);
          // The switch stays as the person has it, from there on.
          if (on() !== before) acts.push({ said: "stays", on: before, time: to, act: (c) => c.setTraffic(before) });
          compare();
        } else {
          play(
            c,
            Math.min(last, now(c) + 100 * Math.ceil(random() * 25)),
            joining && !c.hasJoins ? w.at : undefined,
            join,
          );
          said.push(`play to ${now(c)}`);
        }
      }
      over();
      compare();
      const replay = replayLive(c.verificationContext(), { remaining: 1e7 });
      replay.play(now(c), () => true);
      for (const control of c.verificationContext().controls.filter(({ time }) => time === now(c)))
        replay.control(control);
      expect(snapshotDigest(replay.engine.snapshot(), randomDraws(replay.engine)), said.join("\n")).toBe(digest(c));
    },
  );

  it("keeps what was before a change of Inputs on the way back to after it", () => {
    const w = worlds[0];
    const c = live(w.diagram, w);
    play(c, 2000);
    c.setInputs({ ...emptyInputs(), capacity: 3 });
    play(c, 2600);
    const before = seen(c);
    play(c, 2900);
    c.seek(2600);
    expect(seen(c)).toEqual(before);
  });

  it.each(worlds)("is the run of a consumer that was there but down, with settings that change (seed $seed)", (w) => {
    const random = mulberry32(w.seed * 37);
    const pick: Draw = (of) => of[Math.floor(random() * of.length)];
    const last = w.at + 7000;
    const c = live(w.diagram, w);
    const d = live(whole(w, { status: "down" }), w);
    const both = [c, d];
    const said = [w.said];
    let settings: Record<string, object> = {};
    let inputs = emptyInputs();
    const diagram = (down: boolean, there: boolean): DiagramFile => {
      const of = down ? whole(w, { status: "down" }) : there ? whole(w) : w.diagram;
      return { ...of, nodes: of.nodes.map((n) => ({ ...n, props: { ...n.props, ...settings[n.id] } })) };
    };
    const join = added(w, (c) => expect(c.updateDiagram(diagram(false, true)), said.join("\n")).toBe("joined"));
    const up = added(w, (d) => d.setNodeStatus("added", "up"));
    const reach = (time: number) => {
      play(c, time, c.hasJoins ? undefined : w.at, join);
      // Cut off by the way back, as all that is done by hand.
      play(d, time, now(d) < w.at ? w.at : undefined, up);
    };
    const compare = () => {
      if (now(c) <= w.at) return;
      const [ours, theirs] = [c, d].map((c) => [
        now(c),
        digest(c),
        c.getState().traffic,
        c.runNow!.done,
        c.runNow!.multipliers,
        c.runNow!.expectations,
      ]);
      expect(ours, said.join("\n")).toEqual(theirs);
    };
    for (let i = 0; i < 16; i++) {
      const what = pick(["play", "play", "act", "act", "set", "inputs", "seek", "seek", "slow"]);
      if (now(c) === w.at) reach(w.at + 100);
      if (what === "play") reach(Math.min(last, now(c) + 100 * Math.ceil(random() * 25)));
      else if (what === "seek") {
        const to = Math.min(c.hasJoins ? last : now(c), 100 * Math.floor((random() * last) / 100));
        // Forward over the addition: there the other one has to be told again.
        if (to === w.at || (now(c) < w.at && to > w.at)) continue;
        for (const run of both) {
          run.seek(to);
          goOn(run);
        }
        said.push(`seek ${to}`);
      } else if (now(c) < last) {
        said.push(`${now(c)} ${what}`);
        const ends = random() < 0.5 ? both.map((c) => slowMotion("blocked", 2, c)) : [];
        if (what === "act") {
          const act = byHand(pick, w, c, c.hasJoins && now(d) > w.at);
          both.forEach(act.act);
          said.push(act.said);
        } else if (what === "set") {
          settings = { ...settings, [pick(["busy", "added", "db"])]: { latencyMs: pick([20, 90, 400]) } };
          said.push(JSON.stringify(settings));
          c.updateDiagram(diagram(false, c.hasJoins));
          d.updateDiagram(diagram(true, true));
        } else if (what === "inputs") {
          // A fleet that scales itself keeps its size when capacity changes; one that comes later starts with the new one.
          const scales = "autoscaling" in (w.added.nodes[0].props ?? {});
          inputs = { ...inputs, [pick(scales ? ["traffic"] : ["traffic", "capacity"])]: pick([1, 2, 3]) };
          said.push(JSON.stringify(inputs));
          for (const run of both) run.setInputs(inputs);
        }
        for (const end of ends) end();
      }
      expect(now(c), said.join("\n")).toBe(now(d));
      compare();
    }
  });
});
