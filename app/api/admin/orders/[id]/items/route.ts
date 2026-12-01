import { NextResponse } from "next/server";

import { isActiveAdmin } from "@/lib/admin-auth";
import { prisma } from "@/lib/prisma";
import { updateOrderFieldsInSheet } from "@/lib/sheets";
import { repairText } from "@/lib/utils";
import { bustCache } from "@/lib/cache-tags";
import { returnStockForItems, takeStockForItems } from "@/lib/stock";
import { validProductSlugs, itemSegment } from "@/lib/order-items";

export const runtime = "nodejs";

// Edit an order's items: change model (klub/igrac), size, price, or remove items.
// Items not included in the payload are deleted. Order totals are recomputed.
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await isActiveAdmin())) return NextResponse.json({ ok: false }, { status: 401 });

  const { id } = await params;
  const body = await request.json().catch(() => ({}));
  // slug: odabrani proizvod (string); null + unlink:true = admin je svjesno maknuo vezu
  // ("Promijeni" pa slobodan tekst); null bez unlink ili izostavljen = veza se NE mijenja.
  const incoming: { id?: string; slug?: string | null; unlink?: boolean; klub?: string; igrac?: string; size?: string; unitPrice?: number }[] =
    Array.isArray(body?.items) ? body.items : [];

  const order = await prisma.order.findUnique({ where: { id }, include: { items: true } });
  if (!order) return NextResponse.json({ ok: false, message: "Narudžba ne postoji" }, { status: 404 });

  const keepIds = new Set(incoming.map((it) => it.id).filter(Boolean));
  const validSlugs = await validProductSlugs(incoming.map((it) => it.slug));
  // Slug iz zahtjeva: nepostojeći proizvod = bez veze (null); izostavljen = undefined (ne diraj).
  const slugOf = (it: { slug?: string | null }) =>
    it.slug === undefined ? undefined : typeof it.slug === "string" && validSlugs.has(it.slug.trim()) ? it.slug.trim() : null;

  // Zaliha prati stavke samo dok je narudžba "živa". Otkazana/vraćena je zalihu već
  // vratila (adjustOrderStock +1), pa izmjena njezinih stavki ne smije ništa dirati.
  const stockLive = order.status !== "cancelled" && order.status !== "returned";
  const giveBack: typeof order.items = []; // stavke čiji se komad vraća (samo ako je skinut)
  const retake: string[] = []; // id-jevi stavki kojima se zaliha (ponovno) skida nakon izmjene

  // Delete removed items
  const removed = order.items.filter((it) => !keepIds.has(it.id));
  const toDelete = removed.map((it) => it.id);
  if (stockLive && removed.length) await returnStockForItems(removed, order.createdAt, { mark: false });
  if (toDelete.length) await prisma.orderItem.deleteMany({ where: { id: { in: toDelete } } });

  // Update kept items; items WITHOUT an id are NEW → create them.
  for (const it of incoming) {
    if (!it.id) {
      const klub = typeof it.klub === "string" ? it.klub.trim() : "";
      const igrac = typeof it.igrac === "string" ? it.igrac.trim() : "";
      if (!klub && !igrac) continue; // prazan red — preskoči
      const slug = slugOf(it) ?? null;
      const size = typeof it.size === "string" ? it.size.trim() || null : null;
      const created = await prisma.orderItem.create({
        data: {
          orderId: id,
          slug,
          // Otkazana/vraćena narudžba: "returned" = skini kad se otkaz poništi.
          stockState: slug && !stockLive ? "returned" : null,
          segment: itemSegment(slug, size),
          klub: klub || null,
          igrac: igrac || null,
          size: typeof it.size === "string" ? it.size.trim() || null : null,
          quantity: 1,
          unitPrice: Number.isFinite(Number(it.unitPrice)) ? Number(it.unitPrice) : 0
        }
      });
      if (slug) retake.push(created.id);
      continue;
    }
    const prev = order.items.find((x) => x.id === it.id);
    if (!prev) continue; // stavka druge narudžbe / već obrisana — ne diraj tuđe
    // Isti slug kao prije = bez promjene (i kad je proizvod u međuvremenu maknut iz kataloga).
    // null bez izričitog unlink = veza ostaje (zaštita od slučajnog odvezivanja).
    const nextSlug =
      it.slug === prev.slug ? undefined
      : it.slug === null || it.slug === "" ? (it.unlink && prev.slug ? null : undefined)
      : slugOf(it);
    const nextSize = typeof it.size === "string" ? it.size.trim() || null : prev.size;
    const finalSlug = nextSlug === undefined ? prev.slug : nextSlug;
    // Promijenjen proizvod ili veličina → stari komad natrag (ako je skinut), novi se skida.
    if (finalSlug !== prev.slug || nextSize !== prev.size) {
      giveBack.push(prev);
      if (finalSlug) retake.push(prev.id);
    }
    await prisma.orderItem.update({
      where: { id: it.id },
      data: {
        ...(nextSlug !== undefined ? { slug: nextSlug } : {}),
        // Izmjena dok je narudžba otkazana: novi komad se skida tek pri poništenju otkaza.
        ...(!stockLive && (finalSlug !== prev.slug || nextSize !== prev.size) ? { stockState: finalSlug ? "returned" : null } : {}),
        segment: finalSlug !== prev.slug || nextSize !== prev.size ? itemSegment(finalSlug, nextSize) ?? prev.segment : undefined,
        klub: typeof it.klub === "string" ? it.klub.trim() : undefined,
        igrac: typeof it.igrac === "string" ? it.igrac.trim() : undefined,
        size: typeof it.size === "string" ? it.size.trim() || null : undefined,
        unitPrice: Number.isFinite(Number(it.unitPrice)) ? Number(it.unitPrice) : undefined
      }
    });
  }

  // Recompute totals
  const items = await prisma.orderItem.findMany({ where: { orderId: id } });
  const subtotal = items.reduce((s, it) => s + it.unitPrice * (it.quantity || 1), 0);
  const itemCount = items.reduce((s, it) => s + (it.quantity || 1), 0);
  const total = subtotal + order.shipping - order.discount;

  await prisma.order.update({ where: { id }, data: { subtotal, itemCount, total } });

  // Zrcali izmjenu artikala u Sheet (artikli/količina/ukupno). Best-effort.
  const artikli = items
    .map((it, i) => `${i + 1}. ${[repairText(it.klub || ""), repairText(it.igrac || "")].filter(Boolean).join(" ")}${it.size ? " — " + it.size : ""}`)
    .join("\n");
  await updateOrderFieldsInSheet({
    phone: order.phone,
    name: order.customerName,
    createdAt: order.createdAt,
    fields: { Artikli: artikli, "Kolicina": itemCount, "Ukupno": subtotal }
  });

  if (stockLive) {
    // Redoslijed: prvo vrati staro, pa skini novo s novim zapisom stanja.
    if (giveBack.length) await returnStockForItems(giveBack, order.createdAt);
    if (retake.length) {
      const fresh = await prisma.orderItem.findMany({ where: { id: { in: retake } }, select: { id: true, slug: true, size: true, quantity: true } });
      await takeStockForItems(fresh);
    }
  }

  bustCache("orders"); // skočni prozor, prodani dresovi i broj kupaca vide promjenu odmah
  return NextResponse.json({ ok: true });
}
