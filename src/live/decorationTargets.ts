// One canvas walk per Live session. React Flow can replace whole subtrees or reuse
// wrappers, so update both descendants and selector membership on attribute changes.
const NODE = ".react-flow__node-diagram[data-id], .react-flow__node-card[data-id]";
const BOUNDARY = ".grp[data-caption-root]";
const EDGE = ".react-flow__edge[data-id]";
const PILL = ".chip-trouble";
const SECTION = "[data-chip-members]";
export const DECORATED = [NODE, BOUNDARY, EDGE].join(", ");
const ALL = [DECORATED, PILL, SECTION].join(", ");

export class DecorationTargets {
  readonly nodes = new Set<HTMLElement>();
  readonly boundaries = new Set<HTMLElement>();
  readonly edges = new Set<HTMLElement>();
  readonly pills = new Set<HTMLElement>();
  readonly sections = new Set<HTMLElement>();
  #observer = new MutationObserver((records) => this.#collect(records));
  #root: HTMLElement;

  constructor(root: HTMLElement) {
    this.#root = root;
    for (const el of root.querySelectorAll<HTMLElement>(ALL)) this.#add(el);
    this.#observer.observe(root, {
      subtree: true,
      childList: true,
      attributeFilter: ["class", "data-id", "data-caption-root", "data-chip-members"],
    });
  }

  // apply() can run in the same task as a React commit.
  sync() {
    this.#collect(this.#observer.takeRecords());
  }

  disconnect() {
    this.#observer.disconnect();
  }

  #add(el: HTMLElement) {
    if (el.matches(NODE)) this.nodes.add(el);
    else if (el.matches(EDGE)) this.edges.add(el);
    else if (el.matches(BOUNDARY)) this.boundaries.add(el);
    else if (el.matches(PILL)) this.pills.add(el);
    else if (el.matches(SECTION)) this.sections.add(el);
  }

  #remove(el: HTMLElement) {
    this.nodes.delete(el);
    this.edges.delete(el);
    this.boundaries.delete(el);
    this.pills.delete(el);
    this.sections.delete(el);
  }

  #tree(node: Node, added: boolean) {
    if (!(node instanceof Element)) return;
    const visit = (el: HTMLElement) => (added ? this.#add(el) : this.#remove(el));
    visit(node as HTMLElement);
    if (node.childElementCount) for (const el of node.querySelectorAll<HTMLElement>(ALL)) visit(el);
  }

  #collect(records: MutationRecord[]) {
    for (const record of records) {
      if (record.type === "attributes") {
        const el = record.target as HTMLElement;
        this.#remove(el);
        if (el !== this.#root && this.#root.contains(el)) this.#add(el);
      } else {
        for (const node of record.removedNodes) this.#tree(node, false);
        for (const node of record.addedNodes) this.#tree(node, true);
      }
    }
  }
}
