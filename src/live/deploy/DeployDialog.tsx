import { useLayoutEffect, useRef, useState } from "react";
import { t, useLocale } from "../../i18n";
import { tRich } from "../../i18n/rich";
import type { DeployFault } from "../../model/faults";
import { newDeployment } from "../../model/deploy";
import { InjectFrame } from "../InjectFrame";
import type { InjectRequest } from "../InjectDialog";
import { useLive } from "../context";
import { LiveIcon } from "../icons";
import { DeployFields } from "./DeployFields";

/** The dialog without its fields: padding, title, buttons and a margin below (see .lv-deploy-scroll). */
const AROUND = 124;

/** "Fault ▸ Deploy a new version…": how it goes out and what it is like, then it starts in the running simulation. */
export function DeployDialog({ request, onClose }: { request: InjectRequest; onClose: () => void }) {
  useLocale();
  const { controller, diagram } = useLive();
  const d = diagram();
  const node = d.nodes.find((n) => n.id === request.nodeId);
  const [fault, setFault] = useState<DeployFault>(() => newDeployment(request.nodeId, node?.stencil));
  // More settings make it taller: it moves up to keep its buttons in the window, and scrolls once it fills it.
  const fields = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(420);
  useLayoutEffect(() => {
    const el = fields.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setHeight(el.offsetHeight + AROUND));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const first = useRef<HTMLSelectElement>(null);
  return (
    <InjectFrame
      request={request}
      onClose={onClose}
      onSubmit={() => {
        controller.setFault(fault);
        if (!controller.isPlaying) controller.setPlaying(true);
      }}
      first={first}
      height={height}
      title={
        <>
          <LiveIcon name="bolt" size={14} />{" "}
          <span>
            {tRich("deploy.title", {
              name: node?.label || request.nodeId,
              strong: (chunks) => <strong>{chunks}</strong>,
            })}
          </span>
        </>
      }
      actions={
        <button type="submit" className="btn btn-primary" data-testid="live-deploy-submit">
          {t("deploy.submit")}
        </button>
      }
    >
      <div className="lv-deploy-scroll" ref={fields}>
        <DeployFields fault={fault} diagram={d} testId="live-deploy" onChange={setFault} first={first} />
      </div>
    </InjectFrame>
  );
}
