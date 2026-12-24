import { expect, it } from "vitest";
import { createSimulationRun } from "../sim/simulation";
import { FALLBACK_MOMENTS, fallbackDrillFixture } from "./fallbackFixture";

it("the Lab's moments show what their names say", () => {
  const diagram = fallbackDrillFixture();
  const at = (moment: keyof typeof FALLBACK_MOMENTS) => {
    const run = createSimulationRun(diagram, diagram.simulations![0]);
    run.step(FALLBACK_MOMENTS[moment]);
    const { calls, breaker } = run.engine.snapshot().edges.call;
    return { state: breaker!.state, answered: calls!.fallback ?? 0, down: run.engine.snapshot().nodes.reviews.status };
  };
  expect(at("before")).toEqual({ state: "closed", answered: 0, down: "up" });
  expect(at("answering")).toMatchObject({ state: "closed", down: "down" });
  expect(at("answering").answered).toBeGreaterThan(0);
  expect(at("open").state).toBe("open");
  expect(at("after")).toMatchObject({ state: "closed", down: "up" });
});
