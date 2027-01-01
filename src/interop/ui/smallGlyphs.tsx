// The symbols an exported file shows too. The file menus' and dialogs' others, logos included, are in glyphs.tsx.

const smallStrokes = {
  info: "M8 14A6 6 0 1 0 8 2a6 6 0 0 0 0 12ZM8 7.5V11M8 5h.01",
  "check-circle": "M8 14A6 6 0 1 0 8 2a6 6 0 0 0 0 12ZM5.5 8.25l1.75 1.75L10.75 6.5",
  alert: "M8 1.75 14.5 13.5h-13zM8 6.25V9.5M8 11.5h.01",
  image: "M2.25 3h11.5v10H2.25zM2.25 11l3.5-3.5 3 3 2-2 3 3M10.5 6.25h.01",
  download: "M8 2.5v8M5 7.5l3 3 3-3M2.5 10v3h11v-3",
  copy: "M5.5 5.5h7.5v8H5.5zM3 10.5V2.5h7.5",
  lock: "M4 7.25h8v6.5H4zM5.75 7.25V5.25a2.25 2.25 0 0 1 4.5 0v2M8 9.75v1.5",
  close: "M4 4l8 8M12 4l-8 8",
} as const;

export function Stroke({ path, size }: { path: string; size: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d={path} />
    </svg>
  );
}

export type SmallGlyphName = keyof typeof smallStrokes | "spinner";

export function SmallGlyph({ name, size }: { name: SmallGlyphName; size: number }) {
  if (name !== "spinner") return <Stroke path={smallStrokes[name]} size={size} />;
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden className="ix-spin">
      <circle cx="8" cy="8" r="5.75" stroke="currentColor" strokeOpacity="0.25" strokeWidth="1.6" />
      <path d="M13.75 8A5.75 5.75 0 0 0 8 2.25" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}
