import { PatternSection } from "../canvas/PatternSection";
import { patternMetadata } from "../patterns/metadata";

/** Every pattern as the stencil drawer shows it, at the drawer's width. */
export const PatternsLab = () => (
  <div style={{ width: 280 }}>
    <PatternSection ids={patternMetadata.map((p) => p.id)} onAdd={() => {}} />
  </div>
);
