import "server-only";

import { prisma } from "@/lib/prisma";
import { adjustCustomerTotals } from "@/lib/order-db";
import { setOrderStatusInSheet } from "@/lib/sheets";
import { adjustOrderStock } from "@/lib/stock";

// Označi narudžbu kao vraćenu (paket se vratio / nije pokupljen). Jedan izvor istine
// za ručni gumb "Vraćeno" (admin) i automatski povrat iz GLS crona (Igor 9.12.:
// "zaboravim stisnut vraćeno"). Atomski uvjetni prijelaz: totali kupca i zaliha se
// mijenjaju SAMO ako je OVAJ poziv stvarno promijenio red (dvoklik / cron + klik
// istovremeno ne mogu ništa napraviti dvaput). Vraća true ako je narudžba upravo
// postala "returned".
export async function markOrderReturned(id: string, opts: { sheetNote?: string } = {}): Promise<boolean> {
  const order = await prisma.order.findUnique({
    where: { id },
    select: { id: true, phone: true, customerName: true, createdAt: true, status: true, total: true, shipping: true }
  });
  if (!order || order.status === "returned") return false;
  const netGoods = order.total - (order.shipping ?? 0);
  // Oba terminalna stanja ("returned"/"cancelled") već su skinuta s totala → idempotentno.
  const alreadyOffTotals = order.status === "cancelled";

  const res = await prisma.order.updateMany({
    where: { id, status: { not: "returned" } },
    data: { status: "returned", returnedAt: new Date() }
  });
  if (res.count !== 1) return false;
  if (!alreadyOffTotals) {
    await adjustCustomerTotals(order.phone, -netGoods, -1);
    // Paket se vratio → dres je opet na skladištu (samo na stvarnom prijelazu;
    // ako je već bila "cancelled", zaliha je vraćena tada).
    await adjustOrderStock(id, 1);
  }
  await setOrderStatusInSheet({
    phone: order.phone,
    name: order.customerName,
    createdAt: order.createdAt,
    note: opts.sheetNote ?? "VRAĆENO — nije pokupljeno"
  });
  return true;
}
