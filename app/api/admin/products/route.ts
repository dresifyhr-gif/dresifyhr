import { NextResponse } from "next/server";

import { revalidateTag } from "next/cache";

import { isAdmin, isActiveAdmin } from "@/lib/admin-auth";
import { prisma } from "@/lib/prisma";
import { jerseys, adultSizes, kidSizes, streetwearSizes, getJerseyDescription, getJerseySizeOptions } from "@/lib/data/jerseys";
import { COST_DRES_EUR, COST_PAKET_EUR, JERSEY_PRICE_EUR } from "@/lib/site";
import { getSettingsFresh } from "@/lib/settings";
import { isPaketKitSlug, isPaketSlug, paketBaseSlug, paketJerseySlug } from "@/lib/paket";
import { customToJersey, linkPaketRow, overrideRowToJersey, type CustomRow } from "@/lib/data/product-overrides";
import { getJerseyGallery } from "@/lib/data/jersey-media";
import { HANGER_IMAGES } from "@/lib/data/ormar-hanger";
import { applyStockForm } from "@/lib/sold-marks";
import { repairText } from "@/lib/utils";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Prozor za "prodano po veličini" u tablici Za nabavu.
const SALES_WINDOW_DAYS = 60;

const ALL_SIZES = [...streetwearSizes.filter((s) => !(adultSizes as readonly string[]).includes(s)), ...adultSizes, ...kidSizes];

// Stvarne veličine koje taj proizvod ima (za editor: samo relevantne).
function sizeListFor(j: { category?: string; vel: string; liga: string; klub: string; outOfStock?: string; soldOutSizes?: string[]; customSizes?: string[] }): string[] {
  const so = getJerseySizeOptions(j as Parameters<typeof getJerseySizeOptions>[0]);
  return [...so.adults, ...so.kids];
}

// JSON niz URL-ova slika (prazno = originalne slike iz /public za statičke dresove).
function parseImagesArr(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.filter((u): u is string => typeof u === "string" && !!u) : [];
  } catch { return []; }
}

// Sirovi JSON string → objekt {S:3,...} (za prikaz u editoru).
function parseSizeStockObj(raw: string | null): Record<string, number> {
  if (!raw) return {};
  try {
    const obj = JSON.parse(raw);
    if (!obj || typeof obj !== "object") return {};
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(obj)) { const n = Number(v); if (Number.isFinite(n)) out[k] = Math.max(0, Math.round(n)); }
    return out;
  } catch { return {}; }
}

// Očisti sizeStock objekt iz body-ja, zadrži samo brojeve za dopuštene veličine.
function cleanSizeStock(input: unknown, allowed: Set<string>): string | null {
  if (!input || typeof input !== "object") return null;
  const clean: Record<string, number> = {};
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    if (!allowed.has(k)) continue;
    const n = Number(v);
    if (Number.isFinite(n) && String(v).trim() !== "") clean[k] = Math.max(0, Math.round(n));
  }
  return Object.keys(clean).length ? JSON.stringify(clean) : null;
}

// Lists the catalog with effective price/stock (base merged with admin override).
// slike na vješalici (leđa, prednja, hlačice / jakna, hlače) za admin
function hangerOf(slug: string): string[] {
  const h = HANGER_IMAGES[slug];
  if (!h) return [];
  return (h.kind === "dres" ? [h.back, h.front, h.shorts] : [h.jakna, h.jaknaFront, h.hlace]).filter((x): x is string => !!x);
}

