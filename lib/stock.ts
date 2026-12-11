import "server-only";

import { bustCache } from "@/lib/cache-tags";
import { getJerseyBySlug } from "@/lib/data/jerseys";
import { customRowToJersey, overrideRowToJersey } from "@/lib/data/product-overrides";
import { isPaketKitSlug, isPaketSlug, paketBaseSlug, paketJerseySlug } from "@/lib/paket";
import { prisma } from "@/lib/prisma";
import { reopenSizes } from "@/lib/sold-marks";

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

// Stanje zalihe stavke (OrderItem.stockState). Paket s dresom ima DVA brojača (veličina dresa i set
// igračaka) pa se pamti i koji je dio stvarno skinut: sufiks "-dres" ili "-set"; bez sufiksa = sve.
// Otkaz vraća samo taj dio, a poništenje otkaza skida samo ono što je otkaz vratio.
type Part = "all" | "dres" | "set";
type Moved = Part | "none";
type Suffix = "" | "-dres" | "-set";
export type StockState = `taken${Suffix}` | `returned${Suffix}` | "none";
const suffixOf = (m: Part): Suffix => (m === "all" ? "" : `-${m}`);
const partOf = (state: string | null | undefined): Part => (state?.endsWith("-dres") ? "dres" : state?.endsWith("-set") ? "set" : "all");
const takenState = (m: Moved): StockState => (m === "none" ? "none" : `taken${suffixOf(m)}`);

// Je li stavka (vjerojatno) skinula zalihu.
export function stockWasTaken(it: { stockState?: string | null }, orderCreatedAt: Date): boolean {
  if (it.stockState) return it.stockState.startsWith("taken");
  return orderCreatedAt >= STOCK_TRACKING_SINCE;
}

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
    // Vraćen set kad je bio na 0 → makni i oznaku "sve rasprodano" (kao kod veličina).
    await prisma.customProduct.update({ where: { slug }, data: { stock: next, ...(sign > 0 && row.stock <= 0 ? { outOfStock: "" } : {}) } });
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
    const custom = await prisma.customProduct.findUnique({ where: { slug } });
    const row = custom ?? (await prisma.productOverride.findUnique({ where: { slug } }));
    const s = parseStock(row?.sizeStock ?? null);
    if (typeof s[size] !== "number") return "untracked";
    const next = nextCount(s[size], qty, sign);
    if (next === null) return "empty";
    // Vraćen komad veličine koja je bila na 0 → makni i oznaku "rasprodano", inače se ne bi prodavala.
    const base = getJerseyBySlug(slug);
    const product = sign > 0 && s[size] <= 0 ? (custom ? customRowToJersey(custom) : base && overrideRowToJersey(base, row)) : undefined;
    const marks = product && reopenSizes(product, [size]);
    const data = {
      sizeStock: JSON.stringify({ ...s, [size]: next }),
      ...(marks ? { soldOutSizes: marks.soldOutSizes.join(","), outOfStock: marks.outOfStock } : {})
    };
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
// parts[i] = koji dio paketa s dresom dirati (bez toga oba). Vraća po stavci što je stvarno promijenjeno.
async function adjustSizeStock(items: OrderedItem[] | undefined | null, sign: 1 | -1, parts?: Part[]): Promise<Moved[]> {
  const done: Moved[] = (items ?? []).map(() => "none");
  if (!process.env.DATABASE_URL || !items?.length) return done;

  let changed = false;
  for (const [idx, it] of items.entries()) {
    const slug = (it.slug || "").trim();
    const size = (it.size || "").trim();
    const qty = Math.max(1, it.quantity || 1);
    if (!slug) continue;

    // Poklon paket bez dresa nema veličine — zaliha je ukupni CustomProduct.stock.
    if (isPaketSlug(slug) && !isPaketKitSlug(slug)) {
      if (!size && (await adjustTotal(slug, qty, sign)) === "changed") done[idx] = "all";
      changed ||= done[idx] !== "none";
      continue;
    }

    if (!size) continue;

    const kit = isPaketKitSlug(slug);
    const part: Part = kit ? parts?.[idx] ?? "all" : "all";
    // Paket s dresom: skida se dres koji je u njemu (zajednička zaliha)…
    const sized = part !== "set" && (await adjustSize(paketJerseySlug(slug) ?? slug, size, qty, sign)) === "changed";
    // …i isti set igračaka kao paket bez dresa (ako mu je upisana količina).
    const toys = kit && part !== "dres" && (await adjustTotal(paketBaseSlug(slug), qty, sign)) === "changed";
    changed ||= sized || toys;
    // Broj koji je već 0 ili nije upisan se NE broji kao skinut (otkaz bi izmislio komad).
    done[idx] = !kit ? (sized ? "all" : "none") : sized && toys ? "all" : sized ? "dres" : toys ? "set" : "none";
  }
  // Trgovina drži zalihe u kešu do 1 h — bez ovoga bi rasprodana veličina još
  // izgledala dostupnom (i provjera na blagajni bi je propustila).
  if (changed) bustCache("products");
  return done;
}

// Skidanje za novu narudžbu → po stavci stanje za upis u OrderItem.stockState.
export async function decrementSizeStock(items: OrderedItem[] | undefined | null): Promise<StockState[]> {
  return (await adjustSizeStock(items, -1)).map(takenState);
}

// Admin stavke (imaju id): skini zalihu i zapiši po stavci je li stvarno skinuta.
export async function takeStockForItems(items: { id: string; slug: string | null; size: string | null; quantity: number; stockState?: string | null }[]): Promise<void> {
  const list = items.filter((it) => it.slug);
  if (!list.length) return;
  // Poništenje otkaza skida samo vraćeni dio; nova ili promijenjena stavka sve.
  const moved = await adjustSizeStock(list, -1, list.map((it) => (it.stockState?.startsWith("returned") ? partOf(it.stockState) : "all")));
  await markStock(list.map((it, i) => ({ id: it.id, state: takenState(moved[i]) })));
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
  const moved = await adjustSizeStock(list, 1, list.map((it) => partOf(it.stockState)));
  const marks = list.flatMap((it, i) => {
    const m = moved[i];
    return m === "none" ? [] : [{ id: it.id, state: `returned${suffixOf(m)}` as StockState }];
  });
  if (opts.mark !== false) await markStock(marks); // obrisane stavke nema što označiti
  // Vraćen samo set igračaka (dres se nije pratio) → ne javljaj "vraćeno na stanje", dres treba ručno.
  return marks.filter((m) => m.state !== "returned-set").map((m) => m.id);
}

async function markStock(marks: { id: string; state: StockState }[]) {
  const byState = new Map<StockState, string[]>();
  for (const { id, state } of marks) byState.set(state, [...(byState.get(state) ?? []), id]);
  try {
    for (const [stockState, ids] of Array.from(byState)) await prisma.orderItem.updateMany({ where: { id: { in: ids } }, data: { stockState } });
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
    await takeStockForItems(items.filter((it) => it.stockState?.startsWith("returned")));
  } catch (e) {
    console.error("[stock] adjustOrderStock failed", orderId, sign, e);
  }
  return [];
}
