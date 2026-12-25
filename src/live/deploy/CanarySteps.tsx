import { useId, useState } from "react";
import { t } from "../../i18n";
import { formatList } from "../../i18n/list";
import { plainPercent } from "../../i18n/plain";
import { DEPLOY_DEFAULTS } from "../../model/deploy";
import { isSteps, type DeployFault } from "../../model/faults";
import type { DiagramFile } from "../../model/types";
import { stencilRole } from "../../stencils/roles";

const GROWING = [5, 25, 50];
const EVEN = [10, 20, 30, 40, 50, 60, 70, 80, 90];
const same = (a: readonly number[], b: readonly number[]) => a.join() === b.join();

/** What was typed as shares: numbers with anything between them that isn't one. */
const read = (typed: string): number[] => (typed.match(/\d+(\.\d+)?/g) ?? []).map(Number);

/** How a canary grows: in one step, as most do, or in several. The share of one step is a field of its own. */
export function CanarySteps({
  steps,
  testId,
  onChange,
}: {
  steps: number[] | undefined;
  testId: string;
  onChange(steps: number[] | undefined): void;
}) {
  const problem = useId();
  const known = !steps || same(steps, GROWING) || same(steps, EVEN);
  const [own, setOwn] = useState(!known);
  const [typed, setTyped] = useState<string>();
  const custom = !!steps && (own || !known);
  const wrong = typed !== undefined && !isSteps(read(typed));
  return (
    <>
      <label>
        <span>{t("deploy.steps")}</span>
        <select
          value={custom ? "own" : !steps ? "one" : same(steps, EVEN) ? "even" : "growing"}
          data-testid={`${testId}-steps`}
          onChange={({ target: { value } }) => {
            setOwn(value === "own");
            setTyped(undefined);
            onChange(
              value === "one" ? undefined : value === "even" ? EVEN : value === "own" ? (steps ?? GROWING) : GROWING,
            );
          }}
        >
          <option value="one">{t("deploy.oneStep")}</option>
          <option value="growing">{t("deploy.thenRest", { shares: formatList(GROWING.map(plainPercent)) })}</option>
          <option value="even">{t("deploy.evenSteps", { percent: plainPercent(EVEN[0]) })}</option>
          <option value="own">{t("deploy.ownSteps")}</option>
        </select>
      </label>
      {custom && (
        <label>
          <span>{t("deploy.ownShares")}</span>
          <input
            type="text"
            autoComplete="off"
            value={typed ?? steps.join(", ")}
            data-testid={`${testId}-shares`}
            aria-invalid={wrong}
            aria-describedby={wrong ? problem : undefined}
            onChange={({ target: { value } }) => {
              setTyped(value);
              const next = read(value);
              if (isSteps(next)) onChange(next);
            }}
            // What counts is what is shown once it is left: the last list that could be used.
            onBlur={() => setTyped(undefined)}
          />
          {wrong && (
            <small className="lv-deploy-wrong" id={problem} role="alert" data-testid={`${testId}-shares-problem`}>
              {t("deploy.ownProblem")}
            </small>
          )}
        </label>
      )}
    </>
  );
}

/**
 * The share a canary really gets, when a component's instances decide it: a queue hands messages to whichever of them
 * asks. Where a router splits requests the share is exact. Undefined when nobody can say before it runs.
 */
export function shareWords(fault: DeployFault, { nodes, edges }: DiagramFile): string | undefined {
  const node = nodes.find((n) => n.id === fault.node);
  const from = edges.filter((e) => e.to === fault.node && (!e.relation || e.relation === "flow")).map((e) => e.from);
  const pulled = from.filter((id) =>
    ["queue", "topic", "stream"].includes(stencilRole(nodes.find((n) => n.id === id)?.stencil ?? "")),
  );
  if (!from.length || (pulled.length && pulled.length < from.length)) return;
  if (!pulled.length) return t("deploy.byRequest");
  if ((node?.props?.autoscaling as { mode?: string } | undefined)?.mode === "on") return;
  const wanted = typeof node?.props?.replicas === "number" ? node.props.replicas : 1;
  const real = (fault.steps ?? [fault.share ?? DEPLOY_DEFAULTS.share]).map((share) => {
    const fresh = Math.max(1, Math.round((wanted * share) / 100));
    return plainPercent((fresh / (wanted + fresh)) * 100);
  });
  return t("deploy.byInstance", { shares: formatList([...new Set(real)]) });
}
