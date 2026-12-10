import { NextResponse } from "next/server";

import { getAdminUser, isActiveAdmin } from "@/lib/admin-auth";
import { prisma } from "@/lib/prisma";
import { adjustCustomerTotals } from "@/lib/order-db";
import { markOrderReturned } from "@/lib/order-return";
import { adjustOrderStock } from "@/lib/stock";

export const runtime = "nodejs";

// Marks an order as returned (package came back / never picked up) so the AI and
// dashboard can surface it. Un-returning sends it back to "new".
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await isActiveAdmin())) return NextResponse.json({ ok: false }, { status: 401 });
  // Igor 23.11.: povrat (i poništavanje povrata) smije označiti SAMO vlasnik.
  const me = await getAdminUser();
  if (me?.role !== "OWNER") return NextResponse.json({ ok: false, message: "Povrat označava samo Igor." }, { status: 403 });

  const { id } = await params;
  const body = await request.json().catch(() => ({}));
  const returned = body?.returned !== false; // default: mark returned

  const order = await prisma.order.findUnique({
    where: { id },
    select: { id: true, phone: true, customerName: true, createdAt: true, status: true, total: true, shipping: true, shippedAt: true, deliveredAt: true, cashCollected: true }
  });
  if (!order) return NextResponse.json({ ok: false, message: "Narudžba ne postoji" }, { status: 404 });

  // Poništavanje povrata: naplaćena/dostavljena → vrati na stvarno stanje (čuva
  // novac u obračunu); inače → "new" (čeka slanje) da se roba ponovno pošalje.
  const restoreStatus = order.deliveredAt ? "done" : order.cashCollected ? "shipped" : "new";
  const netGoods = order.total - (order.shipping ?? 0);

  if (returned) {
    // Ista logika kao automatski povrat iz GLS crona (lib/order-return.ts).
    await markOrderReturned(id);
  } else {
    // Kad se vraća na "čeka slanje", očisti i datum/izvršitelja slanja da bude
    // stvarno svježa narudžba za ponovno slanje (status vodi prikaz i obračun).
    const restoreData =
      restoreStatus === "new"
        ? { status: "new", returnedAt: null, shippedAt: null, shippedBy: null }
        : { status: restoreStatus, returnedAt: null };
    const res = await prisma.order.updateMany({
      where: { id, status: "returned" },
      data: restoreData
    });
    if (res.count === 1) {
      await adjustCustomerTotals(order.phone, netGoods, 1);
      // Narudžba je opet aktivna → ponovno skini zalihu (simetrično povratu).
      await adjustOrderStock(id, -1);
    }
  }

  return NextResponse.json({ ok: true, returned });
}
