import { useId, useState } from "react";
import { t } from "../../i18n";
import { formatList } from "../../i18n/list";
import { plainPercent } from "../../i18n/plain";
import { isSteps } from "../../model/faults";

const GROWING = [5, 25, 50];
const EVEN = [10, 20, 30, 40, 50, 60, 70, 80, 90];
const same = (a: readonly number[], b: readonly number[]) => a.join() === b.join();

/** What was typed as shares: numbers with spaces, commas or percent signs between them. Anything else is no share: 0. */
const read = (typed: string): number[] =>
  typed
    .split(/[\s,;%/→،、，；]+/)
    .filter(Boolean)
    .map((share) => (/^[\d.]+$/.test(share) && Number(share)) || 0);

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
  const wrong = custom && !isSteps(steps);
  // What was typed is shown for as long as it is what the list says: an Undo shows the list it brings back.
  const shown = steps && typed !== undefined && same(read(typed), steps) ? typed : steps?.join(", ");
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
            value={shown}
            data-testid={`${testId}-shares`}
            aria-invalid={wrong}
            aria-describedby={wrong ? problem : undefined}
            onChange={({ target: { value } }) => {
              // On the way to another list this may be one of those with a name. The field stays.
              setOwn(true);
              setTyped(value);
              // Also a list that can't be used: nothing may go out, or be saved, with the last good one instead.
              onChange(read(value));
            }}
            ref={(field) => field?.setCustomValidity(wrong ? t("deploy.ownProblem") : "")}
            onBlur={() => !wrong && setTyped(undefined)}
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