export async function GET() {
  if (!(await isAdmin())) return NextResponse.json({ ok: false }, { status: 401 });

  // Prodaja po veličini u zadnjih 60 dana — za tablicu "Za nabavu" (koliko čega naručiti).
  const since = new Date(Date.now() - SALES_WINDOW_DAYS * 86_400_000);
  const [overrideRows, customRows, soldRows, returnRows, sizeSalesRows] = await Promise.all([
    prisma.productOverride.findMany(),
    prisma.customProduct.findMany({ orderBy: { createdAt: "desc" } }) as unknown as Promise<CustomRow[]>,
    prisma.orderItem.groupBy({ by: ["slug"], where: { order: { status: { notIn: ["cancelled", "returned"] } } }, _sum: { quantity: true, unitPrice: true }, _count: true }),
    prisma.orderItem.groupBy({ by: ["slug"], where: { order: { status: "returned" } }, _count: true }),
    prisma.orderItem.groupBy({
      by: ["slug", "size"],
      where: { order: { status: { notIn: ["cancelled", "returned"] }, createdAt: { gte: since } } },
      _sum: { quantity: true },
      _count: true
    })
  ]);

  const overrides = new Map(overrideRows.map((r) => [r.slug, r]));
  const soldMap = new Map(soldRows.map((r) => [r.slug ?? "", r]));
  const returnMap = new Map(returnRows.map((r) => [r.slug ?? "", r._count]));
  // slug → { veličina: komada prodanih u zadnjih 60 dana }
  const sizeSalesMap = new Map<string, Record<string, number>>();
  for (const r of sizeSalesRows) {
    if (!r.slug) continue;
    const size = (r.size ?? "").trim() || "?";
    const m = sizeSalesMap.get(r.slug) ?? {};
    m[size] = (m[size] ?? 0) + (r._sum.quantity ?? r._count);
    sizeSalesMap.set(r.slug, m);
  }
  // Paket s dresom troši dres → njegova prodaja po veličini ulazi i u potrebe za nabavu tog dresa.
  for (const c of customRows) {
    const jersey = paketJerseySlug(c.slug);
    const sales = jersey ? sizeSalesMap.get(c.slug) : undefined;
    if (!jersey || !sales) continue;
    const m = { ...(sizeSalesMap.get(jersey) ?? {}) };
    for (const [size, n] of Object.entries(sales)) m[size] = (m[size] ?? 0) + n;
    sizeSalesMap.set(jersey, m);
  }
  const salesFor = (slug: string) => {
    const sizeSales = sizeSalesMap.get(slug) ?? {};
    return { sizeSales, sold60: Object.values(sizeSales).reduce((a, b) => a + b, 0) };
  };

  const jerseyProducts = jerseys.map((j) => {
    const ov = overrides.get(j.slug);
    // null u override = nikad dirano → prikaži statičku vrijednost iz kataloga
    // (ista logika kao na dućanu). "" = izričito na stanju.
    const outOfStock = ov ? (ov.outOfStock ?? j.outOfStock ?? "") : (j.outOfStock ?? "");
    const soldOutSizes = ov
      ? (ov.soldOutSizes != null
          ? (ov.soldOutSizes ? ov.soldOutSizes.split(",").map((s) => s.trim()).filter(Boolean) : [])
          : (j.soldOutSizes ?? []))
      : (j.soldOutSizes ?? []);

    // Per-product analytics
    const s = soldMap.get(j.slug);
    const sold = s?._count ?? 0;
    const revenue = s?._sum.unitPrice ?? 0;
    const cost = (j.liga === "Komplet" ? 18 : 6) * sold;
    const profit = revenue - cost;
    const returns = returnMap.get(j.slug) ?? 0;

    return {
      slug: j.slug,
      // Override može promijeniti naziv/ligu/slike; prazno = original iz kataloga.
      klub: repairText(ov?.klub || j.klub),
      igrac: repairText(ov?.igrac || j.igrac),
      liga: ov?.liga || j.liga,
      images: parseImagesArr(ov?.images ?? null),
      // Thumbnail za admin: override slika ako postoji, inače glavna iz kataloga.
      // Igor 20.11.: u adminu iste slike kao na stranici (vješalica); stare fotke ostaju u galeriji iza njih.
      image: hangerOf(j.slug)[0] ?? parseImagesArr(ov?.images ?? null)[0] ?? getJerseyGallery(j.slug)[0]?.src ?? null,
      // Sve slike za pregled (klik na sliku u adminu).
      gallery: (() => {
        const own = parseImagesArr(ov?.images ?? null);
        return [...hangerOf(j.slug), ...(own.length ? own : getJerseyGallery(j.slug).map((g) => g.src).filter(Boolean))];
      })(),
      ...salesFor(j.slug),
      category: j.category ?? "dres",
      custom: false,
      price: ov?.price != null ? ov.price : j.price ?? JERSEY_PRICE_EUR,
      stock: ov?.stock ?? null,
      sizeStock: parseSizeStockObj(ov?.sizeStock ?? null),
      sizeList: sizeListFor({ ...j, customSizes: ov?.sizes ? ov.sizes.split(",").map((s) => s.trim()).filter(Boolean) : undefined } as Parameters<typeof sizeListFor>[0]),
      outOfStock,
      soldOutSizes,
      hidden: ov ? ov.hidden : false,
      badge: ov?.badge != null ? ov.badge : j.badge ?? "",
      featured: ov ? ov.featured : Boolean(j.featured),
      overridden: !!ov,
      sold,
      revenue,
      profit,
      returns,
      description: ov?.description ?? "",
      descriptionAuto: getJerseyDescription(j, "hr").join("\n\n")
    };
  });

  // Nabava dječjeg dresa za paket s dresom: iz Postavki (kao obračun), samo ako takav paket postoji.
  const costDres = customRows.some((c) => isPaketKitSlug(c.slug)) ? (await getSettingsFresh()).costDres : COST_DRES_EUR;

  // Custom proizvodi (dresovi + streetwear iz admina) — iste kontrole kao dresovi.
  const customBySlug = new Map(customRows.map((c) => [c.slug, c]));
  const customProducts = customRows.map((c) => {
    const jersey = linkPaketRow(c, customBySlug, overrides);
    const toys = isPaketKitSlug(c.slug) ? customBySlug.get(paketBaseSlug(c.slug)) : undefined; // isti set igračaka
    const stockFrom = paketJerseySlug(c.slug); // zaliha se vodi na ovom dresu (ovdje samo za čitanje)
    const streetwear = (c.category ?? "dres") === "streetwear";
    const s = soldMap.get(c.slug);
    const sold = s?._count ?? 0;
    const revenue = s?._sum.unitPrice ?? 0;
    // Poklon paket: bez dresa 14 €, s dresom 14 € + nabava dječjeg dresa (costDres) — po slugu.
    const unitCost = isPaketKitSlug(c.slug) ? COST_PAKET_EUR + costDres
      : isPaketSlug(c.slug) ? COST_PAKET_EUR
      : streetwear || c.liga === "Komplet" ? 18 : 6;
    const cost = unitCost * sold;
    const returns = returnMap.get(c.slug) ?? 0;

    return {
      slug: c.slug,
      klub: repairText(c.klub),
      igrac: repairText(c.igrac),
      liga: streetwear ? "Streetwear" : c.liga,
      images: parseImagesArr(c.images ?? null),
      image: parseImagesArr(c.images ?? null)[0] ?? null,
      gallery: parseImagesArr(c.images ?? null),
      ...salesFor(c.slug),
      category: c.category ?? "dres",
      custom: true,
      price: c.price,
      stock: stockFrom ? toys?.stock ?? null : c.stock ?? null,
      toysOut: !!toys && (toys.stock === 0 || toys.outOfStock === "all"),
      sizeStock: stockFrom ? jersey.sizeStock ?? {} : parseSizeStockObj(c.sizeStock ?? null),
      stockFrom,
      sizeList: sizeListFor(jersey),
      outOfStock: c.outOfStock ?? "",
      soldOutSizes: stockFrom ? jersey.soldOutSizes ?? [] : c.soldOutSizes ? c.soldOutSizes.split(",").map((s) => s.trim()).filter(Boolean) : [],
      hidden: c.hidden,
      badge: c.badge ?? "",
      featured: Boolean(c.featured),
      overridden: true,
      sold,
      revenue,
      profit: revenue - cost,
      returns,
      description: c.description ?? "",
      descriptionAuto: ""
    };
  });

  return NextResponse.json({ ok: true, products: [...customProducts, ...jerseyProducts], sizes: ALL_SIZES });
}

