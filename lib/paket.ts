// Poklon paketi (Igor 9.12.2026): set igračaka po igraču (lopta s igračem,
// figura u kutiji, 2 privjeska, 4 paketića karata, kugla i vrećica iznenađenja).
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

// Koji je dres u paketu s dresom → zaliha po veličinama je ZAJEDNIČKA s tim dresom
// (lib/paket-stock.ts čita, lib/stock.ts skida i vraća). Paket kojeg nema ovdje
// (npr. dodan kroz admin) vodi vlastitu zalihu. Ključ = slug bez "-s-dresom".
const PAKET_JERSEY: Record<string, string> = {
  "poklon-paket-modric-hrvatska": "hrvatska-modric-2026",
  "poklon-paket-modric-milan": "milan-modric",
  "poklon-paket-kane-bayern": "bayern-kane-crveni",
  "poklon-paket-ronaldo-portugal": "portugal-ronaldo-nr7-crveni-domaci",
  "poklon-paket-ronaldo-real": "real-ronaldo-2018",
  "poklon-paket-messi-miami": "intermiami-messi-crni",
  "poklon-paket-messi-argentina": "argentina-messi-nr10-svjetski-prvak-2022",
  "poklon-paket-mbappe-real": "real-madrid-mbappe-nr10-bijeli-2026-27",
  "poklon-paket-vini-jr": "brazil-vinitjr",
  "poklon-paket-yamal-barcelona": "barcelona-yamal-nr10-novi-domaci-2026-27",
  "poklon-paket-yamal-barcelona-crni": "barcelona-yamal-nr10-crni-specijalno-izdanje"
};
// Redci koje paketi s dresom trebaju i kad su skriveni: dres iz paketa i paket bez dresa (set igračaka).
export const PAKET_LINKED_SLUGS: string[] = [...Object.values(PAKET_JERSEY), ...Object.keys(PAKET_JERSEY)];

// "poklon-paket-x-s-dresom" → "poklon-paket-x" (isti set igračaka, bez dresa).
export function paketBaseSlug(slug: string): string {
  return slug.endsWith(PAKET_KIT_SUFFIX) ? slug.slice(0, -PAKET_KIT_SUFFIX.length) : slug;
}
// Dres čiju zalihu dijeli paket s dresom; null = paket bez dresa, nepovezan paket ili nije paket.
export function paketJerseySlug(slug: string | null | undefined): string | null {
  return isPaketKitSlug(slug) ? PAKET_JERSEY[paketBaseSlug(slug as string)] ?? null : null;
}

// Oznaka segmenta u košarici (grupira stavke) — ista na kartici i stranici proizvoda.
export const PAKET_SEGMENT_LABEL = "Poklon paket";
export const PAKET_KIT_SEGMENT_LABEL = "Poklon paket + dres i hlačice";

// Kratka oznaka vrste za košaricu / narudžbu / admin.
export function paketTypeLabel(p: Kind): string {
  return isPaketWithKit(p) ? "poklon paket + dječji dres i hlačice" : "poklon paket (bez dresa)";
}

// Točan sadržaj po Igoru (10.12.2026): lopta, figura, 2 privjeska, 4 paketića karata, kugla i vrećica iznenađenja.
// Što je u setu — jedan izvor za opise (stranica, feedovi, FAQ).
export const PAKET_CONTENTS = "lopta s igračem, figura igrača u kutiji, 2 privjeska za ključeve, 4 paketića nogometnih karata (sličica), nogometna kugla iznenađenja i vrećica iznenađenja";
