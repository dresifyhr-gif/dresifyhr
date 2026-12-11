// Zajednička zaliha paketa i dresa (Igor 10.12.: "poveži zalihu").
// Paket s dresom NEMA svoju zalihu po veličinama — čita je s dresa koji je u njemu, a
// narudžba je skida s istog mjesta (lib/stock.ts). Tako se zadnji komad ne proda dvaput.
// Set igračaka je isti u obje varijante: kad je paket bez dresa na 0, ni onaj s dresom se ne nudi.
import { getJerseySizeOptions, type Jersey } from "@/lib/data/jerseys";
import { isPaket, isPaketKitSlug, paketBaseSlug, paketJerseySlug } from "@/lib/paket";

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
  if (toys) out = { ...out, toysStock: toys.stock };
  if (toys && (toys.stock === 0 || toys.outOfStock === "all")) out = { ...out, outOfStock: "all" };
  return out;
}

// Cijela košarica odjednom: ista zaliha može biti tražena više puta (dva ista dresa, ili dres
// zasebno i isti taj dres u setu). Svaki komad je zasebna stavka. Vraća nazive onoga čega nema dovoljno.
export function cartShortages(items: { slug: string; size: string }[], productOf: (slug: string) => Jersey | undefined): string[] {
  const wanted = new Map<string, number>();
  const bad: string[] = [];
  const take = (key: string, have: number | null | undefined, name: string) => {
    const n = (wanted.get(key) ?? 0) + 1;
    wanted.set(key, n);
    // Jednom po zalihi, i samo kad nešto imamo (0 = rasprodano javlja osnovna provjera).
    if (typeof have === "number" && have > 0 && n === have + 1) bad.push(`${name} (na zalihi ${have})`);
  };
  for (const it of items) {
    const p = it.slug ? productOf(it.slug) : undefined;
    if (!p) continue;
    const name = `${p.klub} ${p.igrac}`.replace(/\s+/g, " ").trim();
    if (it.size) take(`${paketJerseySlug(it.slug) ?? it.slug}|${it.size}`, p.sizeStock?.[it.size], `${name}, veličina ${it.size}`);
    // Set igračaka je isti u paketu s dresom i bez njega.
    if (isPaket(p)) take(paketBaseSlug(it.slug), isPaketKitSlug(it.slug) ? p.toysStock : p.stock, name);
  }
  return bad;
}
