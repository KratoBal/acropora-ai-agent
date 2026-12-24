/**
 * ANOTHER PACK OF THE SAME PRODUCT ("és az 1 literes mennyibe kerül?" after an Aquaforest Energy 50ml; acrobot 80317). Two names are packs of one product when every
 * word of theirs is the same but the size and the words of packing. Measured on the test catalogue (2026-12-24, 1983 names): 196 such groups, 439 names, and in none of
 * them two different products. A looser rule (what stands before the dash) put all of "Coral Essentials - ..." together.
 */
const fold = (text: string): string => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

const UNITS: Record<string, [kind: "ml" | "g", times: number]> = { ml: ["ml", 1], cl: ["ml", 10], dl: ["ml", 100], l: ["ml", 1000], liter: ["ml", 1000], g: ["g", 1], gr: ["g", 1], gramm: ["g", 1], kg: ["g", 1000], kilo: ["g", 1000] };
/** "1 literes", "1 literesből", "250 ml-es", "7,5kg". Not the 5000 of "3x5000ml": that pack is not a five-litre one. */
const SIZE = /(?<![a-z0-9.,×])(\d{1,6}(?:[.,]\d{1,3})?|fel|egy)\s*(ml|cl|dl|liter|l|gramm|gr|g|kg|kilo)(?:-?(?:es|os|as|s)(?:[aeo]?t|bol|rol|ben|ban|re|ra|nek|nak|hez|hoz|nel|nal|ert)?)?(?![a-z0-9/])/g;
const NUMBERS: Record<string, number> = { fel: 0.5, egy: 1 };

/** The sizes a text names, in ml or g: "1 literes" and "1000ml" are the same. */
export function sizesOf(text: string): Set<string> {
  return new Set(
    [...fold(text).matchAll(SIZE)].map(([, amount, unit]) => {
      const [kind, times] = UNITS[unit!]!;
      return `${Math.round((NUMBERS[amount!] ?? Number(amount!.replace(",", "."))) * times)} ${kind}`;
    })
  );
}
export const withoutSizes = (text: string): string => fold(text).replace(SIZE, " ");

const PACKING = new Set("kimert vodor vodros vodorben doboz dobozos dobozban karton kartonos box zsak zsakos kifuto termek kozeli lejaratu".split(" "));
/** The words of the product itself, whatever its pack. */
export const lineOf = (name: string): Set<string> =>
  new Set(
    withoutSizes(name)
      .replace(/\(?\b20\d\d[./]\d{1,2}\)?/g, " ")
      // "Reef Salt+" is another salt than "Reef Salt"
      .replace(/\+/g, " plus ")
      .split(/[^a-z0-9]+/)
      .filter((word) => word !== "" && !PACKING.has(word))
  );

/** Are the two names packs of one product? */
export function isSameProduct(one: string, other: string): boolean {
  const [words, others] = [lineOf(one), lineOf(other)];
  return words.size > 0 && words.size === others.size && [...words].every((word) => others.has(word));
}

/** Is `name` a pack of the product `base`, in one of the asked sizes (or in any, when none was named)? */
export function isPackOf(base: string, name: string, sizes: ReadonlySet<string>): boolean {
  if (!isSameProduct(base, name)) return false;
  const own = sizesOf(name);
  return sizes.size === 0 ? own.size > 0 : [...sizes].some((size) => own.has(size));
}

/** The product's name without its size and packing, as it is written: what its other packs are searched by. */
export function lineName(name: string): string {
  const line = lineOf(name);
  return name
    .replace(/(\d)\s+(?=(?:ml|cl|dl|l|gr?|kg)(?![\p{L}\d]))/giu, "$1")
    .split(/[\s()]+/)
    .filter((part) => [...lineOf(part)].some((word) => line.has(word)))
    .join(" ");
}
