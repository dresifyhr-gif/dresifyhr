import { MIX_CLUBS, MIX_FIGURES } from "@/lib/mix";
import { HANGER_IMAGES } from "@/lib/data/ormar-hanger";
import { NextResponse } from "next/server";

import { isAdmin } from "@/lib/admin-auth";
import { getOrderReference } from "@/lib/orders";
import { getJerseyGallery } from "@/lib/data/jersey-media";
import { prisma } from "@/lib/prisma";
import { getSettingsFresh } from "@/lib/settings";
import { formatCroatianName, phoneKey, repairText } from "@/lib/utils";
import { lookupIps } from "@/lib/ip-geo";
import { isPaketKitSlug, isPaketSlug } from "@/lib/paket";
import { COST_PAKET_EUR } from "@/lib/site";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PAGE_SIZE = 25;

function parseImagesArr(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.filter((u): u is string => typeof u === "string" && !!u) : [];
  } catch {
    return [];
  }
}

// Strip Croatian diacritics so search is accent-insensitive: "maric" matches "Marić".
const deaccent = (s: string) =>
  String(s || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/g, "d");

// Full order search for the admin orders page: by name / phone / address,
// accent-insensitive. Paginated, newest first. Small dataset → filter in JS.
export async function GET(request: Request) {
  if (!(await isAdmin())) return NextResponse.json({ ok: false }, { status: 401 });

  const url = new URL(request.url);
  const q = (url.searchParams.get("q") || "").trim();
  const status = url.searchParams.get("status") || ""; // "" | new | shipped | returned | cancelled
  const shipper = url.searchParams.get("shipper") || ""; // "" | igor | ivica  (tko je poslao)
  const cashF = url.searchParams.get("cash") || ""; // "" | collected | pending  (naplata poslanih)
  const courierF = url.searchParams.get("courier") || ""; // "" | gls | hp  (kurir poslanih)
  const deliveryF = url.searchParams.get("delivery") || ""; // "" | delivered | transit | prep  (GLS status dostave)
  const sort = url.searchParams.get("sort") || ""; // "" (new-first) | old | new
  const from = (url.searchParams.get("from") || "").trim(); // YYYY-MM-DD (Zagreb dan), prazno = bez donje granice
  const to = (url.searchParams.get("to") || "").trim(); // YYYY-MM-DD (Zagreb dan), prazno = bez gornje granice
  const page = Math.max(1, parseInt(url.searchParams.get("page") || "1", 10) || 1);

  // Period se mjeri po ZAGREBAČKOM danu (DST-sigurno): usporedimo "YYYY-MM-DD" stringove.
  const zDayFmt = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Zagreb", year: "numeric", month: "2-digit", day: "2-digit" });
  const inPeriod = (d: Date) => {
    if (!from && !to) return true;
    const day = zDayFmt.format(d);
    return (!from || day >= from) && (!to || day <= to);
  };

  const { riskMinFailed, costDres, costKomplet, costStreetwear } = await getSettingsFresh();
  // Custom proizvodi: streetwear slugovi (druga nabava) + mapa slika za thumbnaile.
  const customRows = await prisma.customProduct.findMany({ select: { slug: true, images: true, category: true } });
  const streetwearSlugs = new Set(
    customRows.filter((p) => p.category === "streetwear").map((p) => p.slug).filter((s): s is string => !!s)
  );
  // Igor 23.11.: dugi rukav i trenirka NEMAJU hlačice uz sebe → bez oznake "DJEČJI + hlačice".
  const noShortsSlugs = new Set(
    customRows.filter((p) => p.category === "dugi-rukav" || p.category === "trenirka" || p.category === "streetwear").map((p) => p.slug).filter((s): s is string => !!s)
  );
  const customImg = new Map<string, string>();
  for (const p of customRows) {
    if (!p.slug) continue;
    const first = parseImagesArr(p.images ?? null)[0];
    if (first) customImg.set(p.slug, first);
  }
  // Glavna slika stavke: custom uploadana → inače katalog dresa → inače null (fallback pločica).
  // Igor 20.11.: u narudžbi nove slike na vješalici (kao na stranici); stare fotke samo kao rezerva.
  const hangerImage = (slug: string): string | null => {
    const h = HANGER_IMAGES[slug];
    if (!h) return null;
    return h.kind === "dres" ? h.back : h.jakna ?? h.hlace ?? null;
  };
  // Igor 20.11.: slika stavke kao na stranici — dječji = dres + hlačice; uz loptu/kapu i njihova slika (+ naziv kluba).
  const clubKey = (label: string) => MIX_CLUBS.find((c) => c.label.toLowerCase() === label.trim().toLowerCase())?.key ?? null;
  const addonOf = (igrac: string, kind: "lopta" | "kapa" | "figura") => {
    const m = igrac.match(new RegExp(`\\+ ${kind} (.+?)(?= \\+ (?:lopta|kapa|figura) |$)`));
    if (!m) return null;
    const label = m[1].trim();
    if (kind === "figura") {
      const fk = MIX_FIGURES.find((f) => f.label.toLowerCase() === label.toLowerCase())?.key;
      return fk ? { label, img: `/mix/figura-${fk}.webp` } : null;
    }
    const key = clubKey(label);
    if (!key) return null; // npr. naziv kompleta "(dres + hlačice + lopta + kapa)" nije dodatak
    return { label, img: `/naslovnica/${kind === "lopta" ? "lopte-hd" : "kape-hd"}/${key}.webp` };
  };
  const isKidSize = (size: string) => /^\d{2,3}$/.test(size.trim());
  const itemScene = (it: { slug: string | null; igrac: string | null; size: string | null; segment: string | null }) => {
    const h = it.slug ? HANGER_IMAGES[it.slug] : undefined;
    const igrac = it.igrac || "";
    // Poklon paket bez dresa: košarica mu upiše segment "kid", ali u njemu NEMA dresa ni hlačica.
    const noShorts =
      (isPaketSlug(it.slug) && !isPaketKitSlug(it.slug)) ||
      (!!it.slug && noShortsSlugs.has(it.slug)) || h?.kind === "trenirka" || /dugi\s*rukav|trenirk/i.test(`${it.slug || ""} ${igrac}`);
    const kid = !noShorts && (it.segment === "kid" || isKidSize(it.size || ""));
    const lopta = addonOf(igrac, "lopta");
    const kapa = addonOf(igrac, "kapa");
    const figura = addonOf(igrac, "figura");
    return {
      lopta,
      kapa,
      figura,
      // naziv bez dodataka (dodaci se prikazuju zasebno)
      base: igrac.replace(lopta ? ` + lopta ${lopta.label}` : "", "").replace(kapa ? ` + kapa ${kapa.label}` : "", "").replace(figura ? ` + figura ${figura.label}` : "", ""),
      kid,
      shorts: kid && h && h.kind === "dres" ? h.shorts ?? null : null,
      // Igor 21.11.: na svakoj slici prednja I stražnja strana (dres, dugi rukav, trenirka); trenirka + hlače.
      front: h ? (h.kind === "dres" ? h.front ?? null : h.jaknaFront ?? null) : null,
      pants: h && h.kind === "trenirka" && h.jakna ? h.hlace ?? null : null,
    };
  };
  const itemImage = (slug: string | null | undefined): string | null =>
    slug ? hangerImage(slug) ?? customImg.get(slug) ?? getJerseyGallery(slug)[0]?.src ?? null : null;
  const all = await prisma.order.findMany({
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      createdAt: true,
      customerName: true,
      phone: true,
      email: true,
      ip: true,
      note: true,
      address: true,
      itemCount: true,
      total: true,
      shipping: true,
      status: true,
      cancelReason: true,
      shippedBy: true,
      courier: true,
      reference: true,
      tracking: true,
      pin: true,
      deliveredAt: true,
      deliveryStatus: true,
      deliveryInfo: true,
      promoCode: true,
      cashCollected: true,
      userId: true,
      items: { select: { id: true, slug: true, klub: true, igrac: true, size: true, segment: true, quantity: true, unitPrice: true } }
    }
  });

  const isSent = (s: string) => s === "shipped" || s === "done";

  // ── Rizik kupca ─────────────────────────────────────────────────────────
  // Po telefonu (phoneKey iz lib/utils) izbroji koliko je narudžbi propalo (otkazano ili vraćeno) i
  // koliko ih je uspješno preuzeto (naplaćeno pouzeće). Cijela povijest kupca.
  const historyByPhone = new Map<string, { failed: number; collected: number; total: number }>();
  for (const o of all) {
    const key = phoneKey(o.phone);
    if (!key) continue;
    const h = historyByPhone.get(key) || { failed: 0, collected: 0, total: 0 };
    h.total++;
    // Rizik = SAMO vraćene pošiljke (kupac odbio pouzeće). Otkazane ne broje —
    // njih otkaže Gazda ili su zbog njegove greške; ništa nije poslano ni izgubljeno.
    if (o.status === "returned") h.failed++;
    else if (isSent(o.status) && o.cashCollected) h.collected++;
    historyByPhone.set(key, h);
  }
  // Rizik POJEDINE narudžbe = propale narudžbe tog broja BEZ trenutne
  // (zanima nas ima li kupac RANIJE odbijanja, ne broji se ova narudžba).
  const riskFor = (o: { phone?: string | null; status: string }) => {
    const key = phoneKey(o.phone);
    const h = key ? historyByPhone.get(key) : null;
    if (!h) return { failed: 0, collected: 0, priorOrders: 0 };
    const isThisFailed = o.status === "returned";
    return {
      failed: h.failed - (isThisFailed ? 1 : 0), // ranija odbijanja
      collected: h.collected,
      priorOrders: h.total - 1
    };
  };

  // ── Spajanje: ista osoba (isti broj) ima više NEPOSLANIH narudžbi → ponudi "Spoji".
  const isOpen = (o: { status: string; tracking?: string | null; pin?: string | null }) => o.status === "new" && !o.tracking && !o.pin;
  const openByPhone = new Map<string, { id: string; reference: string; promo: boolean }[]>();
  for (const o of all) {
    const key = phoneKey(o.phone);
    if (!key || !isOpen(o)) continue;
    const arr = openByPhone.get(key) || [];
    arr.push({ id: o.id, reference: o.reference || getOrderReference(o.createdAt.toISOString()), promo: !!o.promoCode });
    openByPhone.set(key, arr);
  }
  // Dvije narudžbe s popust-kodom se ne spajaju (brojanje kodova je po narudžbi).
  const mergeFor = (o: { id: string; phone?: string | null; status: string; tracking?: string | null; pin?: string | null; promoCode?: string | null }) => {
    if (!isOpen(o)) return [];
    const key = phoneKey(o.phone);
    return (key ? openByPhone.get(key) || [] : [])
      .filter((x) => x.id !== o.id && !(x.promo && o.promoCode))
      .map(({ id, reference }) => ({ id, reference }));
  };

  // Datumski period prvo (lista + brojke poštuju odabrani period).
  const dateFiltered = from || to ? all.filter((o) => inPeriod(o.createdAt)) : all;

  // Sažetak PERIODA — samo po datumu, neovisno o statusu/pretrazi ("da sve piše").
  let periodCount = 0, periodPromet = 0, periodShipped = 0;
  for (const o of dateFiltered) {
    periodCount++;
    if (o.status !== "cancelled" && o.status !== "returned") periodPromet += o.total - (o.shipping ?? 0);
    if (o.status === "shipped" || o.status === "done") periodShipped++;
  }

  let filtered = dateFiltered;
  if (status === "shipped") filtered = filtered.filter((o) => isSent(o.status));
  else if (status) filtered = filtered.filter((o) => o.status === status);
  if (q) {
    const nq = deaccent(q);
    const dq = q.replace(/\D/g, "");
    // Pretraga se primjenjuje NA VEĆ FILTRIRANO (prije je resetirala status filter).
    filtered = filtered.filter((o) => {
      const inName = deaccent(o.customerName).includes(nq);
      const inAddr = deaccent(o.address || "").includes(nq);
      const inPhone = dq.length >= 3 && String(o.phone || "").replace(/\D/g, "").includes(dq);
      // Broj narudžbe (DRS-…) — klik na push obavijest otvara točno tu narudžbu.
      const inRef = q.length >= 6 && (o.reference || getOrderReference(o.createdAt.toISOString())).toUpperCase().includes(q.toUpperCase());
      return inName || inAddr || inPhone || inRef;
    });
  }
  // Tko je poslao (Igor / Ivica).
  if (shipper === "igor" || shipper === "ivica") {
    filtered = filtered.filter((o) => o.shippedBy === shipper);
  }
  // Naplata — odnosi se samo na POSLANE narudžbe.
  if (cashF === "collected" || cashF === "pending") {
    filtered = filtered.filter((o) => isSent(o.status) && (cashF === "collected" ? o.cashCollected : !o.cashCollected));
  }
  // Kurir — poslane (ili VRAĆENE) preko GLS-a ili HP-a. null tretiramo kao GLS.
  // Vraćene narudžbe su isto bile otpremljene kurirom, pa moraju ući u filter
  // (inače KURIR=GLS + DOSTAVA=Vraćeno ne bi pokazao ništa).
  if (courierF === "gls" || courierF === "hp" || courierF === "osobno") {
    filtered = filtered.filter((o) => (isSent(o.status) || o.status === "returned") && (courierF === "hp" ? o.courier === "hp" : courierF === "osobno" ? o.courier === "osobno" : o.courier !== "hp" && o.courier !== "osobno"));
  }
  // Status dostave (auto-provjera): dostavljeno / na dostavi / u pripremi.
  // Samo NE-prikupljene — prikupljeno = završeno, ne prati se više dostava.
  if (deliveryF === "delivered" || deliveryF === "returned" || deliveryF === "transit" || deliveryF === "prep") {
    filtered = filtered.filter((o) => (o.deliveryStatus || "") === deliveryF && !o.cashCollected);
  }

  if (sort === "old") {
    filtered = [...filtered].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  } else if (sort === "new") {
    filtered = [...filtered].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  } else {
    // Zadano: neposlane ("new") prve, ostalo po datumu (prisma već vraća datum desc; stabilan sort).
    const rank = (s: string) => (s === "new" ? 0 : 1);
    filtered = [...filtered].sort((a, b) => rank(a.status) - rank(b.status));
  }

  const total = filtered.length;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const slice = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  // Sažetak pouzeća (nad SVIM poslanim narudžbama, neovisno o pretrazi/filteru).
  // Prikupio = tko je poslao (shippedBy). Iznos = ROBA BEZ DOSTAVE (dostava nije
  // prihod — to je povrat onoga što je pošiljatelj platio iz svog džepa).
  // Komplet (dres + hlačice + lopta + kapa) ima drukčiju maržu → broji se odvojeno od dresa.
  // Poklon paket nikad nije komplet (svoja nabava, vidi orderCost).
  const isKomplet = (it: { slug?: string | null; klub?: string | null; igrac?: string | null }) =>
    !isPaketSlug(it.slug) &&
    (/komplet/i.test(it.slug || "") || /komplet/i.test(it.klub || "") || /komplet/i.test(it.igrac || ""));

  // Koliko je dresova/kompleta u SVIM filtriranim narudžbama (ne samo na ovoj
  // stranici) — popis se učitava stranicu po stranicu, pa se ne može zbrojiti
  // na klijentu. Komplet se broji odvojeno (drukčija marža), isto kao u sažetku.
  let filteredDresovi = 0, filteredKompleti = 0;
  for (const o of filtered) {
    for (const it of o.items) { const q = it.quantity || 1; if (isKomplet(it)) filteredKompleti += q; else filteredDresovi += q; }
  }

  // Sažetak razloga otkazivanja (nad SVIM otkazanim narudžbama) — da Gazda vidi
  // obrazac: "15× nemam veličinu, 8× predugo čekanje…".
  const cancelReasons: { reason: string; count: number }[] = (() => {
    const m = new Map<string, number>();
    for (const o of all) {
      if (o.status !== "cancelled") continue;
      const r = (o.cancelReason || "").trim() || "Bez razloga";
      m.set(r, (m.get(r) || 0) + 1);
    }
    return [...m.entries()].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count);
  })();

  const sent = all.filter((o) => o.status === "shipped" || o.status === "done");
  const cash = {
    pendingCount: 0, pendingTotal: 0, pendingDresovi: 0, pendingKompleti: 0,
    collectedTotal: 0, collectedDresovi: 0, collectedKompleti: 0,
    igorCollected: 0, ivicaCollected: 0, igorPending: 0, ivicaPending: 0,
    igorDresovi: 0, igorKompleti: 0, ivicaDresovi: 0, ivicaKompleti: 0
  };
  for (const o of sent) {
    // PRIKAZ: puni iznos pouzeća (roba + dostava) — usklađeno s "za sjesti na račun" i bankom.
    const amt = o.total;
    let dresovi = 0, kompleti = 0;
    for (const it of o.items) { const q = it.quantity || 1; if (isKomplet(it)) kompleti += q; else dresovi += q; }
    const who = o.shippedBy === "ivica" ? "ivica" : o.shippedBy === "igor" ? "igor" : "";
    if (o.cashCollected) {
      cash.collectedTotal += amt; cash.collectedDresovi += dresovi; cash.collectedKompleti += kompleti;
      if (who === "igor") { cash.igorCollected += amt; cash.igorDresovi += dresovi; cash.igorKompleti += kompleti; }
      else if (who === "ivica") { cash.ivicaCollected += amt; cash.ivicaDresovi += dresovi; cash.ivicaKompleti += kompleti; }
    } else {
      cash.pendingCount++; cash.pendingTotal += amt; cash.pendingDresovi += dresovi; cash.pendingKompleti += kompleti;
      if (who === "igor") cash.igorPending += amt; else if (who === "ivica") cash.ivicaPending += amt;
    }
  }

  // Dostavljeno ali još NENAPLAĆENO — novac koji treba sjesti na račun (pouzeće u pipelineu).
  // SAMO GLS: kod GLS-a pouzeće ide preko GLS-a na bankovni račun. HP dostave su keš u ruci
  // (dobiješ gotovinu na dostavi), to ne sjeda na račun pa se ovdje ne broji.
  // Nabava po artiklu (uz količinu): streetwear > komplet > dres. Neto = cijena − nabava
  // (isti model kao profit u admin-metrics; dostava se ne oduzima, kao kod "komplet 40 − 18 = 22").
  const orderCost = (o: { items: { slug?: string | null; klub?: string | null; igrac?: string | null; quantity?: number | null }[] }) => {
    let c = 0;
    for (const it of o.items) {
      const qty = it.quantity || 1;
      // Poklon paket (po slugu): bez dresa 14 €, s dresom 14 € + dječji dres (costDres).
      const unit = isPaketKitSlug(it.slug) ? COST_PAKET_EUR + costDres
        : isPaketSlug(it.slug) ? COST_PAKET_EUR
        : it.slug && streetwearSlugs.has(it.slug) ? costStreetwear : isKomplet(it) ? costKomplet : costDres;
      c += unit * qty;
    }
    return c;
  };

  let deliveredPendingTotal = 0, deliveredPendingCount = 0, deliveredPendingNet = 0;
  // glsPendingTotal = SVE GLS pouzeće koje tek treba sjesti na račun (poslano + nenaplaćeno).
  // Iznosi su PUNI iznos pouzeća (roba + dostava) jer GLS na račun uplati baš toliko —
  // tako se "za sjesti na račun" poklapa s bankom i s alatom GLS isplata.
  let glsPendingTotal = 0;
  for (const o of all) {
    const isGlsPending = isSent(o.status) && !o.cashCollected && o.courier !== "hp" && o.courier !== "osobno";
    if (!isGlsPending) continue;
    const cod = o.total; // puni iznos pouzeća (sjeda na račun)
    const netRobe = o.total - (o.shipping ?? 0); // neto roba (za profit; dostava nije prihod)
    glsPendingTotal += cod;
    if (o.deliveryStatus === "delivered") {
      deliveredPendingTotal += cod;
      deliveredPendingNet += netRobe - orderCost(o);
      deliveredPendingCount++;
    }
  }

  // Obogati IP-ove država + provajder (IPinfo) — da se botovi vide na prvi pogled.
  const geos = await lookupIps(slice.map((o) => o.ip));
  const ipInfoFor = (ip: string | null) => {
    const g = ip ? geos.get(ip) : undefined;
    return g ? `${g.flag} ${g.country}${g.org ? " · " + g.org : ""}` : "";
  };

  return NextResponse.json({
    ok: true,
    page,
    pages,
    total,
    periodSummary: { count: periodCount, promet: periodPromet, shipped: periodShipped },
    filteredDresovi,
    filteredKompleti,
    cash,
    deliveredPending: { total: deliveredPendingTotal, count: deliveredPendingCount, glsPendingTotal, net: deliveredPendingNet },
    cancelReasons,
    orders: slice.map((o) => ({
      id: o.id,
      date: o.createdAt.toLocaleDateString("hr-HR"),
      reference: o.reference || getOrderReference(o.createdAt.toISOString()),
      customerName: formatCroatianName(o.customerName),
      phone: o.phone || "",
      email: o.email || "",
      ip: o.ip || "",
      ipInfo: ipInfoFor(o.ip),
      note: repairText(o.note || ""),
      address: repairText(o.address || ""),
      itemCount: o.itemCount,
      total: o.total - (o.shipping ?? 0),
      cod: o.total, // puni iznos koji kupac plaća pouzećem (roba + dostava) — za paket.hr
      status: o.status,
      cancelReason: o.cancelReason || null,
      shippedBy: o.shippedBy || null,
      courier: o.courier || null,
      tracking: o.tracking || "",
      pin: o.pin || null,
      delivered: !!o.deliveredAt,
      deliveryStatus: o.deliveryStatus || null,
      deliveryInfo: o.deliveryInfo || null,
      promoCode: o.promoCode || null,
      cashCollected: o.cashCollected,
      registered: !!o.userId,
      risk: { ...riskFor(o), min: riskMinFailed },
      mergeWith: mergeFor(o),
      items: o.items.map((it) => ({
        id: it.id,
        slug: it.slug || null,
        image: itemImage(it.slug),
        scene: itemScene(it),
        klub: repairText(it.klub || ""),
        igrac: repairText(it.igrac || ""),
        label: repairText([it.klub, it.igrac].filter(Boolean).join(" — ")),
        size: it.size || "",
        quantity: it.quantity,
        unitPrice: it.unitPrice
      }))
    }))
  });
}
