import { expect, it } from "vitest";
import { loadScaling } from "../sim/scalingBridge";
import { diagnoses, EVIDENCE, numbers } from "./evidence.fixture";
import { LASTS } from "./incident";
import { incidents } from "./incidents";
import { playIncident } from "./sealed";

// Nobody has to be quick: minutes later the numbers still leave one cause.
it.each(incidents.map((i) => [i.id, i] as const))(
  "%s: still one cause at the end of the run",
  async (id, incident) => {
    await loadScaling();
    const diagram = incident.start();
    const played = await playIncident(incident, diagram);
    played.crossings.follow(played.controller);
    const { controller } = played;
    while (controller.snapshot().time < LASTS - 1_000) {
      controller.advance(1_000);
      controller.publish();
      // The engine counts what a cut connection loses at its far end: nobody is shown that here.
      if (incident.fault.kind === "link") {
        const far = diagram.edges.find((e) => e.id === incident.cause.at)!.to;
        expect(numbers(diagram, played)[far].failed).toBe(0);
      }
      if (controller.snapshot().time % 60_000 === 0)
        expect(diagnoses(diagram, numbers(diagram, played)), EVIDENCE[id]).toEqual([
          `${incident.cause.at}: ${incident.cause.trouble}`,
        ]);
    }
    expect(controller.getState().snapshot.time).toBeGreaterThan(LASTS - 2_000);
  },
  120_000,
);
