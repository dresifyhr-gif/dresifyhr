// Zajednička zaliha paketa i dresa (Igor 10.12.: "poveži zalihu").
// Paket s dresom NEMA svoju zalihu po veličinama — čita je s dresa koji je u njemu, a
// narudžba je skida s istog mjesta (lib/stock.ts). Tako se zadnji komad ne proda dvaput.
// Set igračaka je isti u obje varijante: kad je paket bez dresa na 0, ni onaj s dresom se ne nudi.
import { getJerseySizeOptions, type Jersey } from "@/lib/data/jerseys";
import { isPaketKitSlug, paketBaseSlug, paketJerseySlug } from "@/lib/paket";

type Toys = { stock?: number | null; outOfStock?: string | null };

export function linkPaketStock(p: Jersey, jerseyOf: (slug: string) => Jersey | undefined, toysOf: (slug: string) => Toys | undefined): Jersey {
  if (!isPaketKitSlug(p.slug)) return p;
  let out = p;

  const jerseySlug = paketJerseySlug(p.slug);
  if (jerseySlug) {
    const jersey = jerseyOf(jerseySlug);
    const o = jersey ? getJerseySizeOptions(jersey) : null;
    const sizes = getJerseySizeOptions({ ...p, sizeStock: undefined }).kids;
    // Dresa više nema (obrisan) → sve rasprodano: radije ne prodati nego obećati dres kojeg nema.
    const gone = sizes.filter((s) => !o || o.kidsOutOfStock || !o.kids.includes(s) || o.soldOutSizes.includes(s));
    const stock = Object.fromEntries(sizes.filter((s) => typeof jersey?.sizeStock?.[s] === "number").map((s) => [s, jersey!.sizeStock![s]]));
    out = {
      ...p,
      sizeStock: Object.keys(stock).length ? stock : undefined,
      stock: undefined, // količina seta se vodi na paketu bez dresa
      soldOutSizes: gone // samo s dresa: staro označavanje na paketu se u adminu više ne može maknuti
    };
  }

  const toys = toysOf(paketBaseSlug(p.slug));
  if (toys && (toys.stock === 0 || toys.outOfStock === "all")) out = { ...out, outOfStock: "all" };
  return out;
}
