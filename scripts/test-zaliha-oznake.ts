// Oznake "rasprodano", spremanje zalihe iz admina i zajednička zaliha u košarici (bez prave baze):
//   npx tsx --require ./scripts/server-only-stub.cjs scripts/test-zaliha-oznake.ts
import { getJerseySizeOptions, jerseys, type Jersey } from "../lib/data/jerseys";
import { customToJersey, linkPaketRow, overrideRowToJersey } from "../lib/data/product-overrides";
import { cartShortages } from "../lib/paket-stock";
import { prisma } from "../lib/prisma";
import { applyStockForm, reopenSizes } from "../lib/sold-marks";
import { adjustOrderStock, decrementSizeStock } from "../lib/stock";

const custom: Record<string, any> = {};
const overrides: Record<string, any> = {};
const fake = (t: Record<string, any>) => ({
  findUnique: async ({ where }: any) => (t[where.slug] ? { ...t[where.slug] } : null),
  update: async ({ where, data }: any) => void Object.assign(t[where.slug], data)
});
Object.defineProperty(prisma, "customProduct", { value: fake(custom) });
Object.defineProperty(prisma, "productOverride", { value: fake(overrides) });
let line: any;
Object.defineProperty(prisma, "order", { value: { findUnique: async () => ({ createdAt: new Date("2026-12-10"), items: [{ ...line }] }) } });
Object.defineProperty(prisma, "orderItem", { value: { updateMany: async ({ data }: any) => void Object.assign(line, data) } });

let failed = 0;
function eq(name: string, got: unknown, want: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(ok ? "OK  " : "PALO", name, ok ? "" : `${JSON.stringify(got)} != ${JSON.stringify(want)}`);
}
const KIT = "poklon-paket-ronaldo-real-s-dresom";
const TOYS = "poklon-paket-ronaldo-real";
const DRES = "real-ronaldo-2018";
const base = { ...jerseys.find((j) => j.slug === DRES)!, outOfStock: undefined, soldOutSizes: [], sizeStock: undefined, stock: undefined } as Jersey;
const canBuy = (p: Jersey, s: string) => {
  const o = getJerseySizeOptions(p);
  return p.outOfStock !== "all" && !o.soldOutSizes.includes(s) && !(o.kids.includes(s) ? o.kidsOutOfStock : o.adultsOutOfStock);
};
const kitRow = (slug: string, stock: number | null) => ({ id: slug, slug, category: "paket", klub: "Real", igrac: "Ronaldo", liga: "x", price: 45, retro: false, vel: slug === KIT ? "Djeca: 104-176" : "Bez veličine", badge: null, stock, sizeStock: null, outOfStock: null, soldOutSizes: null, sizes: null, description: null, images: "[]", hidden: false });

