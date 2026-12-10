// Provjera zajedničke zalihe paketa i dresa na LAŽNOJ bazi (prava se ne dira):
//   npx tsx --require ./scripts/server-only-stub.cjs scripts/test-paket-zaliha.ts
import { getJerseySizeOptions, isPurchasable, jerseys, type Jersey } from "../lib/data/jerseys";
import { paketJerseySlug } from "../lib/paket";
import { linkPaketStock } from "../lib/paket-stock";
import { prisma } from "../lib/prisma";
import { adjustOrderStock, decrementSizeStock } from "../lib/stock";

const custom: Record<string, any> = {};
const overrides: Record<string, any> = {};
const fake = (t: Record<string, any>) => ({
  findUnique: async ({ where }: any) => (t[where.slug] ? { ...t[where.slug] } : null),
  update: async ({ where, data }: any) => void Object.assign(t[where.slug], data)
});
Object.defineProperty(prisma, "customProduct", { value: fake(custom) });
Object.defineProperty(prisma, "productOverride", { value: fake(overrides) });

const KIT = "poklon-paket-ronaldo-real-s-dresom";
const TOYS = "poklon-paket-ronaldo-real";
const JERSEY = "real-ronaldo-2018";

// Jedna lažna narudžba: web skidanje → upis stanja → otkaz → poništenje otkaza.
type Line = { id: string; slug: string; size: string; quantity: number; stockState: string | null };
let lines: Line[] = [];
Object.defineProperty(prisma, "order", { value: { findUnique: async () => ({ createdAt: new Date("2026-12-10"), items: lines.map((l) => ({ ...l })) }) } });
Object.defineProperty(prisma, "orderItem", {
  value: { updateMany: async ({ where, data }: any) => void lines.filter((l) => where.id.in.includes(l.id)).forEach((l) => Object.assign(l, data)) }
});
const states = () => lines.map((l) => l.stockState);
async function order(...slugs: string[]) {
  lines = slugs.map((slug, i) => ({ id: String(i), slug, size: slug === TOYS ? "" : "140", quantity: 1, stockState: null }));
  const done = await decrementSizeStock(lines);
  lines.forEach((l, i) => (l.stockState = done[i]));
  return states();
}
const cancel = async () => (await adjustOrderStock("x", 1), states());
const undo = async () => (await adjustOrderStock("x", -1), states());

let failed = 0;
function eq(name: string, got: unknown, want: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(ok ? "OK  " : "PALO", name, ok ? "" : `${JSON.stringify(got)} != ${JSON.stringify(want)}`);
}
function reset(sizes: Record<string, number>, toys: number | null) {
  overrides[JERSEY] = { sizeStock: JSON.stringify(sizes) };
  custom[KIT] = { sizeStock: '{"140":9}', stock: null };
  custom[TOYS] = { sizeStock: null, stock: toys };
}
const left = () => JSON.parse(overrides[JERSEY].sizeStock) as Record<string, number>;

