import { withCatalogs } from "../i18n/surfaces";
import { lazyComponent } from "../lib/lazyLoad";
import { Disclosure, Loading, type Props } from "./lazy";
import { showsCost } from "./rules";

const Row = lazyComponent(
  () => withCatalogs(["simulation"], import("./NodeCost")).then((m) => m.NodeCost),
  (_, status) => <Loading {...status} />,
);

/** One component's, under its capacity in the inspector. */
export const NodeCostSection = ({ id, ...props }: Props & { id: string }) => {
  const node = props.diagram.nodes.find((n) => n.id === id);
  return node && showsCost(node.stencil) ? (
    <section className="insp-section">
      <Disclosure testId="inspector-cost">
        <Row {...props} id={id} />
      </Disclosure>
    </section>
  ) : null;
};
