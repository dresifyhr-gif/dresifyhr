import "server-only";

import { bustCache } from "@/lib/cache-tags";
import { isPaketKitSlug, isPaketSlug, paketBaseSlug, paketJerseySlug } from "@/lib/paket";
import { prisma } from "@/lib/prisma";

// Auto-smanjivanje zalihe po veličini nakon narudžbe — SAMO za veličine koje
// imaju upisan broj (poznata zaliha). Veličine bez broja = nepoznato → NE dira.
// Ako proizvod nema override/custom zapis sa sizeStock-om, ne stvara ga (Gazda
// tada ne zna količinu, pa se ostavlja "lažni broj" kao dosad). Best-effort.
function parseStock(raw: string | null): Record<string, number> {
  if (!raw) return {};
  try {
    const o = JSON.parse(raw);
    return o && typeof o === "object" ? (o as Record<string, number>) : {};
  } catch {
    return {};
  }
}

type OrderedItem = { slug?: string | null; size?: string | null; quantity?: number | null };

// Od kada su veličine masovno upisane (Excel uvoz 28.11.2026). Stavka bez zapisa
// stockState (web narudžbe i ručne prije ovog sustava) prije tog datuma vjerojatno NIJE skinula
// zalihu (veličina tada nije imala broj) → pri otkazu/izmjeni se NE vraća, inače bi
// se "izmislio" komad koji nikad nije otišao. Konzervativno: radije broj manje nego
// prodati dres kojeg nema.
// Točno od kada je Excel uvoz (30.11.) oduzeo narudžbe: 28.11. 16:00 UTC.
export const STOCK_TRACKING_SINCE = new Date("2026-11-28T16:00:00Z");

// Je li stavka (vjerojatno) skinula zalihu.
export type StockState = "taken" | "none" | "returned";
export function stockWasTaken(it: { stockState?: string | null }, orderCreatedAt: Date): boolean {
  if (it.stockState) return it.stockState === "taken";
  return orderCreatedAt >= STOCK_TRACKING_SINCE;
}
// Rezultat skidanja (decrementSizeStock) → stanje za upis.
export const takenState = (done: boolean | undefined): StockState => (done ? "taken" : "none");

// "changed" = broj je promijenjen; "empty" = već je 0 (nema se što skinuti); "untracked" = broj nije upisan (ili greška).
type Adjusted = "changed" | "empty" | "untracked";

const nextCount = (n: number, qty: number, sign: 1 | -1): number | null => (sign < 0 && n <= 0 ? null : Math.max(0, n + sign * qty));

// Ukupna zaliha proizvoda bez veličina (null = nepoznato → ne izmišlja zalihu).
async function adjustTotal(slug: string, qty: number, sign: 1 | -1): Promise<Adjusted> {
  try {
    const row = await prisma.customProduct.findUnique({ where: { slug }, select: { stock: true } });
    if (typeof row?.stock !== "number") return "untracked";
    const next = nextCount(row.stock, qty, sign);
    if (next === null) return "empty";
    await prisma.customProduct.update({ where: { slug }, data: { stock: next } });
    return "changed";
  } catch (e) {
    console.error(`[stock] ${sign < 0 ? "decrement" : "increment"} failed`, slug, "(paket)", e);
    return "untracked";
  }
}

// Zaliha jedne veličine: custom proizvod (npr. streetwear, mystery) ima svoj zapis;
// statični dres mijenja SAMO ako već postoji override sa sizeStock-om.
async function adjustSize(slug: string, size: string, qty: number, sign: 1 | -1): Promise<Adjusted> {
  try {
    const custom = await prisma.customProduct.findUnique({ where: { slug }, select: { sizeStock: true } });
    const row = custom ?? (await prisma.productOverride.findUnique({ where: { slug }, select: { sizeStock: true } }));
    const s = parseStock(row?.sizeStock ?? null);
    if (typeof s[size] !== "number") return "untracked";
    const next = nextCount(s[size], qty, sign);
    if (next === null) return "empty";
    const data = { sizeStock: JSON.stringify({ ...s, [size]: next }) };
    if (custom) await prisma.customProduct.update({ where: { slug }, data });
    else await prisma.productOverride.update({ where: { slug }, data });
    return "changed";
  } catch (e) {
    console.error(`[stock] ${sign < 0 ? "decrement" : "increment"} failed`, slug, size, e);
    return "untracked";
  }
}

