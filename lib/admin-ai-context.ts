import "server-only";

import { prisma } from "@/lib/prisma";
import { getDashboardMetrics } from "@/lib/admin-metrics";
import { jerseys } from "@/lib/data/jerseys";
import { formatCroatianName } from "@/lib/utils";
import { getCeoInsights } from "@/lib/admin-ceo";

const eur = (n: number) => `${(n ?? 0).toFixed(2).replace(".", ",")} €`;
const DAY = 86_400_000;

// Compact, factual snapshot of the business injected into the AI prompt so the
// assistant answers from real numbers (not guesses).
export async function buildBusinessContext(): Promise<string> {
  const m = await getDashboardMetrics();
  const ceo = await getCeoInsights(m.todayRev);

  const inactive = await prisma.customer.findMany({
    where: { lastOrderAt: { lt: new Date(Date.now() - 30 * DAY) }, totalOrders: { gt: 0 } },
    orderBy: { totalSpent: "desc" },
    take: 8
  });

  const lowStock = jerseys
    .filter((j) => j.outOfStock || (j.soldOutSizes && j.soldOutSizes.length))
    .map((j) => {
      const label = `${j.klub} — ${j.igrac}`;
      if (j.outOfStock === "all") return `${label}: rasprodano (sve)`;
      if (j.outOfStock === "adults") return `${label}: nema odrasle veličine`;
      if (j.outOfStock === "kids") return `${label}: nema dječje veličine`;
      return `${label}: nema veličine ${(j.soldOutSizes ?? []).join(", ")}`;
    });

  const top = m.topItems.slice(0, 5).map((t) => `${t.klub} ${t.igrac}: ${t._sum.quantity ?? 0} kom`);
  const best = m.bestCustomers.slice(0, 5).map((c) => `${c.name ? formatCroatianName(c.name) : c.phone || "?"}: ${eur(c.totalSpent)} (${c.totalOrders} narudžbi)`);
  const inact = inactive.map((c) => `${c.name ? formatCroatianName(c.name) : c.phone || "?"}: zadnja ${c.lastOrderAt.toLocaleDateString("hr-HR")}, ${eur(c.totalSpent)}`);
  const ret = m.returned.slice(0, 10).map((o) => `${formatCroatianName(o.customerName)}: ${eur(o.total)}, ${o.createdAt.toLocaleDateString("hr-HR")}`);

  return [
    `DANAS: ${eur(m.todayRev)} prometa (profit ${eur(m.todayProfit)}), ${m.todayOrders} narudžbi.`,
    `ZADNJIH 7 DANA: ${eur(m.weekRev)} prometa (profit ${eur(m.weekProfit)}), ${m.weekOrders} narudžbi.`,
    `ZADNJIH 30 DANA: ${eur(m.monthRev)} prometa (profit ${eur(m.monthProfit)}), ${m.monthOrders} narudžbi.`,
    `UKUPNO: ${eur(m.totalRev)} prometa (profit ${eur(m.totalProfit)}), ${m.orderCount} narudžbi, prosječna košarica ${eur(m.aov)}.`,
    `POSLANO (označeno kvačicom, stvarno isporučeno): ${eur(m.shippedRev)} prometa, profit ${eur(m.shippedProfit)}, ${m.shippedCount} narudžbi.`,
    `TREND: 7 dana ${m.weekChange == null ? "n/a" : (m.weekChange >= 0 ? "+" : "") + m.weekChange.toFixed(0) + "%"} vs prethodnih 7; 30 dana ${m.monthChange == null ? "n/a" : (m.monthChange >= 0 ? "+" : "") + m.monthChange.toFixed(0) + "%"} vs prethodnih 30.`,
    `PROIZVOD U RASTU (zadnjih 14 vs prethodnih 14 dana): ${ceo.rising ? `${ceo.rising.name} (${ceo.rising.prior}→${ceo.rising.recent} kom)` : "nema jasnog rasta"}.`,
    `PROIZVOD U PADU: ${ceo.declining ? `${ceo.declining.name} (${ceo.declining.prior}→${ceo.declining.recent} kom)` : "nema jasnog pada"}.`,
    `ZA NARUČITI (najbrže se prodaje zadnjih 14 dana): ${ceo.reorder ? `${ceo.reorder.name} (${ceo.reorder.qty} kom)` : "n/a"}.`,
    `DANAS: kupac dana ${ceo.customerOfDay ? `${ceo.customerOfDay.name} (${eur(ceo.customerOfDay.total ?? 0)})` : "još nema"}; najveća narudžba ${ceo.biggestOrderToday ? `${ceo.biggestOrderToday.name} (${eur(ceo.biggestOrderToday.total ?? 0)})` : "još nema"}; procjena dana ${eur(ceo.projection)}.`,
    `ZA SLANJE (čeka, nije poslano): ${m.pendingCount} narudžbi, ${eur(m.pendingTotal)}.`,
    `REKLAME: potrošeno ${eur(m.adSpendTotal)}, ROAS ${m.roas == null ? "n/a" : m.roas.toFixed(1) + "x"}, neto profit nakon reklama ${eur(m.netAfterAds)}.`,
    ``,
    `TOP GRADOVI (grad: narudžbi, promet): ${m.topCities.slice(0, 6).map((c) => `${c.name}: ${c.count}, ${eur(c.total)}`).join(" · ") || "nema"}`,
    ``,
    `NAJPRODAVANIJI:\n${top.length ? top.map((t, i) => `${i + 1}. ${t}`).join("\n") : "nema podataka"}`,
    ``,
    `NAJBOLJI KUPCI:\n${best.length ? best.join("\n") : "nema podataka"}`,
    ``,
    `NEAKTIVNI KUPCI (30+ dana bez kupnje):\n${inact.length ? inact.join("\n") : "nema"}`,
    ``,
    `VRAĆENE POŠILJKE (nije pokupljeno, gubitak dostave) — ${m.returnedCount}, ukupno ${eur(m.returnedTotal)}:\n${ret.length ? ret.join("\n") : "nema vraćenih"}`,
    ``,
    `NISU SE PRODALI (mrtvi modeli, ukupno ${m.deadProducts.length}):\n${m.deadProducts.slice(0, 15).join(", ") || "nema"}`,
    ``,
    `NISKA/NEMA ZALIHA (iz kataloga):\n${lowStock.slice(0, 15).join("\n") || "sve dostupno"}`,
    ``,
    `Napomena o profitu: DRES prodaja 20 € / nabava 6 € → profit 14 €. KOMPLET (dres+kapa+lopta) prodaja 40 € / nabava 18 € → profit 22 €. POKLON PAKET bez dresa (lopta, figura, privjesci, sličice, kartice) prodaja 25 € / nabava 14 € → profit 11 €. POKLON PAKET s dresom (+ dječji dres i hlačice) prodaja 45 € / nabava 20 € → profit 25 €. Popusti smanjuju profit (računa se stvarna plaćena cijena − nabava). Svi profiti iznad su već točno izračunati.`
  ].join("\n");
}
