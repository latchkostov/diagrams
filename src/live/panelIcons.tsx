// The glyphs of Live's menus, panels and callouts: they download with those, not with the live view (./icons.tsx).

import { TRAFFIC_PATH } from "../components/glyphPaths";
import { LiveIcon, type LiveIconName } from "./icons";

const paths = {
  step: "M3.5 3.5 9 8l-5.5 4.5zM11.5 3.5v9",
  traffic: TRAFFIC_PATH,
  edit: "M10.5 2.75l2.75 2.75L6 12.75H3.25V10zM9 4.25 11.75 7",
  note: "M3 2.5h10v8H7.5L4.5 13v-2.5H3z",
  plus: "M8 3v10M3 8h10",
  trash: "M3 4.5h10M6.5 4.5V2.75h3V4.5M4.5 4.5l.6 9h5.8l.6-9",
  warn: "M8 2.5 14 13H2zM8 6.5v3M8 11.3h.01",
  save: "M3 2.5h8l2 2v9H3zM5.5 2.5v3.5h4.5V2.5M5 13.5V9.5h6v4",
  minus: "M3.5 8h9",
  record: "M8 13.5a5.5 5.5 0 1 0 0-11 5.5 5.5 0 0 0 0 11ZM8 10.25a2.25 2.25 0 1 0 0-4.5 2.25 2.25 0 0 0 0 4.5Z",
  stop: "M4.75 4.75h6.5v6.5h-6.5z",
  trace: "M2.5 13 6 9.5l3 2 1.8-4.3M13.5 4.5a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z",
  sequence: "M4 2.5v11M12 2.5v11M4 5.5h7M11 5.5 9.5 4M11 5.5 9.5 7M12 10.5H5M5 10.5 6.5 9M5 10.5 6.5 12",
} as const;

export type PanelIconName = keyof typeof paths | LiveIconName;

export function PanelIcon({ name, ...rest }: { name: PanelIconName; size?: number; className?: string }) {
  return name in paths ? (
    <LiveIcon d={paths[name as keyof typeof paths]} {...rest} />
  ) : (
    <LiveIcon name={name as LiveIconName} {...rest} />
  );
}