async function main() {
  // --- povrat i otkaz
  for (const [oos, sold] of [["", "128,140"], ["kids", ""], ["all", ""]] as const) {
    overrides[DRES] = { sizeStock: '{"140":0,"M":0}', soldOutSizes: sold, outOfStock: oos };
    custom[KIT] = kitRow(KIT, null); custom[TOYS] = kitRow(TOYS, null);
    line = { id: "1", slug: DRES, size: "140", quantity: 1, igrac: "R", stockState: "taken" };
    await adjustOrderStock("x", 1);
    const p = overrideRowToJersey(base, overrides[DRES]);
    eq(`povrat otvara samo vraćenu veličinu (oznaka "${oos || sold}")`, [canBuy(p, "140"), canBuy(p, "128"), canBuy(p, "M"), overrides[DRES].sizeStock], [true, false, false, '{"140":1,"M":0}']);
    const kit = linkPaketRow(custom[KIT], new Map(Object.entries(custom)), new Map(Object.entries(overrides)));
    eq("  isti povrat otvara i set", [canBuy(kit, "140"), canBuy(kit, "128")], [true, false]);
    await adjustOrderStock("x", -1);
    eq("  poništenje opet zatvara oboje", [canBuy(overrideRowToJersey(base, overrides[DRES]), "140"), canBuy(linkPaketRow(custom[KIT], new Map(Object.entries(custom)), new Map(Object.entries(overrides))), "140")], [false, false]);
  }
  overrides[DRES] = { sizeStock: '{"140":2}', soldOutSizes: "140", outOfStock: "" };
  line = { id: "1", slug: DRES, size: "140", quantity: 1, igrac: "R", stockState: "taken" };
  await adjustOrderStock("x", 1);
  eq("ručno zaustavljena prodaja (broj > 0) ostaje zaustavljena", overrides[DRES], { sizeStock: '{"140":3}', soldOutSizes: "140", outOfStock: "" });

  // --- set i dres: zadnji komad u oba smjera
  for (const slug of [KIT, DRES]) {
    overrides[DRES] = { sizeStock: '{"140":1}', soldOutSizes: "", outOfStock: "" };
    await decrementSizeStock([{ slug, size: "140" }]);
    const kit = linkPaketRow(custom[KIT], new Map(Object.entries(custom)), new Map(Object.entries(overrides)));
    eq(`prodan zadnji ${slug === KIT ? "set" : "dres"} → nema ni dresa ni seta`, [canBuy(overrideRowToJersey(base, overrides[DRES]), "140"), canBuy(kit, "140")], [false, false]);
  }

  // --- košarica
  const cart = (stock140: number, toys: number | null, ...list: string[]) => {
    const products: Record<string, Jersey> = { [DRES]: { ...base, sizeStock: { "140": stock140 } }, [KIT]: { ...customToJersey(kitRow(KIT, null)), sizeStock: { "140": stock140 }, toysStock: toys }, [TOYS]: customToJersey(kitRow(TOYS, toys)) };
    return cartShortages(list.map((slug) => ({ slug, size: slug === TOYS ? "" : "140" })), (s) => products[s]).length;
  };
  eq("dres + set, 1 komad → odbij", cart(1, null, DRES, KIT), 1);
  eq("dres + set, 2 komada → prolazi", cart(2, null, DRES, KIT), 0);
  eq("dva ista dresa, 1 komad → odbij", cart(1, null, DRES, DRES), 1);
  eq("set s dresom + set bez, 1 set igračaka → odbij", cart(5, 1, KIT, TOYS), 1);
  eq("set bez upisane količine → prolazi", cart(5, null, KIT, TOYS, TOYS), 0);

  // --- spremanje u Proizvodima
  const cur = { ...base, sizeStock: { "140": 0, "152": 2 }, soldOutSizes: ["140"], outOfStock: undefined } as Jersey;
  const st = (sizeStock: Record<string, number>, soldOutSizes: string[] = ["140"], outOfStock = "", stock: number | null = null) => ({ stock, sizeStock, soldOutSizes, outOfStock });
  const open = st({ "140": 0, "152": 2 });
  eq("ručni upis 0 → 2 skida oznaku", applyStockForm(cur, st({ "140": 2, "152": 2 }), open), st({ "140": 2, "152": 2 }, []));
  eq("stari klijent bez base: isto", applyStockForm(cur, st({ "140": 2, "152": 2 }), null), st({ "140": 2, "152": 2 }, []));
  eq("samo cijena → ništa se ne mijenja", applyStockForm(cur, open, open), open);
  eq("otvoren obrazac ne vraća prodani komad", applyStockForm({ ...cur, sizeStock: { "140": 0, "152": 1 } }, st({ "140": 1, "152": 2 }), open), st({ "140": 1, "152": 1 }, []));
  eq("otvoren obrazac ne poništava povrat", applyStockForm({ ...cur, sizeStock: { "140": 1, "152": 2 }, soldOutSizes: [] }, open, open), st({ "140": 1, "152": 2 }, []));
  eq("admin sam označi rasprodano uz veći broj", applyStockForm(cur, st({ "140": 0, "152": 3 }, ["140", "152"]), open), st({ "140": 0, "152": 3 }, ["140", "152"]));
  eq("admin označi djecu rasprodano uz veći broj", applyStockForm(cur, st({ "140": 3, "152": 2 }, ["140"], "kids"), open).outOfStock, "kids");
  eq("obrisan broj ostaje obrisan", applyStockForm(cur, st({ "140": 0 }), open).sizeStock, { "140": 0 });
  const kids = applyStockForm({ ...cur, soldOutSizes: [], outOfStock: "kids" } as Jersey, st({ "140": 1, "152": 2 }, [], "kids"), st({ "140": 0, "152": 2 }, [], "kids"));
  eq("djeca rasprodana, upis 140 → otvara samo 140", [kids.outOfStock, kids.soldOutSizes.includes("140"), kids.soldOutSizes.includes("152")], ["", false, true]);
  eq("neoznačena veličina → nema promjene", reopenSizes(cur, ["152"]), null);

  const add = applyStockForm({ ...cur, soldOutSizes: [], outOfStock: "kids", customSizes: ["122", "140", "M"] } as Jersey, st({ "122": 2 }, [], "kids"), st({}, [], "kids"));
  eq("nova veličina uz oznaku djeca → kupiva", [add.outOfStock, add.soldOutSizes], ["", ["140"]]);
  // --- količina seta igračaka
  const toys = (stock: number, oos?: string) => ({ ...customToJersey(kitRow(TOYS, stock)), outOfStock: oos }) as Jersey;
  eq("otvoren obrazac ne vraća prodani set", applyStockForm(toys(0), st({}, [], "", 1), st({}, [], "", 1)).stock, 0);
  eq("upis 0 → 5 setova skida oznaku", [applyStockForm(toys(0, "all"), st({}, [], "all", 5), st({}, [], "all", 0))].map((r) => [r.stock, r.outOfStock]), [[5, ""]]);
  eq("prazno polje = bez ograničenja", applyStockForm(toys(3), st({}, [], "", null), st({}, [], "", 3)).stock, null);
  custom[TOYS] = { ...kitRow(TOYS, 0), outOfStock: "all", hidden: true };
  line = { id: "1", slug: TOYS, size: "", quantity: 1, igrac: "R", stockState: "taken" };
  await adjustOrderStock("x", 1);
  eq("povrat seta skida oznaku", [custom[TOYS].stock, custom[TOYS].outOfStock], [1, ""]);
  eq("skriven paket bez dresa i dalje broji setove", linkPaketRow(custom[KIT], new Map(Object.entries(custom)), new Map(Object.entries(overrides))).toysStock, 1);

  console.log(failed ? `PALO: ${failed}` : "SVE PROŠLO");
  process.exitCode = failed ? 1 : 0;
}
void main();
