import { useId } from "react";
import "../styles/traffic-offer.css";
import { t, useLocale } from "../i18n";
import { isolate } from "./bidi";
import type { TrafficOffer } from "./trafficOffers";

const label = ({ kind, name, within }: TrafficOffer) => {
  const words = { name: isolate(name), boundary: isolate(within ?? "") };
  if (kind === "from")
    return within ? t("trafficOffer.fromWithin", words) : t("trafficOffer.from", { name: words.name });
  return within ? t("trafficOffer.intoWithin", words) : t("trafficOffer.into", { name: words.name });
};

/** One button for each place traffic could come from. */
export function TrafficOffers({
  offers,
  onSend,
}: {
  offers: readonly TrafficOffer[];
  onSend(offer: TrafficOffer): void;
}) {
  useLocale();
  const hint = useId();
  return (
    <span className="traffic-offers" data-testid="traffic-offers">
      {offers.map((offer) => (
        <button
          key={offer.id}
          type="button"
          className="btn traffic-offer"
          data-testid={`send-traffic-${offer.id}`}
          aria-describedby={hint}
          onClick={() => onSend(offer)}
        >
          {label(offer)}
        </button>
      ))}
      <span id={hint} className="traffic-offer-hint">
        {t("trafficOffer.hint")}
      </span>
    </span>
  );
}
