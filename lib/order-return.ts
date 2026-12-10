import "server-only";

import { prisma } from "@/lib/prisma";
import { adjustCustomerTotals } from "@/lib/order-db";
import { setOrderStatusInSheet } from "@/lib/sheets";
import { adjustOrderStock } from "@/lib/stock";

// Označi narudžbu kao vraćenu (paket se vratio / nije pokupljen). Jedan izvor istine
// za ručni gumb "Vraćeno" (admin) i automatski povrat iz GLS crona (Igor 9.12.:
// "zaboravim stisnut vraćeno"). Atomski uvjetni prijelaz: totali kupca i zaliha se
// mijenjaju SAMO ako je OVAJ poziv stvarno promijenio red (dvoklik / cron + klik
// istovremeno ne mogu ništa napraviti dvaput). changed = narudžba je upravo postala
// "returned"; restockedItemIds = stavke kojima je zaliha stvarno vraćena.
// onlyIfTracking (samo automatika): GLS provjera traje minutama, pa se povrat upisuje samo
// ako je narudžba i dalje poslana, nenaplaćena i na ISTOM broju pošiljke koji je provjeren.
export async function markOrderReturned(
  id: string,
  opts: { sheetNote?: string; onlyIfTracking?: string | null } = {}
): Promise<{ changed: boolean; restockedItemIds: string[] }> {
  const unchanged = { changed: false, restockedItemIds: [] };
  const guarded = opts.onlyIfTracking !== undefined;
  const order = await prisma.order.findUnique({
    where: { id },
    select: { id: true, phone: true, customerName: true, createdAt: true, status: true, total: true, shipping: true }
  });
  if (!order || order.status === "returned") return unchanged;
  if (guarded && order.status === "cancelled") return unchanged;
  const netGoods = order.total - (order.shipping ?? 0);
  // Oba terminalna stanja ("returned"/"cancelled") već su skinuta s totala → idempotentno.
  const alreadyOffTotals = order.status === "cancelled";

  const res = await prisma.order.updateMany({
    where: guarded
      ? { id, status: { in: ["shipped", "done"] }, cashCollected: false, tracking: opts.onlyIfTracking }
      : { id, status: { not: "returned" } },
    data: { status: "returned", returnedAt: new Date() }
  });
  if (res.count !== 1) return unchanged;
  let restockedItemIds: string[] = [];
  if (!alreadyOffTotals) {
    await adjustCustomerTotals(order.phone, -netGoods, -1);
    // Paket se vratio → dres je opet na skladištu (samo na stvarnom prijelazu;
    // ako je već bila "cancelled", zaliha je vraćena tada).
    restockedItemIds = await adjustOrderStock(id, 1);
  }
  await setOrderStatusInSheet({
    phone: order.phone,
    name: order.customerName,
    createdAt: order.createdAt,
    note: opts.sheetNote ?? "VRAĆENO — nije pokupljeno"
  });
  return { changed: true, restockedItemIds };
}
