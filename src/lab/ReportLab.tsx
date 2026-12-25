import { useMemo, useState } from "react";
import type { DiagramFile } from "../model/types";
import { ReportDialog } from "../report/lazyReportDialog";
import type { ReportPicture } from "../report/document";
import type { Workers } from "../report/work";
import { reportShop } from "./reportFixture";

/** The Lab has no canvas to take a picture of. */
const picture: ReportPicture = {
  url: `data:image/svg+xml,${encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="180"><rect width="640" height="180" fill="#f4f5f7"/><g fill="#fff" stroke="#8b93a1"><rect x="30" y="60" width="140" height="60" rx="10"/><rect x="250" y="60" width="140" height="60" rx="10"/><rect x="470" y="60" width="140" height="60" rx="10"/><path d="M170 90h80M390 90h80"/></g></svg>',
  )}`,
  width: 640,
  height: 180,
};

const never = () => new Promise<never>(() => {});

function workersFor(state: string): Partial<Workers> {
  const taken = () => Promise.resolve(picture);
  if (state === "working")
    return {
      picture: taken,
      simulations: (_, progress) => {
        progress(2, 3);
        return never();
      },
    };
  if (state === "failed")
    return { picture: () => Promise.reject(new Error()), outages: () => Promise.reject(new Error()) };
  return { picture: taken };
}

/** The review report's dialog over a small shop, with only the picture made up. */
export function ReportLab({ state }: { state: string }) {
  const [open, setOpen] = useState(true);
  const diagram = useMemo(
    (): DiagramFile =>
      state === "empty"
        ? { ...reportShop, description: undefined, groups: [], nodes: [], edges: [], annotations: [], simulations: [] }
        : reportShop,
    [state],
  );
  const [workers] = useState(() => workersFor(state));
  return (
    <div className="lab-pad">
      <button type="button" className="btn" data-testid="report-lab-open" onClick={() => setOpen(true)}>
        Review report…
      </button>
      {open && <ReportDialog diagram={diagram} baseName="shop" workers={workers} onClose={() => setOpen(false)} />}
    </div>
  );
}
