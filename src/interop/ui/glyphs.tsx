import { lazyComponent } from "../../lib/lazyLoad";
import { SmallGlyph, Stroke, type SmallGlyphName } from "./smallGlyphs";

const BrandGlyph = lazyComponent(
  () => import("./BrandGlyph").then((m) => m.BrandGlyph),
  ({ size = 16 }) => <svg width={size} height={size} aria-hidden />,
);

// Glyphs for import / export UI (16px grid, stroke icons matching components/Icon.tsx), plus a few
// small format marks (draw.io, Mermaid, Google Drive) so menu rows are recognisable at a glance.

const strokes = {
  file: "M4 1.75h5.25L12.5 5v9.25H4zM9 1.75V5.25h3.5",
  json: "M4 1.75h5.25L12.5 5v9.25H4zM9 1.75V5.25h3.5M7 8.25c-.75 0-1 .4-1 1v.25c0 .5-.25.75-.75.75.5 0 .75.25.75.75v.25c0 .6.25 1 1 1M9.5 8.25c.75 0 1 .4 1 1v.25c0 .5.25.75.75.75-.5 0-.75.25-.75.75v.25c0 .6-.25 1-1 1",
  vector: "M3 13 8 2.75 13 13M5 9h6M2 13h2M12 13h2M7.25 2h1.5v1.5h-1.5z",
  users:
    "M6 7.25a2.25 2.25 0 1 0 0-4.5 2.25 2.25 0 0 0 0 4.5zM1.75 13.75c0-2.35 1.9-4.25 4.25-4.25s4.25 1.9 4.25 4.25M10.75 7a1.9 1.9 0 0 0 0-3.8M11.5 9.6c1.65.35 2.75 1.95 2.75 3.9",
  link: "M6.5 9.5l3-3M7 4.5l1-1a2.8 2.8 0 0 1 4 4l-1 1M9 11.5l-1 1a2.8 2.8 0 0 1-4-4l1-1",
  code: "M5.5 4.5 2 8l3.5 3.5M10.5 4.5 14 8l-3.5 3.5M9 3 7 13",
  share: "M8 10V2M5 4.75l3-3 3 3M3.5 7.5v6h9v-6",
  device: "M2.5 3h11v7.5h-11zM1 13h14M6.5 10.5v2.5M9.5 10.5v2.5",
  save: "M2.75 2.75h8.5l2 2v8.5H2.75zM5 2.75v3.5h5v-3.5M4.75 13.25v-4h6.5v4",
  folder: "M1.75 4.25v8.5h12.5V5.75H8L6.5 3.75H1.75zM1.75 7.25h12.5",
  cloud: "M4.6 12.75h6.9a2.75 2.75 0 0 0 .35-5.48 3.9 3.9 0 0 0-7.45-.97 3.25 3.25 0 0 0 .2 6.45Z",
  clipboard: "M5.5 3H3.5v10.5h9V3h-2M6 2h4v2.25H6zM5.5 8h5M5.5 10.5h3",
  "chevron-down": "M4 6.25 8 10.25l4-4",
  "chevron-right": "M6 3.5 10.5 8 6 12.5",
  upload: "M8 10.5V2.5M5 5.5l3-3 3 3M2.5 10v3h11v-3",
  external: "M9.5 2.5h4v4M13.5 2.5 7.5 8.5M11.5 9.5v4h-9v-9h4",
  play: "M5 3.5v9l7-4.5z",
  check: "M3 8.5 6.5 12 13 4.5",
  sliders: "M3 4.5h10M3 11.5h10M6 3v3M10 10v3",
  eye: "M1.5 8s2.5-4.5 6.5-4.5S14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8ZM8 10a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z",
  /** Your diagrams: a small stack of documents. */
  stack: "M5.25 4.25h7v9.5h-7zM3.75 11.75V2.25h6.5M7.25 7.25h3M7.25 9.75h3",
} as const;

export type GlyphName = keyof typeof strokes | SmallGlyphName | "drive" | "onedrive" | "dropbox" | "drawio" | "mermaid";

export function Glyph({ name, size = 16 }: { name: GlyphName; size?: number }) {
  if (name === "drive" || name === "onedrive" || name === "dropbox" || name === "drawio" || name === "mermaid")
    return <BrandGlyph name={name} size={size} />;
  return name in strokes ? (
    <Stroke path={strokes[name as keyof typeof strokes]} size={size} />
  ) : (
    <SmallGlyph name={name as SmallGlyphName} size={size} />
  );
}
