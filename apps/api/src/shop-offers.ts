import type { ProductSearchOutcome } from "./product-search.js";

/**
 * THE SHOP'S OWN PRICE AND AVAILABILITY (Acropora OS card 99a83bee, acrobot 80899). The products are found in the OS, but the OS does not know what stands on the shop's page:
 * a customer read "az árát most nem látom, nincs raktáron" beside a card with 19 000 Ft and "Rendelhető". So the shop's backend is asked, after the search and before the answer
 * (`POST /sutyerak/offers`), with the token it sent the question with, and in a shop's chat the OS's price and stock do not appear at all.
 *
 *  - A product the shop does not show falls out of the hits: the assistant offers nothing that cannot be opened.
 *  - When the shop does not answer in time, the products stay WITHOUT price and availability, and the model says that it does not see them. The OS's are no substitute.
 */
export interface ShopOffer {
  sku: string;
  /** The variant's name in the shop; empty where the product has only one. */
  variant: string;
  priceHuf: number | null;
  /** What the page writes struck through as "Korábbi legalacsonyabb ár"; null where it writes none, even when a sale runs (acrobot 80962). */
  previousPriceHuf: number | null;
  availability: Availability;
}
export interface ShopOfferSource {
  baseUrl: string;
  /** What the shop called us with. */
  token: string;
}

/** What the page says, in the words the model is to use. */
export const IN_SHOP = { in_stock: "raktáron", orderable: "rendelhető", unavailable: "most nem rendelhető" } as const;
type Availability = keyof typeof IN_SHOP;
const isAvailability = (value: unknown): value is Availability => typeof value === "string" && Object.hasOwn(IN_SHOP, value);

/** The customer waits for it before the model starts. A price page of the shop answers in a tenth of this. */
export const SHOP_OFFERS_TIMEOUT_MS = 2_000;
export const SHOP_OFFERS_PATH = "/sutyerak/offers";
/** The shop takes no more in one request. */
const SKUS_MAX = 200;

const asObject = (value: unknown): Record<string, unknown> => (typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
const asList = (value: unknown): Record<string, unknown>[] => (Array.isArray(value) ? value.map(asObject) : []);

/** One offer as it came over the wire, or null when it is none: a price we cannot read is not said. */
export function readOffer(value: unknown): ShopOffer | null {
  const { sku, variant, priceHuf, previousPriceHuf, availability } = asObject(value);
  if (typeof sku !== "string" || !sku || !isAvailability(availability)) return null;
  if (priceHuf !== null && (typeof priceHuf !== "number" || !Number.isFinite(priceHuf) || priceHuf <= 0)) return null;
  // a sale we cannot read, or one that is no lower, is not said: the price stands without it
  const previous = typeof previousPriceHuf === "number" && Number.isFinite(previousPriceHuf) && priceHuf !== null && previousPriceHuf > priceHuf ? previousPriceHuf : null;
  return { sku, variant: typeof variant === "string" ? variant.trim() : "", priceHuf, previousPriceHuf: previous, availability };
}

/** The offers of these article numbers, or null when the shop could not say. */
export async function fetchShopOffers({ baseUrl, token }: ShopOfferSource, skus: string[], fetchImpl: typeof fetch = fetch): Promise<ShopOffer[] | null> {
  try {
    const response = await fetchImpl(`${baseUrl}${SHOP_OFFERS_PATH}`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ skus: skus.slice(0, SKUS_MAX) }),
      // the token goes to the shop's own address and nowhere else
      redirect: "error",
      signal: AbortSignal.timeout(SHOP_OFFERS_TIMEOUT_MS)
    });
    if (!response.ok) return null;
    const { offers } = asObject(await response.json());
    if (!Array.isArray(offers)) return null;
    const read = offers.map(readOffer);
    return read.every((offer) => offer !== null) ? read : null;
  } catch {
    return null;
  }
}

const skusOf = (hit: Record<string, unknown>): string[] =>
  [...new Set([hit.sku, ...asList(hit.variants).map(({ sku }) => sku)])].filter((sku): sku is string => typeof sku === "string" && sku !== "");
const priceOf = ({ priceHuf, previousPriceHuf }: ShopOffer) =>
  priceHuf === null ? null : { gross: priceHuf, currency: "HUF", ...(previousPriceHuf !== null && { previousLowest: previousPriceHuf }) };
/** Of several variants the best one, as the page says it before one is chosen. */
const best = (offers: ShopOffer[]): Availability =>
  (["in_stock", "orderable"] as const).find((availability) => offers.some((offer) => offer.availability === availability)) ?? "unavailable";

/** The hits with what the shop says of them; `offers` null: it could not say. */
export function withShopOffers(outcome: ProductSearchOutcome, offers: ShopOffer[] | null): ProductSearchOutcome {
  if (!outcome.ok || offers === null) return outcome;
  const bySku = new Map(offers.map((offer) => [offer.sku, offer]));
  const result = asObject(outcome.result);
  const all = asList(result.hits);
  const hits = all.flatMap((hit) => {
    const own = skusOf(hit).flatMap((sku) => bySku.get(sku) ?? []);
    if (own.length === 0) return [];
    const onePrice = own.every(({ priceHuf, previousPriceHuf }) => priceHuf === own[0]!.priceHuf && previousPriceHuf === own[0]!.previousPriceHuf);
    const { price: _unknown, ...rest } = hit;
    return [
      {
        ...rest,
        sku: own[0]!.sku,
        // at different prices the product has no price of its own, and none is written there: a null would say that we do not know it
        ...(onePrice && { price: priceOf(own[0]!) }),
        inShop: IN_SHOP[best(own)],
        variants: asList(hit.variants).flatMap((variant) => {
          const offer = bySku.get(String(variant.sku));
          if (!offer) return [];
          return [own.length === 1 ? variant : { ...variant, name: offer.variant || variant.name, price: priceOf(offer), inShop: IN_SHOP[offer.availability] }];
        })
      }
    ];
  });
  const matched = typeof result.totalMatched === "number" ? { totalMatched: hits.length === 0 ? 0 : result.totalMatched - (all.length - hits.length) } : {};
  return { ok: true, result: { ...result, ...matched, hits } };
}

/** The outcome of a shop's search, priced by the shop; `answered` false: it was asked and did not say. Nothing found is nothing asked. */
export async function pricedByTheShop(
  outcome: ProductSearchOutcome,
  source: ShopOfferSource | null,
  fetchImpl?: typeof fetch
): Promise<{ outcome: ProductSearchOutcome; answered: boolean }> {
  if (!outcome.ok || source === null) return { outcome, answered: true };
  const skus = [...new Set(asList(asObject(outcome.result).hits).flatMap(skusOf))];
  if (skus.length === 0) return { outcome, answered: true };
  const offers = await fetchShopOffers(source, skus, fetchImpl);
  return { outcome: withShopOffers(outcome, offers), answered: offers !== null };
}

const forints = (amount: number) => `${String(amount).replace(/\B(?=(\d{3})+(?!\d))/g, " ")} Ft`;
/** "19 000 Ft, rendelhető", "11 900 Ft (korábbi legalacsonyabb ár: 13 800 Ft), rendelhető": one line of the open page. */
export const saidOnThePage = ({ priceHuf, previousPriceHuf, availability }: ShopOffer): string =>
  `${priceHuf === null ? "nincs ára" : forints(priceHuf)}${previousPriceHuf === null ? "" : ` (korábbi legalacsonyabb ár: ${forints(previousPriceHuf)})`}, ${IN_SHOP[availability]}`;
