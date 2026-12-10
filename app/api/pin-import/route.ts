import { NextResponse } from "next/server";

import { prisma } from "@/lib/prisma";
import { sendShippedTrackingEmail, sendPinTelegram } from "@/lib/notifications";
import { getOrderReference } from "@/lib/orders";
import { notifyAutoReturned } from "@/lib/gls-notify";
import { checkGlsDeliveries } from "@/lib/gls-tracking";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

// Automatski uvoz GLS paketomat PIN-ova iz paket.hr mailova.
// Google Apps Script čita nove mailove, izvuče PIN + ime primatelja + paket.hr ID,
// i šalje ovamo. Spajamo na pravu Dresify narudžbu po imenu i prezimenu.
// Zaštita: tajni ključ u zaglavlju (PIN_IMPORT_SECRET), jer Apps Script nema admin cookie.

const deaccent = (s: string) =>
  String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d");

export async function POST(request: Request) {
  const secret = process.env.PIN_IMPORT_SECRET || "";
  if (!secret || request.headers.get("x-pin-secret") !== secret) {
    return NextResponse.json({ ok: false, message: "Unauthorized" }, { status: 401 });
  }

  const body = await request.json().catch(() => ({}));

  // Test slanja maila (za provjeru Resend/inbox) — pošalje "poslano" primjer na zadanu adresu.
  const testEmail = String(body?.testEmail || "").trim();
  if (testEmail) {
    const r = await sendShippedTrackingEmail({ email: testEmail, customerName: "Test Kupac", tracking: "08025585905", courier: "gls" });
    return NextResponse.json({ ok: true, test: true, configured: r.configured, sent: r.sent });
  }

  // Provjera GLS dostave — čita tracking stranicu za sve poslane GLS pošiljke i označi dostavljene.
  if (body?.glsCheck === true) {
    const r = await checkGlsDeliveries({ dryRun: body?.dryRun === true });
    if (body?.dryRun !== true) await notifyAutoReturned(r.autoReturned);
    return NextResponse.json({ ok: true, glsCheck: true, dryRun: body?.dryRun === true, ...r });
  }

  // Backfill "poslano" maila za već poslane narudžbe s trackingom koje kupci nisu dobili.
  // dryRun (default) samo vrati listu; slanje tek kad se izričito pošalje dryRun:false.
  if (body?.backfill === true) {
    const sinceDays = Number(body?.sinceDays) > 0 ? Number(body.sinceDays) : 3;
    const dryRun = body?.dryRun !== false;
    const exclude = new Set((Array.isArray(body?.exclude) ? body.exclude : []).map((e: string) => String(e).toLowerCase().trim()));
    const cutoff = new Date(Date.now() - sinceDays * 86_400_000);
    const rows = await prisma.order.findMany({
      where: { status: { in: ["shipped", "done"] }, shippedEmailAt: null, shippedAt: { gte: cutoff } },
      select: { id: true, customerName: true, email: true, tracking: true, courier: true, shippedAt: true }
    });
    const cand = rows.filter((o) => (o.tracking || "").trim() && (o.email || "").trim() && !exclude.has((o.email || "").toLowerCase().trim()));
    if (dryRun) {
      return NextResponse.json({
        ok: true, backfill: true, dryRun: true, count: cand.length,
        preview: cand.map((o) => ({ ime: o.customerName, email: o.email, tracking: o.tracking, poslano: o.shippedAt }))
      });
    }
    let sent = 0;
    for (const o of cand) {
      try {
        const r = await sendShippedTrackingEmail({ email: o.email, customerName: o.customerName, tracking: (o.tracking || "").trim(), courier: o.courier });
        if (r.sent) { await prisma.order.update({ where: { id: o.id }, data: { shippedEmailAt: new Date() } }); sent++; }
      } catch {}
    }
    return NextResponse.json({ ok: true, backfill: true, sent, total: cand.length });
  }

  const pin = String(body?.pin || "").trim();
  const tracking = String(body?.tracking || "").trim();
  const ime = String(body?.ime || "").trim();
  const prezime = String(body?.prezime || "").trim();
  const paketId = String(body?.paketId || "").trim() || null;
  // Dresify referenca (DRS-…) iz polja "Referenca" u paket.hr mailu — najtočnije spajanje.
  const referenca = String(body?.referenca || body?.reference || "").trim().toUpperCase();

  // ── Uvoz TRACKING broja (drugi paket.hr mail, nakon predaje u paketomat) ──
  // Spaja se na narudžbu po paket.hr ID-u (koji smo spremili kad je stigao PIN).
  if (tracking) {
    if (!paketId) return NextResponse.json({ ok: false, message: "Tracking bez paketId" }, { status: 400 });
    const ord = await prisma.order.findFirst({ where: { paketId }, select: { id: true, customerName: true, tracking: true, email: true, courier: true, shippedEmailAt: true } });
    if (!ord) return NextResponse.json({ ok: true, matched: false, reason: "Nema narudžbe s tim paket.hr ID-om", paketId });
    let emailed = false;
    if (ord.tracking !== tracking) {
      await prisma.order.update({ where: { id: ord.id }, data: { tracking } });
      // Auto-mail kupcu "poslano + tracking" — samo kad tracking prvi put dođe i ako nije već poslan (dedup).
      if (!ord.shippedEmailAt) {
        try {
          const r = await sendShippedTrackingEmail({ email: ord.email, customerName: ord.customerName, tracking, courier: ord.courier });
          if (r.sent) { await prisma.order.update({ where: { id: ord.id }, data: { shippedEmailAt: new Date() } }); emailed = true; }
        } catch {}
      }
    }
    return NextResponse.json({ ok: true, matched: true, orderId: ord.id, customerName: ord.customerName, tracking, emailed });
  }

  if (!pin || (!ime && !prezime)) {
    return NextResponse.json({ ok: false, message: "Nedostaje pin ili ime" }, { status: 400 });
  }

  // Idempotentno: ako je taj PIN već negdje upisan (isti paket.hr ID ili isti PIN), ne diramo.
  const already = await prisma.order.findFirst({
    where: paketId ? { OR: [{ paketId }, { pin }] } : { pin },
    select: { id: true, customerName: true }
  });
  if (already) {
    return NextResponse.json({ ok: true, matched: true, orderId: already.id, alreadyHad: true, customerName: already.customerName });
  }

  // 1) Po referenci (DRS-…) — paket.hr mail je nosi u polju "Referenca" (puni je auto-popuna).
  if (/^DRS-\d{6}-\d{4}$/.test(referenca)) {
    const byRef = await prisma.order.findFirst({
      where: { reference: referenca, status: { in: ["new", "shipped"] }, pin: null },
      select: { id: true, customerName: true, createdAt: true }
    });
    if (byRef) return attach(byRef, pin, paketId);
  }

  // 2) Po imenu: SAMO aktivne narudžbe (nova/poslana), bez PIN-a, čije ime sadrži i ime i
  // prezime primatelja (bez dijakritike). Otkazane/vraćene/gotove ne diramo — inače PIN može
  // sjesti na krivu narudžbu istog imena. Bez vremenskog prozora: narudžba može čekati robu tjednima.
  const orders = await prisma.order.findMany({
    where: { status: { in: ["new", "shipped"] }, pin: null },
    orderBy: { createdAt: "desc" },
    select: { id: true, customerName: true, createdAt: true }
  });
  const dIme = deaccent(ime);
  const dPrez = deaccent(prezime);
  let matches = orders.filter((o) => {
    const n = deaccent(o.customerName);
    return (!dIme || n.includes(dIme)) && (!dPrez || n.includes(dPrez));
  });

  // Isti kupac s davnom narudžbom koja je ostala "poslano" bez PIN-a (prije uvoza PIN-ova)
  // ne smije blokirati novu: ako je točno jedna narudžba iz zadnjih 45 dana, a ostale su
  // starije, PIN ide na nju. (Npr. Toni Matijević: srpanj + studeni.)
  if (matches.length > 1) {
    const recent = matches.filter((o) => Date.now() - o.createdAt.getTime() <= RECENT_MS);
    if (recent.length === 1) matches = recent;
  }

  if (matches.length === 0) {
    // Nije spojeno (npr. ponovno slanje narudžbe koja već ima stari PIN) — PIN ipak ide na
    // Telegram s upozorenjem da se ne izgubi; Apps Script to logira, a Gazda upiše ručno.
    await sendPinTelegram(`${ime} ${prezime}`.trim(), pin, "⚠️ NESPOJENO — nije pronađena narudžba, upiši ručno").catch(() => {});
    return NextResponse.json({ ok: true, matched: false, reason: "Nema narudžbe s tim imenom", ime, prezime });
  }

  if (matches.length > 1) {
    // Više aktivnih narudžbi s istim imenom — NE pogađamo. PIN ne upisujemo nikamo,
    // ali ga ipak proslijedimo na Telegram s upozorenjem da čovjek ručno provjeri.
    const refs = matches.map((o) => `${o.customerName} ${getOrderReference(o.createdAt.toISOString())}`).join(", ");
    const who = `${ime} ${prezime}`.trim();
    await sendPinTelegram(who, pin, `⚠️ NESIGURNO — više narudžbi s istim imenom: ${refs}`).catch(() => {});
    return NextResponse.json({
      ok: true,
      matched: false,
      ambiguous: true,
      reason: "Više narudžbi s istim imenom — PIN nije upisan, provjeri ručno",
      ime,
      prezime,
      candidates: matches.map((o) => o.id)
    });
  }

  return attach(matches[0], pin, paketId);
}

const RECENT_MS = 45 * 86_400_000;

async function attach(best: { id: string; customerName: string; createdAt: Date }, pin: string, paketId: string | null) {
  await prisma.order.update({ where: { id: best.id }, data: { pin, ...(paketId ? { paketId } : {}) } });

  // Novi PIN → pošalji na "Dresify pinovi" Telegram bot (ime + prezime + PIN). Best-effort.
  await sendPinTelegram(best.customerName, pin, getOrderReference(best.createdAt.toISOString())).catch(() => {});

  return NextResponse.json({
    ok: true,
    matched: true,
    orderId: best.id,
    customerName: best.customerName,
    ambiguous: false
  });
}
