import { getJerseySizeOptions, trenirkaSizes, type Jersey } from "@/lib/data/jerseys";
import { isSizelessPaket } from "@/lib/paket";

// Oznaka "rasprodano" (po veličini ili "sve/odrasli/djeca") jača je od broja komada, pa bi
// veličina koja se vrati s 0 na 1 (povrat paketa, ručni upis) ostala rasprodana u dućanu
// (Igor 11.12.: "vratila se roba, a nije vraćena na stanje"). Ovdje se oznaka miče SAMO s
// veličina koje su upravo dobile komade; sve ostale ostaju označene kako su i bile.

export type SoldMarks = { soldOutSizes: string[]; outOfStock: string };

// null = nijedna od tih veličina nije bila označena (nema se što mijenjati).
export function reopenSizes(product: Jersey, reopened: string[]): SoldMarks | null {
  const o = getJerseySizeOptions({ ...product, soldOutSizes: undefined, outOfStock: undefined });
  // Trenirka: dućan nudi samo upisane veličine, a oznaka "sve" vrijedi za cijeli raspon.
  const adults = product.category === "trenirka" && !product.customSizes?.length ? [...trenirkaSizes] : o.adults;
  const oos = product.outOfStock ?? "";
  const segment = oos === "all" ? [...adults, ...o.kids] : oos === "adults" ? adults : oos === "kids" ? o.kids : [];
  const marked = product.soldOutSizes ?? [];
  const inSegment = reopened.some((s) => segment.includes(s));
  if (!inSegment && !reopened.some((s) => marked.includes(s))) return null;
  // Skupna oznaka se raspiše na pojedine veličine, da se ostale ne otvore zajedno s ovom.
  const all = inSegment ? Array.from(new Set([...marked, ...segment])) : marked;
  return { soldOutSizes: all.filter((s) => !reopened.includes(s)), outOfStock: inSegment ? "" : oos };
}

type StockForm = { sizeStock: Record<string, number>; soldOutSizes: string[]; outOfStock: string; stock: number | null };

// Spremanje iz admina (Proizvodi). `base` = što je obrazac učitao, `form` = što je poslao,
// `current` = proizvod kakav je SADA u bazi. Mijenja se samo ono što je admin stvarno promijenio:
// obrazac otvoren satima inače bi vratio stari broj preko prodaje ili povrata iz međuvremena.
export function applyStockForm(current: Jersey, form: StockForm, base: StockForm | null): StockForm {
  const now = current.sizeStock ?? {};
  const nowTotal = current.stock ?? null;
  const from = base ?? { sizeStock: now, soldOutSizes: current.soldOutSizes ?? [], outOfStock: current.outOfStock ?? "", stock: nowTotal };
  // Ukupna količina (kod paketa bez dresa = broj setova igračaka, jedini brojač).
  const stock = base && form.stock === base.stock ? nowTotal : form.stock;
  const sizeStock: Record<string, number> = {};
  for (const s of new Set([...Object.keys(now), ...Object.keys(form.sizeStock)])) {
    const n = base && form.sizeStock[s] === base.sizeStock[s] ? now[s] : form.sizeStock[s];
    if (n !== undefined) sizeStock[s] = n;
  }
  const toggled = (s: string) => form.soldOutSizes.includes(s) !== from.soldOutSizes.includes(s);
  const soldNow = current.soldOutSizes ?? [];
  const soldOutSizes = Array.from(new Set([...soldNow, ...form.soldOutSizes])).filter((s) => (toggled(s) ? form.soldOutSizes : soldNow).includes(s));
  const oosChanged = form.outOfStock !== from.outOfStock;
  const outOfStock = oosChanged ? form.outOfStock : current.outOfStock ?? "";
  // Upisano više komada nego prije → veličina ide u prodaju, osim ako ju je admin u istom spremanju sam označio.
  const raised = Object.keys(sizeStock).filter((s) => sizeStock[s] > (now[s] ?? 0) && !(toggled(s) && form.soldOutSizes.includes(s)));
  const marked = { ...current, sizeStock, soldOutSizes, outOfStock: (oosChanged ? undefined : outOfStock || undefined) as Jersey["outOfStock"] };
  const open = raised.length ? reopenSizes(marked, raised) : null;
  // Paket bez dresa nema veličina: više setova nego prije skida oznaku "sve rasprodano".
  if (!oosChanged && isSizelessPaket(current) && (stock ?? 0) > (nowTotal ?? 0)) return { sizeStock, soldOutSizes, outOfStock: "", stock };
  return { stock, sizeStock, soldOutSizes: open?.soldOutSizes ?? soldOutSizes, outOfStock: oosChanged ? outOfStock : open?.outOfStock ?? outOfStock };
}
