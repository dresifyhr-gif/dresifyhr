import { NextResponse } from "next/server";

import { notifyAutoReturned } from "@/lib/gls-notify";
import { checkGlsDeliveries } from "@/lib/gls-tracking";
import { sendAdminTelegramText } from "@/lib/notifications";
import { buildReturnedText, sendReturnedPush } from "@/lib/push";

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
  // Ako je u istoj provjeri već i stigao natrag, dovoljna je samo ta druga obavijest.
  const back = new Set(r.autoReturned.map((a) => a.tracking));
  const onTheWay = r.returnedList.filter((x) => !back.has(x.tracking));
  if (onTheWay.length > 0) {
    try {
      await sendReturnedPush(onTheWay);
      returnedNotified = true;
    } catch (e) {
      console.error("[cron/gls] push o povratu nije uspio:", e);
    }
    try {
      await sendAdminTelegramText(`↩ Povrat: ${buildReturnedText(onTheWay)}`);
    } catch (e) {
      console.error("[cron/gls] Telegram o povratu nije uspio:", e);
    }
  }

  await notifyAutoReturned(r.autoReturned);

  return NextResponse.json({ ok: true, ...r, returnedNotified });
}
