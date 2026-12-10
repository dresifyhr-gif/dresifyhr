import { NextResponse } from "next/server";

import { isAdmin, isActiveAdmin } from "@/lib/admin-auth";
import { prisma } from "@/lib/prisma";
import { jerseys } from "@/lib/data/jerseys";
import { bustCache } from "@/lib/cache-tags";
import { PAKET_CATEGORY, PAKET_KIT_SUFFIX, PAKET_SLUG_PREFIX } from "@/lib/paket";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function slugify(s: string) {
  return String(s)
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/g, "d")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "")
    .slice(0, 60);
}

export async function GET() {
  if (!(await isAdmin())) return NextResponse.json({ ok: false }, { status: 401 });
  const rows = await prisma.customProduct.findMany({ orderBy: { createdAt: "desc" } });
  const products = rows.map((r) => ({ ...r, images: JSON.parse(r.images || "[]") as string[] }));
  return NextResponse.json({ ok: true, products });
}

export async function POST(request: Request) {
  if (!(await isActiveAdmin())) return NextResponse.json({ ok: false }, { status: 401 });

  const b = await request.json().catch(() => ({}));
  const klub = String(b?.klub || "").trim();
  const igrac = String(b?.igrac || "").trim();
  if (!klub || !igrac) return NextResponse.json({ ok: false, message: "Upiši klub i igrača." }, { status: 400 });

  const images: string[] = Array.isArray(b?.images) ? b.images.filter((u: unknown) => typeof u === "string") : [];

  const isPaket = b?.category === PAKET_CATEGORY;
  // Paket s dresom (dječji dres + hlačice) — varijanta živi u slugu (OrderItem pamti samo slug).
  const paketKit = isPaket && b?.paketKit === true;

  // Jedinstveni slug (ne smije se sudariti s katalogom ni drugim custom dresom)
  const taken = new Set([...jerseys.map((j) => j.slug), ...(await prisma.customProduct.findMany({ select: { slug: true } })).map((r) => r.slug)]);
  let slug: string;
  if (isPaket) {
    // Poklon paket: "poklon-paket-<igrač>-<klub>[-s-dresom]" (obračun nabave ga prepoznaje
    // po prefiksu/sufiksu). Bez "komplet" u slugu; ≤ 50 znakova (feedovi režu id na 50).
    const player = igrac.replace(/\s*[—–-]\s*poklon paket.*$/i, "");
    const mid = slugify(`${player}-${klub}`).replace(/komplet/g, "").replace(/-+/g, "-").slice(0, 26).replace(/(^-|-$)/g, "") || `${Date.now()}`;
    const suffix = paketKit ? PAKET_KIT_SUFFIX : "";
    slug = `${PAKET_SLUG_PREFIX}${mid}${suffix}`;
    let n = 2;
    while (taken.has(slug)) slug = `${PAKET_SLUG_PREFIX}${mid}-${n++}${suffix}`;
  } else {
    // Prefiks "poklon-paket-" smiju imati samo paketi (obračun/zaliha ga prepoznaju po slugu).
    const raw = slugify(`${klub}-${igrac}`) || `dres-${Date.now()}`;
    const base = raw.startsWith(PAKET_SLUG_PREFIX) ? `dres-${raw}` : raw;
    slug = base;
    let n = 2;
    while (taken.has(slug)) slug = `${base}-${n++}`;
  }

  const editId = typeof b?.id === "string" ? b.id : null;
  // Osnovna polja kojima gospodari gornja forma. Zaliha/stanje (stock, sizeStock,
  // outOfStock, soldOutSizes, hidden) drži lista "Proizvodi" — ne diramo ih pri uređivanju.
  const coreData = {
    category: b?.category === "streetwear" ? "streetwear" : b?.category === "dugi-rukav" ? "dugi-rukav" : b?.category === "trenirka" ? "trenirka" : isPaket ? PAKET_CATEGORY : "dres",
    klub,
    igrac,
    // Paket: vel kako je poslan ("Bez veličine" / "Djeca: 104-176") — nikad zadane odrasle veličine.
    vel: typeof b?.vel === "string" && b.vel.trim() ? b.vel.trim() : isPaket ? (paketKit ? "Djeca: 104-176" : "Bez veličine") : "Djeca: 104-176 · Odrasli: S-XXL",
    liga: String(b?.liga || "Reprezentacija"),
    price: Number.isFinite(Number(b?.price)) ? Number(b.price) : 20,
    retro: !isPaket && b?.retro === true,
    badge: b?.badge === "bestseller" || b?.badge === "novo" ? b.badge : null,
    description: typeof b?.description === "string" && b.description.trim() ? b.description.trim() : null,
    images: JSON.stringify(images)
  };

  if (editId) {
    // Paket se prepoznaje po slugu (narudžbe/obračun) — kategorija i slug moraju se slagati.
    const existing = await prisma.customProduct.findUnique({ where: { id: editId }, select: { slug: true } });
    if (!existing) return NextResponse.json({ ok: false, message: "Proizvod nije pronađen." }, { status: 404 });
    if (isPaket !== existing.slug.startsWith(PAKET_SLUG_PREFIX)) {
      return NextResponse.json(
        { ok: false, message: isPaket ? "Postojeći proizvod ne može postati poklon paket — dodaj novi paket." : "Poklon paket ne može promijeniti kategoriju — dodaj novi proizvod." },
        { status: 400 },
      );
    }
    await prisma.customProduct.update({ where: { id: editId }, data: coreData });
    bustCache("products"); // odmah osvježi katalog/tražilicu (keš do 1 h)
    return NextResponse.json({ ok: true, id: editId });
  }
  const created = await prisma.customProduct.create({ data: { ...coreData, slug } });
  bustCache("products"); // novi proizvod odmah vidljiv u tražilici i listama
  return NextResponse.json({ ok: true, id: created.id, slug });
}

export async function DELETE(request: Request) {
  if (!(await isActiveAdmin())) return NextResponse.json({ ok: false }, { status: 401 });
  const url = new URL(request.url);
  const id = url.searchParams.get("id");
  if (!id) return NextResponse.json({ ok: false }, { status: 400 });
  await prisma.customProduct.delete({ where: { id } }).catch(() => {});
  bustCache("products"); // obrisani proizvod odmah nestaje s trgovine
  return NextResponse.json({ ok: true });
}
