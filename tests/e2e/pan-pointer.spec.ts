import {
  test,
  expect,
  gotoCanvas,
  gotoLive,
  waitForCameraIdle,
  waitForSelectionSettled,
  viewportTransform,
} from "./fixtures";

type Probe = {
  target: Element;
  id: number;
  moves: { same: boolean; captured: boolean; target: string; owner: string }[];
};

for (const mode of ["middle", "space", "live", "present", "card", "multi-card"])
  test(`a ${mode} gesture captures its pointer and releases it on up`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    if (mode === "live") await gotoLive(page, "./?view=canvas&example=kafka-order-pipeline&live=1&paused=1");
    else await gotoCanvas(page, "kafka-order-pipeline");
    if (mode === "present") {
      await page.getByTestId("present-toggle").click();
      await expect(page.getByTestId("present-exit")).toBeVisible();
    }
    await waitForCameraIdle(page);
    const node = page.getByTestId("node-payments");
    const drag = mode === "card" || mode === "multi-card";
    const other = page.getByTestId("node-inventory");
    if (mode === "multi-card") {
      await other.click();
      await waitForSelectionSettled(page);
      await node.click({ modifiers: ["Shift"] });
      await expect(page.getByTestId("inspector-title")).toHaveText("2 selected");
      await waitForSelectionSettled(page);
    }
    const position = (body: typeof node) => body.evaluate((el) => el.parentElement?.style.transform);
    const origin = drag && (await position(node));
    const otherOrigin = mode === "multi-card" && (await position(other));
    const bounds = await node.getByTestId("card-title").boundingBox();
    if (!bounds) throw new Error("Missing node");
    await page.getByTestId("canvas-wrap").evaluate((root) => {
      root.addEventListener(
        "pointerdown",
        (event) => {
          (window as unknown as { __panProbe: Probe }).__panProbe = {
            target: event.target as Element,
            id: event.pointerId,
            moves: [],
          };
        },
        true,
      );
      root.addEventListener(
        "gotpointercapture",
        (event) => {
          const probe = (window as unknown as { __panProbe: Probe }).__panProbe;
          probe.target = event.target as Element;
        },
        true,
      );
      root.addEventListener(
        "pointermove",
        (event) => {
          const probe = (window as unknown as { __panProbe?: Probe }).__panProbe;
          if (probe && event.buttons)
            probe.moves.push({
              same: event.target === probe.target,
              captured: probe.target.hasPointerCapture(probe.id),
              target: (event.target as Element).outerHTML.slice(0, 180),
              owner: probe.target.outerHTML.slice(0, 180),
            });
        },
        true,
      );
    });
    const before = await viewportTransform(page);
    const button = mode === "middle" ? "middle" : "left";
    if (mode === "space") await page.keyboard.down("Space");
    await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
    await page.mouse.down({ button });
    try {
      if (mode === "middle")
        await node.evaluate((body) => {
          const target = (window as unknown as { __panProbe: Probe }).__panProbe.target;
          // Model the low-zoom renderer replacing a caption while the pointer is held.
          if (target !== body && body.contains(target)) target.replaceWith(target.cloneNode(true));
        });
      for (let step = 1; step <= 4; step++)
        await page.mouse.move(
          bounds.x + bounds.width / 2 + step * (drag ? -20 : 20),
          bounds.y + bounds.height / 2 + step * 10,
        );
      const moves = await page.evaluate(() => (window as unknown as { __panProbe: Probe }).__panProbe.moves);
      expect(moves.length).toBeGreaterThanOrEqual(4);
      expect(moves.filter((move) => !move.same || !move.captured)).toEqual([]);
      if (drag) {
        expect(
          await node.evaluate((body) => {
            const probe = (window as unknown as { __panProbe: Probe }).__panProbe;
            return probe.target === body;
          }),
        ).toBe(true);
        expect(await viewportTransform(page)).toBe(before);
        await expect.poll(() => position(node)).not.toBe(origin);
        if (mode === "multi-card") await expect.poll(() => position(other)).not.toBe(otherOrigin);
      } else expect(await viewportTransform(page)).not.toBe(before);
    } finally {
      await page.mouse.up({ button });
      if (mode === "space") await page.keyboard.up("Space");
    }
    expect(
      await page.evaluate(() => {
        const probe = (window as unknown as { __panProbe: Probe }).__panProbe;
        return probe.target.hasPointerCapture(probe.id);
      }),
    ).toBe(false);
  });
