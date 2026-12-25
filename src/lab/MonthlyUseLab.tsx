import { useMemo, useRef, useState } from "react";
import { LazyMonthlyUse } from "../cost/lazy";
import type { EditorApi } from "../editor/types";
import longPolling from "../examples/long-polling-cost.json";
import serverless from "../examples/aws-serverless-orders.json";
import { planningRun } from "../planning/run";
import type { DiagramPrices, NodePrices } from "../model/prices";
import type { DiagramFile } from "../model/types";

const priced = longPolling as unknown as DiagramFile;
const plain = serverless as unknown as DiagramFile;
const withProps = (d: DiagramFile, id: string, props: Record<string, unknown>): DiagramFile => ({
  ...d,
  nodes: d.nodes.map((n) => (n.id === id ? { ...n, props: { ...n.props, ...props } } : n)),
});

function start(state: string): DiagramFile {
  switch (state) {
    case "some": {
      const { "aws.lambda": _, ...stencils } = priced.prices!.stencils;
      return { ...priced, prices: { ...priced.prices!, stencils } };
    }
    case "all":
      return priced;
    case "mixed": {
      const own = (over: Partial<NodePrices>) => ({
        costInputs: {
          memoryMB: 512,
          writePercent: 0,
          prices: {
            for: "aws.dynamodb",
            currency: "EUR",
            asOf: "2025-03-01",
            drivers: { reads: { price: 1, per: 1e6 } },
            ...over,
          },
        },
      });
      return withProps(withProps(priced, "orders", own({})), "status", own({ for: "aws.ecs" }));
    }
    case "none":
      return withProps({ ...priced, simulations: [] }, "phones", { ratePerSec: 0 });
    default:
      return plain;
  }
}

/** Monthly use on its own, with just enough of an editor to type prices into. */
export function MonthlyUseLab({ state, rtl, readOnly }: { state: string; rtl: boolean; readOnly: boolean }) {
  const [diagram, setDiagram] = useState(() => start(state));
  const latest = useRef(diagram);
  const editor = useMemo(() => {
    const change = (next: DiagramFile) => {
      latest.current = next;
      setDiagram(next);
    };
    return {
      getDiagram: () => latest.current,
      select: () => {},
      updateMeta: ({ prices }: { prices?: DiagramPrices }) => change({ ...latest.current, prices }),
      setNodeProps: (id: string, props: Record<string, unknown>) => change(withProps(latest.current, id, props)),
    } as unknown as EditorApi;
  }, []);
  const simulation = useMemo(() => diagram.simulations?.[0] ?? planningRun(diagram), [diagram]);
  return (
    <div className="lab-pad" dir={rtl ? "rtl" : "ltr"} style={{ inlineSize: 340 }}>
      <LazyMonthlyUse diagram={diagram} simulation={simulation} editor={readOnly ? undefined : editor} />
    </div>
  );
}
