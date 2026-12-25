import type { ReactNode, RefObject } from "react";
import "../../styles/deploy.css";
import { t, useLocale } from "../../i18n";
import type { DeployFault } from "../../model/faults";
import { DEPLOY_DEFAULTS, deployKind, deployStrategies } from "../../model/deploy";
import type { DiagramFile } from "../../model/types";
import { ReadoutDisclosure } from "../ReadoutDisclosure";
import { strategyHint, strategyName } from "./words";

type Setting = keyof typeof DEPLOY_DEFAULTS;

/** A choice with a few usual values, and whatever else a file holds. */
function Choice({
  label,
  value,
  values,
  words,
  testId,
  onChange,
}: {
  label: string;
  value: number;
  values: readonly number[];
  words: (value: number) => string;
  testId: string;
  onChange(value: number): void;
}) {
  const all = values.includes(value) ? values : [...values, value].sort((a, b) => a - b);
  return (
    <label>
      <span>{label}</span>
      <select value={value} data-testid={testId} onChange={(e) => onChange(Number(e.target.value))}>
        {all.map((v) => (
          <option key={v} value={v}>
            {words(v)}
          </option>
        ))}
      </select>
    </label>
  );
}

/** What a deployment is: how it goes out, and what the new version is like. The rest waits under More settings. */
export function DeployFields({
  fault,
  diagram,
  testId,
  onChange,
  first,
  timeline = false,
}: {
  fault: DeployFault;
  diagram: DiagramFile;
  testId: string;
  onChange(fault: DeployFault): void;
  first?: RefObject<HTMLSelectElement | null>;
  /** In a saved simulation, a step can also roll the new version back. */
  timeline?: boolean;
}) {
  useLocale();
  const node = diagram.nodes.find((n) => n.id === fault.node);
  const traffic = !!node && deployKind(node.stencil) === "traffic";
  const strategies: DeployFault["strategy"][] = [...(node ? deployStrategies(node.stencil) : deployStrategies(""))];
  if (timeline) strategies.push("undo");
  if (!strategies.includes(fault.strategy)) strategies.unshift(fault.strategy);
  // A setting left at its default isn't written into the file.
  const set = (patch: Partial<DeployFault>) => {
    const defaults: Record<string, unknown> = { ...DEPLOY_DEFAULTS, factor: 1, rate: 0 };
    const kept = Object.entries({ ...fault, ...patch }).filter(
      ([key, value]) => value !== undefined && value !== defaults[key],
    );
    onChange(Object.fromEntries(kept) as unknown as DeployFault);
  };
  const number = (key: Setting, label: string, max: number, unit = 1, min = 0): ReactNode => (
    <label>
      <span>{label}</span>
      <input
        type="number"
        min={min}
        max={max}
        step={unit === 1 ? 1 : 0.5}
        // Its own text while it is typed: an empty field is the default again.
        key={`${key}:${fault.node}`}
        defaultValue={(fault[key] ?? DEPLOY_DEFAULTS[key]) / unit}
        data-testid={`${testId}-${key}`}
        onChange={(e) => {
          const value = e.target.valueAsNumber;
          set({ [key]: Number.isFinite(value) ? Math.min(max, Math.max(min, value)) * unit : undefined });
        }}
      />
    </label>
  );
  const undo = fault.strategy === "undo";
  return (
    <div className="lv-deploy">
      <label>
        <span>{t("deploy.strategy")}</span>
        <select
          ref={first}
          value={fault.strategy}
          data-testid={`${testId}-strategy`}
          aria-describedby={`${testId}-hint`}
          onChange={(e) => {
            const strategy = e.target.value as DeployFault["strategy"];
            if (strategy === "undo") onChange({ kind: "deploy", node: fault.node, strategy });
            else set({ strategy });
          }}
        >
          {strategies.map((s) => (
            <option key={s} value={s}>
              {strategyName(s)}
            </option>
          ))}
        </select>
      </label>
      <p className="lv-deploy-hint" id={`${testId}-hint`} data-testid={`${testId}-hint`}>
        {strategyHint(fault.strategy, traffic)}
      </p>
      {!undo && (
        <>
          <Choice
            label={t("deploy.speed")}
            value={fault.factor ?? 1}
            values={[1, 2, 5, 10]}
            words={(factor) => (factor === 1 ? t("deploy.sameSpeed") : t("deploy.slower", { factor }))}
            testId={`${testId}-factor`}
            onChange={(factor) => set({ factor: factor as DeployFault["factor"] })}
          />
          <Choice
            label={t("deploy.failures")}
            value={Math.round((fault.rate ?? 0) * 1000) / 10}
            values={[0, 10, 50, 100]}
            words={(value) => (value === 0 ? t("deploy.noFailures") : t("deploy.percent", { value }))}
            testId={`${testId}-rate`}
            onChange={(value) => set({ rate: value / 100 })}
          />
          <Choice
            label={t("deploy.rollback")}
            value={fault.rollbackAt ?? Infinity}
            values={[1, 5, 20, Infinity]}
            words={(value) => (value === Infinity ? t("deploy.never") : t("deploy.moreThan", { value }))}
            testId={`${testId}-rollback`}
            onChange={(value) => set({ rollbackAt: Number.isFinite(value) ? value : undefined })}
          />
          <ReadoutDisclosure title={t("deploy.more")} testId={`${testId}-more`}>
            <div className="lv-deploy-more">
              {number("watchMs", t("deploy.watch"), 600, 1000)}
              {fault.strategy === "canary" && number("share", t("deploy.share"), 100, 1, 1)}
              {!traffic && !node?.props?.resources && number("startMs", t("deploy.start"), 600, 1000)}
              {!traffic && (fault.strategy === "rolling" || fault.strategy === "canary") && (
                <>
                  {number("surge", t("deploy.surge"), 100)}
                  {number("unavailable", t("deploy.unavailable"), 100)}
                </>
              )}
            </div>
            {!traffic && !!node?.props?.resources && <p className="lv-deploy-hint">{t("deploy.startOwn")}</p>}
            <p className="lv-deploy-hint">{t("deploy.simulated")}</p>
          </ReadoutDisclosure>
        </>
      )}
    </div>
  );
}
