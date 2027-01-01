// What names routes and gives new ones a look. Playback only needs ./routingAppearance.ts.
import { ROUTE_MARKERS, type RequestRoute, type RouteMatch, type RouteMarker } from "./requestRouting";
import { ROUTE_PALETTE, ROUTE_PAIRS, pair, hash, addressText } from "./routingAppearance";

/** The first colour/marker pair no route uses yet, in stable order (after all 28, they repeat in order). */
export function nextAppearance(routes: readonly RequestRoute[]): { paletteSlot: number; marker: RouteMarker } {
  const used = new Set(
    routes.map((r) => {
      const a = r.appearance ?? pair(hash(r.id) % ROUTE_PAIRS);
      return a.paletteSlot + ROUTE_PALETTE.length * ROUTE_MARKERS.indexOf(a.marker);
    }),
  );
  for (let i = 0; i < ROUTE_PAIRS; i++) if (!used.has(i)) return pair(i);
  return pair(routes.length % ROUTE_PAIRS);
}

export const routeName = (route: RequestRoute) => route.label?.trim() || addressText(route.address);

/** The compact text of a match: "POST /orders", "GET /api/*", "Any /search". */
export function matchText(match: RouteMatch): string {
  const methods = match.methods?.join("|") ?? "*";
  const path = !match.path ? "*" : match.path.kind === "prefix" ? `${match.path.value}*` : match.path.value;
  const host = match.hosts?.length ? ` @${match.hosts.join("|")}` : "";
  const extra = Object.keys(match.headers ?? {}).length + Object.keys(match.query ?? {}).length;
  return `${methods} ${path}${host}${extra ? ` +${extra}` : ""}`;
}