async function main() {
  reset({ "140": 1 }, null);
  eq("paket skida dres, ne svoju kopiju", [await order(KIT), left(), custom[KIT].sizeStock, custom[TOYS].stock], [["taken-dres"], { "140": 0 }, '{"140":9}', null]);
  eq("zadnji komad se ne skida dvaput", await decrementSizeStock([{ slug: JERSEY, size: "140" }]), ["none"]);
  custom[TOYS].stock = 5; // Igor naknadno upiše količinu seta
  eq("otkaz vraća samo dres, ne izmišlja set", [await cancel(), left(), custom[TOYS].stock], [["returned-dres"], { "140": 1 }, 5]);
  eq("dvostruki otkaz ne vraća ništa", [await cancel(), left()], [["returned-dres"], { "140": 1 }]);
  eq("poništenje otkaza skida samo dres", [await undo(), left(), custom[TOYS].stock], [["taken-dres"], { "140": 0 }, 5]);

  reset({ "140": 2 }, 3);
  eq("obje varijante troše isti set igračaka", [await order(KIT, TOYS), left(), custom[TOYS].stock], [["taken", "taken"], { "140": 1 }, 1]);
  eq("otkaz vraća oboje", [await cancel(), left(), custom[TOYS].stock], [["returned", "returned"], { "140": 2 }, 3]);
  eq("poništenje otkaza skida oboje", [await undo(), left(), custom[TOYS].stock], [["taken", "taken"], { "140": 1 }, 1]);

  reset({ "140": 2 }, 1);
  eq("zadnji set, dvije stavke", [await order(TOYS, KIT), left(), custom[TOYS].stock], [["taken", "taken-dres"], { "140": 1 }, 0]);
  eq("otkaz ne izmišlja drugi set", [await cancel(), left(), custom[TOYS].stock], [["returned", "returned-dres"], { "140": 2 }, 1]);

  reset({ "140": 1 }, 3);
  eq("zadnji dres, dva paketa", [await order(KIT, KIT), left(), custom[TOYS].stock], [["taken", "taken-set"], { "140": 0 }, 1]);
  eq("otkaz vraća oba seta i jedan dres", [await cancel(), left(), custom[TOYS].stock], [["returned", "returned-set"], { "140": 1 }, 3]);

  reset({ "152": 4 }, 2);
  eq("veličina bez broja, set se prati", [await order(KIT), left(), custom[TOYS].stock], [["taken-set"], { "152": 4 }, 1]);
  overrides[JERSEY].sizeStock = '{"140":5}';
  eq("otkaz ne dira naknadno upisan dres", [await cancel(), left(), custom[TOYS].stock], [["returned-set"], { "140": 5 }, 2]);

  reset({ "140": 1 }, null);
  eq("običan dres kao prije", [await order(JERSEY), left(), await cancel(), left(), await undo(), left()], [["taken"], { "140": 0 }, ["returned"], { "140": 1 }, ["taken"], { "140": 0 }]);
  lines = [{ id: "0", slug: JERSEY, size: "140", quantity: 1, stockState: null }];
  eq("stara stavka bez zapisa se vraća kao prije", [await cancel(), left()], [["returned"], { "140": 1 }]);
  custom.sw = { sizeStock: '{"M":2}' };
  eq("streetwear kao prije", [await decrementSizeStock([{ slug: "sw", size: "M", quantity: 2 }]), custom.sw.sizeStock], [["taken"], '{"M":0}']);
  eq("nepoznat slug", await decrementSizeStock([{ slug: "xx", size: "M" }, { slug: null, size: "M" }]), ["none", "none"]);

  const kit = { id: 1, slug: KIT, category: "paket", klub: "R", igrac: "x", liga: "", retro: false, vel: "Djeca: 104-176", sizeStock: { "140": 9 } } as Jersey;
  const base = jerseys.find((j) => j.slug === JERSEY)!;
  const link = (j: Partial<Jersey> | null, toys?: { stock: number | null }) => linkPaketStock(kit, () => (j ? { ...base, ...j } : undefined), () => toys);
  eq("paket čita samo dječje veličine dresa", link({ sizeStock: { "140": 0, "152": 2, M: 5 } }).sizeStock, { "140": 0, "152": 2 });
  eq("ručno rasprodana veličina dresa", getJerseySizeOptions(link({ sizeStock: { "140": 2 }, soldOutSizes: ["140"] })).soldOutSizes.includes("140"), true);
  eq("djeca rasprodana → paket rasprodan", isPurchasable(link({ outOfStock: "kids", sizeStock: { "152": 2 } })), false);
  eq("odrasli rasprodani → paket i dalje ide", isPurchasable(link({ outOfStock: "adults", sizeStock: { "152": 2 } })), true);
  eq("dres obrisan → paket rasprodan", isPurchasable(link(null)), false);
  eq("set igračaka na 0 → paket rasprodan", isPurchasable(link({ sizeStock: { "152": 2 } }, { stock: 0 })), false);
  eq("staro označavanje na paketu ne blokira", linkPaketStock({ ...kit, soldOutSizes: ["152"] }, () => ({ ...base, sizeStock: { "152": 2 }, outOfStock: undefined, soldOutSizes: [] }), () => undefined).soldOutSizes!.includes("152"), false);
  eq("set bez broja ne blokira", isPurchasable(link({ sizeStock: { "152": 2 } }, { stock: null })), true);

  const sets = ["modric-hrvatska", "modric-milan", "kane-bayern", "ronaldo-portugal", "ronaldo-real", "messi-miami", "messi-argentina", "mbappe-real", "vini-jr", "yamal-barcelona", "yamal-barcelona-crni"];
  eq("svih 11 setova ima svoj dres", sets.filter((s) => !paketJerseySlug(`poklon-paket-${s}-s-dresom`)), []);

  console.log(failed ? `PALO: ${failed}` : "SVE PROŠLO");
  process.exitCode = failed ? 1 : 0;
}
void main();
