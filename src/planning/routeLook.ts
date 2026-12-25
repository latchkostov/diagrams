import { t } from "../i18n";
import type { RequestRoute, RouteMarker } from "../model/requestRouting";
import { ROUTE_PALETTE, routeLook } from "../model/routingAppearance";

const markerName = (marker: RouteMarker) =>
  ({
    circle: t("routing.markerCircle"),
    square: t("routing.markerSquare"),
    diamond: t("routing.markerDiamond"),
    triangle: t("routing.markerTriangle"),
  })[marker];
/** The colour's name for screen readers: the palette slot's plain word. */
const colourName = (color: string) =>
  [
    t("routing.colourOrange"),
    t("routing.colourSkyBlue"),
    t("routing.colourGreen"),
    t("routing.colourYellow"),
    t("routing.colourBlue"),
    t("routing.colourVermilion"),
    t("routing.colourPurple"),
  ][ROUTE_PALETTE.indexOf(color as (typeof ROUTE_PALETTE)[number])] ?? color;
/** "orange circle": how a route looks, in words. */
export const lookText = (route: Pick<RequestRoute, "id" | "appearance">) => {
  const look = routeLook(route);
  return t("routing.look", { colour: colourName(look.color), marker: markerName(look.marker) });
};