// Zajednička logika: sign -1 = skini (narudžba), sign +1 = vrati (otkaz/povrat).
// Dira SAMO veličine koje već imaju upisan broj — ista pravila kao kod skidanja,
// pa se nikad ne "izmisli" zaliha za veličinu koja se ne prati.
// Vraća po stavci je li zaliha stvarno promijenjena (za zapis stockState).
async function adjustSizeStock(items: OrderedItem[] | undefined | null, sign: 1 | -1): Promise<boolean[]> {
  const done: boolean[] = (items ?? []).map(() => false);
  if (!process.env.DATABASE_URL || !items?.length) return done;

  let changed = false;
  for (const [idx, it] of items.entries()) {
    const slug = (it.slug || "").trim();
    const size = (it.size || "").trim();
    const qty = Math.max(1, it.quantity || 1);
    if (!slug) continue;

    // Poklon paket bez dresa nema veličine — zaliha je ukupni CustomProduct.stock.
    if (isPaketSlug(slug) && !isPaketKitSlug(slug)) {
      if (!size) done[idx] = (await adjustTotal(slug, qty, sign)) === "changed";
      changed ||= done[idx];
      continue;
    }

    if (!size) continue;

    // Paket s dresom: skida se dres koji je u njemu (zajednička zaliha)…
    const sized = await adjustSize(paketJerseySlug(slug) ?? slug, size, qty, sign);
    // …i isti set igračaka kao paket bez dresa (ako mu je upisana količina).
    const toys = isPaketKitSlug(slug) ? await adjustTotal(paketBaseSlug(slug), qty, sign) : "untracked";
    changed ||= sized === "changed" || toys === "changed";
    // Dres s 0 se NE broji kao skinut (otkaz bi izmislio komad). Ako se dres ne prati, odlučuje set.
    done[idx] = sized === "changed" || (sized === "untracked" && toys === "changed");
  }
  // Trgovina drži zalihe u kešu do 1 h — bez ovoga bi rasprodana veličina još
  // izgledala dostupnom (i provjera na blagajni bi je propustila).
  if (changed) bustCache("products");
  return done;
}

export async function decrementSizeStock(items: OrderedItem[] | undefined | null): Promise<boolean[]> {
  return adjustSizeStock(items, -1);
}

// Vraćanje zalihe kad je narudžba otkazana / vraćena (paket se vratio).
export async function incrementSizeStock(items: OrderedItem[] | undefined | null): Promise<boolean[]> {
  return adjustSizeStock(items, 1);
}

// Admin stavke (imaju id): skini zalihu i zapiši po stavci je li stvarno skinuta.
export async function takeStockForItems(items: { id: string; slug: string | null; size: string | null; quantity: number }[]): Promise<void> {
  const list = items.filter((it) => it.slug);
  if (!list.length) return;
  const done = await decrementSizeStock(list);
  await markStockTaken(list.map((it) => it.id), done);
}

// Admin stavke: vrati zalihu SAMO za one koje su je (vjerojatno) skinule. Vraćene se
// označe "returned" (poništenje otkaza ih ponovno skida); ostale ostaju kakve jesu pa ih
// poništenje NE skida (nikad nisu ni otišle sa zalihe).
export async function returnStockForItems(
  items: { id: string; slug: string | null; size: string | null; quantity: number; stockState: string | null }[],
  orderCreatedAt: Date,
  opts: { mark?: boolean } = {}
): Promise<string[]> {
  const list = items.filter((it) => it.slug && stockWasTaken(it, orderCreatedAt));
  if (!list.length) return [];
  const done = await incrementSizeStock(list);
  const ids = list.filter((_, i) => done[i]).map((it) => it.id);
  if (opts.mark === false) return ids; // obrisane stavke — nema što označiti
  if (ids.length) await prisma.orderItem.updateMany({ where: { id: { in: ids } }, data: { stockState: "returned" } }).catch((e) => console.error("[stock] mark failed", e));
  return ids;
}

async function markStockTaken(ids: string[], done: boolean[]) {
  const yes = ids.filter((_, i) => done[i]);
  const no = ids.filter((_, i) => !done[i]);
  try {
    if (yes.length) await prisma.orderItem.updateMany({ where: { id: { in: yes } }, data: { stockState: "taken" } });
    if (no.length) await prisma.orderItem.updateMany({ where: { id: { in: no } }, data: { stockState: "none" } });
  } catch (e) {
    console.error("[stock] mark failed", e);
  }
}

// Za admin rute: otkaz/povrat (+1) vrati zalihu stavkama koje su je skinule; poništenje
// otkaza (-1) ponovno skine i zapiše što je stvarno skinuto. Zvati SAMO nakon stvarnog
// prijelaza statusa (updateMany count === 1), da dvoklik ne promijeni zalihu dvaput.
// Best-effort — nikad ne baca, ne ruši akciju. Stavke bez sluga (slobodan tekst) se preskaču.
// Vraća id-eve stavki kojima je zaliha STVARNO vraćena (samo za +1; inače prazno).
export async function adjustOrderStock(orderId: string, sign: 1 | -1): Promise<string[]> {
  try {
    const order = await prisma.order.findUnique({
      where: { id: orderId },
      select: { createdAt: true, items: { select: { id: true, slug: true, size: true, quantity: true, stockState: true } } }
    });
    if (!order) return [];
    const items = order.items.map((it) => ({ ...it, quantity: it.quantity || 1 }));
    if (sign > 0) return await returnStockForItems(items, order.createdAt);
    // Poništenje otkaza/povrata: ponovno skini SAMO ono što je otkaz stvarno vratio.
    await takeStockForItems(items.filter((it) => it.stockState === "returned"));
  } catch (e) {
    console.error("[stock] adjustOrderStock failed", orderId, sign, e);
  }
  return [];
}