// Saves an override for one product (full desired state for price/stock).
export async function POST(request: Request) {
  if (!(await isActiveAdmin())) return NextResponse.json({ ok: false }, { status: 401 });

  const body = await request.json().catch(() => ({}));
  const slug = String(body?.slug || "");
  if (!slug) return NextResponse.json({ ok: false, message: "Nepoznat proizvod" }, { status: 400 });

  const price = body?.price === null || body?.price === "" ? null : Number(body.price);
  const stockRaw = body?.stock;
  const stockNum = stockRaw === null || stockRaw === "" || stockRaw === undefined ? null : Math.round(Number(stockRaw));
  const stockVal = stockNum != null && Number.isFinite(stockNum) && stockNum >= 0 ? stockNum : null;
  const oos = body?.outOfStock;
  // "" (ne null) = admin izričito kaže "na stanju" — da se razlikuje od reda koji
  // nikad nije dirao stanje (null → zadrži statičko). Inače bi svako spremanje
  // gazilo katalog i rasprodano bi opet ispalo dostupno.
  const outOfStock = oos === "all" || oos === "adults" || oos === "kids" ? oos : "";
  const sizes: string[] = Array.isArray(body?.soldOutSizes) ? body.soldOutSizes.filter((s: unknown) => typeof s === "string") : [];
  // Ručno uređena lista veličina (prazno/izostavljeno = ne diraj; [] = vrati na zadano).
  const sizesIn: string[] | undefined = Array.isArray(body?.sizes)
    ? Array.from(new Set((body.sizes as unknown[]).map((s) => (typeof s === "string" ? s.trim().toUpperCase() : "")).filter((s): s is string => !!s && s.length <= 12))).slice(0, 40)
    : undefined;
  // Što je obrazac učitao prije izmjene (stari klijent ga ne šalje → vrijedi cijelo poslano stanje).
  const loaded = body?.base && typeof body.base === "object" ? body.base : null;
  // Konačna zaliha: samo stvarne izmjene preko trenutnog stanja u bazi (lib/sold-marks.ts).
  const stockFor = (product: Parameters<typeof applyStockForm>[0], allowed: Set<string>) => {
    // Popis veličina kakav će biti NAKON spremanja (nova veličina mora biti u "djeca/odrasli").
    const current = sizesIn === undefined ? product : { ...product, customSizes: sizesIn.length ? sizesIn : undefined };
    const r = applyStockForm(
      current,
      { sizeStock: parseSizeStockObj(cleanSizeStock(body?.sizeStock, allowed)), soldOutSizes: sizes, outOfStock, stock: stockVal },
      loaded && {
        sizeStock: parseSizeStockObj(cleanSizeStock(loaded.sizeStock, allowed)),
        soldOutSizes: Array.isArray(loaded.soldOutSizes) ? loaded.soldOutSizes.filter((x: unknown) => typeof x === "string") : [],
        outOfStock: typeof loaded.outOfStock === "string" ? loaded.outOfStock : "",
        stock: typeof loaded.stock === "number" ? loaded.stock : null
      }
    );
    // Obrisana veličina ne ide ni u bazu ni natrag u obrazac (inače bi ponovni isti upis izgledao kao "bez izmjene").
    return { ...r, sizeStock: parseSizeStockObj(cleanSizeStock(r.sizeStock, allowed)) };
  };
  const hidden = body?.hidden === true;
  const badge = body?.badge === "bestseller" || body?.badge === "novo" ? body.badge : null;
  const featured = body?.featured === true;
  const priceVal = price != null && Number.isFinite(price) ? price : null;
  const description = typeof body?.description === "string" && body.description.trim() ? body.description.trim() : null;

  // Osnovni podaci i slike — šalju se samo kad ih admin mijenja (undefined = ne diraj).
  const txt = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
  const klubIn = txt(body?.klub);
  const igracIn = txt(body?.igrac);
  const ligaIn = txt(body?.liga);
  const imagesIn = Array.isArray(body?.images)
    ? (body.images as unknown[]).filter((u): u is string => typeof u === "string" && !!u)
    : undefined;

  // Custom proizvod (dres ili streetwear) → uređujemo CustomProduct redak izravno.
  const custom = (await prisma.customProduct.findUnique({ where: { slug } })) as unknown as CustomRow | null;
  if (custom) {
    const existingCustomSizes = custom.sizes ? custom.sizes.split(",").map((s) => s.trim()).filter(Boolean) : undefined;
    const effectiveSizes = sizesIn !== undefined ? sizesIn : existingCustomSizes;
    const allowedSizes = new Set(effectiveSizes && effectiveSizes.length ? effectiveSizes : sizeListFor(customToJersey(custom)));
    // Paket s dresom: veličine se vode na dresu, a količina seta na paketu bez dresa — ovdje samo za čitanje.
    const linked = !!paketJerseySlug(slug);
    const next = linked ? null : stockFor(customToJersey(custom), allowedSizes);
    await prisma.customProduct.update({
      where: { slug },
      data: {
        // custom cijena je obavezna (Float) — ako je prazno, zadrži postojeću
        ...(priceVal != null ? { price: priceVal } : {}),
        ...(klubIn ? { klub: klubIn } : {}),
        ...(igracIn ? { igrac: igracIn } : {}),
        ...(ligaIn ? { liga: ligaIn } : {}),
        ...(imagesIn ? { images: JSON.stringify(imagesIn) } : {}),
        ...(next ? { stock: next.stock, sizeStock: cleanSizeStock(next.sizeStock, allowedSizes), soldOutSizes: next.soldOutSizes.join(",") } : {}),
        outOfStock: next ? next.outOfStock : outOfStock,
        ...(sizesIn !== undefined ? { sizes: sizesIn.length ? sizesIn.join(",") : null } : {}),
        hidden,
        badge,
        featured,
        description
      }
    });
    revalidateTag("products"); // dućan pokaže promjenu ODMAH, ne za 60 s
    return NextResponse.json({ ok: true, ...next });
  }

  // Inače je katalog dres → ProductOverride.
  const jersey = jerseys.find((j) => j.slug === slug);
  if (!jersey) return NextResponse.json({ ok: false, message: "Nepoznat proizvod" }, { status: 400 });

  const existingOv = await prisma.productOverride.findUnique({ where: { slug } });
  const existingOvSizes = existingOv?.sizes ? existingOv.sizes.split(",").map((s) => s.trim()).filter(Boolean) : undefined;
  const effectiveSizes = sizesIn !== undefined ? sizesIn : existingOvSizes;
  const allowedSizes = new Set(effectiveSizes && effectiveSizes.length ? effectiveSizes : sizeListFor(jersey));
  const next = stockFor(overrideRowToJersey(jersey, existingOv), allowedSizes);

  // Naziv/liga/slike: prazno = ostaje original iz kataloga (ne spremamo isti tekst bez potrebe).
  const klubVal = klubIn && klubIn !== repairText(jersey.klub) ? klubIn : null;
  const igracVal = igracIn && igracIn !== repairText(jersey.igrac) ? igracIn : null;
  const ligaVal = ligaIn && ligaIn !== jersey.liga ? ligaIn : null;
  const imagesVal = imagesIn ? (imagesIn.length ? JSON.stringify(imagesIn) : null) : undefined;

  const data = {
    klub: klubVal,
    igrac: igracVal,
    liga: ligaVal,
    ...(imagesVal !== undefined ? { images: imagesVal } : {}),
    price: priceVal,
    stock: next.stock,
    sizeStock: cleanSizeStock(next.sizeStock, allowedSizes),
    outOfStock: next.outOfStock,
    soldOutSizes: next.soldOutSizes.join(","),
    ...(sizesIn !== undefined ? { sizes: sizesIn.length ? sizesIn.join(",") : null } : {}),
    hidden,
    badge,
    featured,
    description
  };

  await prisma.productOverride.upsert({
    where: { slug },
    create: { slug, ...data },
    update: data
  });

  revalidateTag("products"); // dućan pokaže promjenu ODMAH, ne za 60 s
  return NextResponse.json({ ok: true, ...next });
}
