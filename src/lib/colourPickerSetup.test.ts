import type { Page } from "@playwright/test";
import { expect, it, vi } from "vitest";
import { openBackgroundPicker } from "../../tests/e2e/colour-picker-setup";

it("does not dispatch the Colour click until the independently loaded planning section and description acknowledge layout", async () => {
  let planningMounted!: () => void;
  let descriptionMounted!: () => void;
  let waitingPlanning!: () => void;
  let waitingDescription!: () => void;
  const planningRequested = new Promise<void>((resolve) => {
    waitingPlanning = resolve;
  });
  const descriptionRequested = new Promise<void>((resolve) => {
    waitingDescription = resolve;
  });
  const planning = new Promise<void>((resolve) => {
    planningMounted = resolve;
  });
  const description = new Promise<void>((resolve) => {
    descriptionMounted = resolve;
  });
  const click = vi.fn(async () => {});
  const page = {
    getByTestId: (id: string) =>
      id === "planning-model"
        ? {
            waitFor: ({ state }: { state: string }) => {
              expect(state).toBe("visible");
              waitingPlanning();
              return planning;
            },
          }
        : id === "inspector-field-description"
          ? {
              waitFor: ({ state }: { state: string }) => {
                expect(state).toBe("visible");
                waitingDescription();
                return description;
              },
            }
          : { click: id === "inspector-toggle" ? vi.fn(async () => {}) : click },
  } as unknown as Page;
  const opening = openBackgroundPicker(page);
  await planningRequested;
  expect(click).not.toHaveBeenCalled();
  planningMounted();
  await descriptionRequested;
  expect(click).not.toHaveBeenCalled();
  descriptionMounted();
  await opening;
  expect(click).toHaveBeenCalledOnce();
});
