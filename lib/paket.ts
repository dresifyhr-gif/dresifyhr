// Poklon paketi (Igor 9.12.2026): set igračaka po igraču (lopta s igračem,
// figura u kutiji, privjesci, sličice, kartice, loptica iznenađenja).
// Dvije varijante = dva zasebna proizvoda (zaseban slug, zasebna cijena):
//   - "bez dresa": 25 €, BEZ odabira veličine, nabava 14 €
//   - "s dresom":  45 €, + dječji dres i hlačice tog igrača (dječja veličina),
//                  nabava 14 € + nabava dječjeg dresa (costDres)
// CustomProduct.category = "paket". Varijanta se prepoznaje po slugu
// (sufiks "-s-dresom") jer OrderItem pamti samo slug (bez kategorije).
// Slug/naziv paketa NIKAD ne smije sadržavati "komplet" (obračun bi ga
// brojao kao komplet) ni "+ lopta/kapa/figura …" (mix dodaci).

export const PAKET_CATEGORY = "paket";
export const PAKET_SLUG_PREFIX = "poklon-paket-";
export const PAKET_KIT_SUFFIX = "-s-dresom";

export const PAKET_PRICE_EUR = 25;
export const PAKET_KIT_PRICE_EUR = 45;

type Kind = { category?: string | null; slug?: string };

export function isPaket(p: Kind): boolean {
  if (p.category === PAKET_CATEGORY) return true;
  return typeof p.slug === "string" && p.slug.startsWith(PAKET_SLUG_PREFIX);
}

// Paket s dječjim dresom i hlačicama (ima dječje veličine).
export function isPaketWithKit(p: Kind): boolean {
  return isPaket(p) && typeof p.slug === "string" && p.slug.endsWith(PAKET_KIT_SUFFIX);
}

// Paket bez dresa — nema veličine (narudžba bez veličine je ispravna).
export function isSizelessPaket(p: Kind): boolean {
  return isPaket(p) && !isPaketWithKit(p);
}

// Samo po slugu (za narudžbe/obračun gdje kategorija nije dostupna).
export function isPaketSlug(slug: string | null | undefined): boolean {
  return typeof slug === "string" && slug.startsWith(PAKET_SLUG_PREFIX);
}
export function isPaketKitSlug(slug: string | null | undefined): boolean {
  return isPaketSlug(slug) && (slug as string).endsWith(PAKET_KIT_SUFFIX);
}

// Oznaka segmenta u košarici (grupira stavke) — ista na kartici i stranici proizvoda.
export const PAKET_SEGMENT_LABEL = "Poklon paket";
export const PAKET_KIT_SEGMENT_LABEL = "Poklon paket + dres i hlačice";

// Kratka oznaka vrste za košaricu / narudžbu / admin.
export function paketTypeLabel(p: Kind): string {
  return isPaketWithKit(p) ? "poklon paket + dječji dres i hlačice" : "poklon paket (bez dresa)";
}

// Što je u setu — jedan izvor za opise (stranica, feedovi, FAQ).
export const PAKET_CONTENTS = "lopta s igračem, figura igrača u kutiji, privjesci, vrećice sličica, kutije kartica i loptica iznenađenja";
