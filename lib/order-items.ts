import "server-only";

import { prisma } from "@/lib/prisma";
import { jerseys } from "@/lib/data/jerseys";

// Pomoćnici za ručne admin narudžbe (Igor 1.12.): stavka smije nositi slug samo ako
// proizvod stvarno postoji (statični katalog ili custom proizvod) — inače bi skidanje
// zalihe tiho promašilo, a slika/povezivanje u narudžbama bilo krivo.
const STATIC_SLUGS = new Set(jerseys.map((j) => j.slug));

export async function validProductSlugs(raw: unknown[]): Promise<Set<string>> {
  const wanted = [...new Set(raw.filter((s): s is string => typeof s === "string").map((s) => s.trim()).filter(Boolean))];
  const ok = new Set(wanted.filter((s) => STATIC_SLUGS.has(s)));
  const rest = wanted.filter((s) => !ok.has(s));
  if (rest.length) {
    const rows = await prisma.customProduct.findMany({ where: { slug: { in: rest } }, select: { slug: true } });
    for (const r of rows) ok.add(r.slug);
  }
  return ok;
}

// Isto kao web narudžba: brojčana veličina (104–176) = dijete, slovna = odrasli.
export function itemSegment(slug: string | null | undefined, size: string | null | undefined): string | null {
  const s = (size || "").trim();
  if (!slug || !s) return null;
  return /^\d{2,3}$/.test(s) ? "kid" : "adult";
}
