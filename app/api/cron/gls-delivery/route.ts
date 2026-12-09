import { NextResponse } from "next/server";

import { checkGlsDeliveries } from "@/lib/gls-tracking";
import { sendAdminTelegramText } from "@/lib/notifications";
import { buildAutoReturnedText, buildReturnedText, sendAutoReturnedPush, sendReturnedPush } from "@/lib/push";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

// Vercel Cron (raspored u vercel.json). Vercel automatski šalje
// Authorization: Bearer $CRON_SECRET ako je CRON_SECRET env postavljen.
// Bez ispravnog ključa → 401 (da endpoint ne bude javno okidan).
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }
  const r = await checkGlsDeliveries();

  // Novi povrati (krenuli natrag) → JEDNA obavijest (push + Telegram). Kad paket stigne
  // natrag k nama, checkGlsDeliveries ga SAM označi "Vraćeno" (zaliha natrag) — o tome
  // ide zasebna obavijest ispod. Best-effort: greška obavijesti nikad ne ruši cron.
  let returnedNotified = false;
  if (r.returnedList.length > 0) {
    try {
      await sendReturnedPush(r.returnedList);
      returnedNotified = true;
    } catch (e) {
      console.error("[cron/gls] push o povratu nije uspio:", e);
    }
    try {
      await sendAdminTelegramText(`↩ Povrat: ${buildReturnedText(r.returnedList)}`);
    } catch (e) {
      console.error("[cron/gls] Telegram o povratu nije uspio:", e);
    }
  }

  if (r.autoReturned.length > 0) {
    try {
      await sendAutoReturnedPush(r.autoReturned);
    } catch (e) {
      console.error("[cron/gls] push o auto povratu nije uspio:", e);
    }
    try {
      await sendAdminTelegramText(`↩ Stiglo natrag, označeno "Vraćeno" i vraćeno na stanje: ${buildAutoReturnedText(r.autoReturned)}`);
    } catch (e) {
      console.error("[cron/gls] Telegram o auto povratu nije uspio:", e);
    }
  }

  return NextResponse.json({ ok: true, ...r, returnedNotified });
}
