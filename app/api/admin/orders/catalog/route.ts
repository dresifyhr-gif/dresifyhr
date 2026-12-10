import { NextResponse } from "next/server";

import { isActiveAdmin } from "@/lib/admin-auth";
import { loadStockRows } from "@/lib/stock-excel";
import { repairText } from "@/lib/utils";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Popis proizvoda za ručni unos narudžbe (Igor 1.12.): dok se tipka, admin predlaže
// dres sa slikom i zalihom po veličini, pa se narudžba veže na slug i skida zalihu.
// Svježe iz baze (bez keša) — zaliha mora biti točna u trenutku unosa.
export async function GET() {
  if (!(await isActiveAdmin())) return NextResponse.json({ ok: false }, { status: 401 });
  try {
    const rows = await loadStockRows();
    const products = rows.map((r) => ({
      slug: r.slug,
      klub: repairText(r.klub),
      igrac: repairText(r.igrac),
      liga: repairText(r.liga),
      category: r.category,
      price: r.price,
      image: r.image,
      sizes: r.sizes,
      kids: r.kids,
      stock: r.stock,
      total: r.total,
      soldOut: r.soldOut,
      outOfStock: r.outOfStock
    }));
    return NextResponse.json({ ok: true, products });
  } catch (e) {
    console.error("[admin] orders catalog failed", e);
    return NextResponse.json({ ok: false, message: "Greška pri učitavanju proizvoda" }, { status: 500 });
  }
}
