import { useMemo, useState } from "react";
import { LoadTestDialog } from "../loadtest/lazyLoadTestDialog";
import type { DiagramFile } from "../model/types";
import { loadTestResults } from "./loadTestResults";
import { loadTestShop } from "./loadTestFixture";

/** The load test's dialog over a small shop, with a results file already in it or not. */
export function LoadTestLab({ state }: { state: string }) {
  const [open, setOpen] = useState(true);
  const diagram = useMemo((): DiagramFile => {
    const [sale, inside] = loadTestShop.simulations!;
    if (state === "nothing") return { ...loadTestShop, simulations: [inside] };
    if (state === "none") return { ...loadTestShop, simulations: [] };
    if (state === "changed")
      return { ...loadTestShop, simulations: [{ ...sale, multipliers: { traffic: 1.5 } }, inside] };
    return loadTestShop;
  }, [state]);
  const [file] = useState(() =>
    ["results", "same", "changed", "totals"].includes(state)
      ? new File([loadTestResults(state)], "corner-shop-load-test-results.json", { type: "application/json" })
      : undefined,
  );
  return (
    <div className="lab-pad">
      <button type="button" className="btn" data-testid="load-test-lab-open" onClick={() => setOpen(true)}>
        Load test with k6…
      </button>
      {open && <LoadTestDialog diagram={diagram} baseName="corner-shop" file={file} onClose={() => setOpen(false)} />}
    </div>
  );
}
