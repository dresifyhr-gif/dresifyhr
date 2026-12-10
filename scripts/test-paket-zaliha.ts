// Provjera zajedničke zalihe paketa i dresa na LAŽNOJ bazi (prava se ne dira):
//   npx tsx --require ./scripts/server-only-stub.cjs scripts/test-paket-zaliha.ts
import { getJerseySizeOptions, isPurchasable, jerseys, type Jersey } from "../lib/data/jerseys";
import { paketJerseySlug } from "../lib/paket";
import { linkPaketStock } from "../lib/paket-stock";
import { prisma } from "../lib/prisma";
import { decrementSizeStock, incrementSizeStock } from "../lib/stock";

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
  eq("paket skida dres, ne svoju kopiju", [await decrementSizeStock([{ slug: KIT, size: "140" }]), left(), custom[KIT].sizeStock, custom[TOYS].stock], [[true], { "140": 0 }, '{"140":9}', null]);
  eq("zadnji komad se ne skida dvaput", await decrementSizeStock([{ slug: JERSEY, size: "140" }]), [false]);
  eq("povrat paketa vraća dres", [await incrementSizeStock([{ slug: KIT, size: "140" }]), left()], [[true], { "140": 1 }]);

  reset({ "140": 2 }, 3);
  await decrementSizeStock([{ slug: KIT, size: "140" }, { slug: TOYS, size: "" }]);
  eq("obje varijante troše isti set igračaka", [left(), custom[TOYS].stock], [{ "140": 1 }, 1]);
  await incrementSizeStock([{ slug: KIT, size: "140" }, { slug: TOYS, size: "" }]);
  eq("povrat vraća i set", [left(), custom[TOYS].stock], [{ "140": 2 }, 3]);

  reset({ "140": 0 }, 3);
  eq("dres na 0 nije skinut", await decrementSizeStock([{ slug: KIT, size: "140" }]), [false]);
  reset({ "152": 4 }, 2);
  eq("veličina bez broja, set se prati", [await decrementSizeStock([{ slug: KIT, size: "140" }]), left(), custom[TOYS].stock], [[true], { "152": 4 }, 1]);

  reset({ "140": 1 }, null);
  eq("običan dres kao prije", [await decrementSizeStock([{ slug: JERSEY, size: "140" }]), left()], [[true], { "140": 0 }]);
  custom.sw = { sizeStock: '{"M":2}' };
  eq("streetwear kao prije", [await decrementSizeStock([{ slug: "sw", size: "M", quantity: 2 }]), custom.sw.sizeStock], [[true], '{"M":0}']);
  eq("nepoznat slug", await decrementSizeStock([{ slug: "xx", size: "M" }, { slug: null, size: "M" }]), [false, false]);

  const kit = { id: 1, slug: KIT, category: "paket", klub: "R", igrac: "x", liga: "", retro: false, vel: "Djeca: 104-176", sizeStock: { "140": 9 } } as Jersey;
  const base = jerseys.find((j) => j.slug === JERSEY)!;
  const link = (j: Partial<Jersey> | null, toys?: { stock: number | null }) => linkPaketStock(kit, () => (j ? { ...base, ...j } : undefined), () => toys);
  eq("paket čita samo dječje veličine dresa", link({ sizeStock: { "140": 0, "152": 2, M: 5 } }).sizeStock, { "140": 0, "152": 2 });
  eq("ručno rasprodana veličina dresa", getJerseySizeOptions(link({ sizeStock: { "140": 2 }, soldOutSizes: ["140"] })).soldOutSizes.includes("140"), true);
  eq("djeca rasprodana → paket rasprodan", isPurchasable(link({ outOfStock: "kids", sizeStock: { "152": 2 } })), false);
  eq("odrasli rasprodani → paket i dalje ide", isPurchasable(link({ outOfStock: "adults", sizeStock: { "152": 2 } })), true);
  eq("dres obrisan → paket rasprodan", isPurchasable(link(null)), false);
  eq("set igračaka na 0 → paket rasprodan", isPurchasable(link({ sizeStock: { "152": 2 } }, { stock: 0 })), false);
  eq("set bez broja ne blokira", isPurchasable(link({ sizeStock: { "152": 2 } }, { stock: null })), true);

  const sets = ["modric-hrvatska", "modric-milan", "kane-bayern", "ronaldo-portugal", "ronaldo-real", "messi-miami", "messi-argentina", "mbappe-real", "vini-jr", "yamal-barcelona", "yamal-barcelona-crni"];
  eq("svih 11 setova ima svoj dres", sets.filter((s) => !paketJerseySlug(`poklon-paket-${s}-s-dresom`)), []);

  console.log(failed ? `PALO: ${failed}` : "SVE PROŠLO");
  process.exitCode = failed ? 1 : 0;
}
void main();
