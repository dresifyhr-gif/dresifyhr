// Web Push (PWA obavijesti) — slanje na admin uređaje koji su uključili obavijesti.
// VAPID ključevi dolaze iz env-a; ako ih nema, sve tiho ne radi (configured=false),
// pa NIŠTA ne puca (narudžbe rade i bez konfiguriranog pusha). Istekle pretplate
// (404/410) automatski se brišu pri slanju.
import webpush from "web-push";

import { prisma } from "@/lib/prisma";
import { getOrderReference, type OrderPayload } from "@/lib/orders";
import { CONTACT_EMAIL } from "@/lib/site";

const PUBLIC_KEY = (process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || process.env.VAPID_PUBLIC_KEY || "").trim();
const PRIVATE_KEY = (process.env.VAPID_PRIVATE_KEY || "").trim();
const SUBJECT = (process.env.VAPID_SUBJECT || `mailto:${CONTACT_EMAIL}`).trim();

let configured = false;
if (PUBLIC_KEY && PRIVATE_KEY) {
  try {
    webpush.setVapidDetails(SUBJECT, PUBLIC_KEY, PRIVATE_KEY);
    configured = true;
  } catch (e) {
    console.error("[push] VAPID setup nije uspio (provjeri ključeve):", e);
  }
}

export function pushConfigured() {
  return configured;
}

export type PushMessage = {
  title: string;
  body: string;
  url?: string; // odredište na klik (default /admin/)
  tag?: string; // grupiranje / zamjena iste obavijesti
  kind?: string; // "order" | "daily" | "test"
  itemId?: string; // Media autopilot: za gumb "Zaustavi" u samoj obavijesti
};

type SubRow = { id: string; endpoint: string; p256dh: string; auth: string };

// Interno: pošalji na zadane pretplate, očisti istekle. Nikad ne baca.
async function sendToSubs(subs: SubRow[], msg: PushMessage) {
  if (!configured || subs.length === 0) {
    return { configured, sent: 0, failed: 0, pruned: 0 };
  }
  const payload = JSON.stringify({
    title: msg.title,
    body: msg.body,
    url: msg.url || "/admin/",
    tag: msg.tag,
    kind: msg.kind || "info",
    itemId: msg.itemId
  });
  const stale: string[] = [];
  let sent = 0;
  let failed = 0;

  await Promise.all(
    subs.map(async (s) => {
      try {
        await webpush.sendNotification(
          { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
          payload,
          // timeout: zaglavljen push endpoint ne smije držati order-flow (awaitан je);
          // 5s pa padne (hvata try/catch). NE prelazimo na fire-and-forget — Vercel
          // serverless može ne izvršiti posao koji nije awaitан prije odgovora.
          { TTL: 3600, urgency: "high", timeout: 5000 }
        );
        sent++;
      } catch (e: unknown) {
        const code = (e as { statusCode?: number })?.statusCode;
        if (code === 404 || code === 410) {
          stale.push(s.id); // pretplata istekla / uređaj odjavljen → očisti
        } else {
          console.error("[push] slanje nije uspjelo:", code, (e as { body?: string })?.body || (e as Error)?.message);
        }
        failed++;
      }
    })
  );

  let pruned = 0;
  if (stale.length) {
    try {
      const r = await prisma.pushSubscription.deleteMany({ where: { id: { in: stale } } });
      pruned = r.count;
    } catch {
      /* čišćenje je best-effort */
    }
  }
  return { configured, sent, failed, pruned };
}

// Pošalji na SVE admin pretplate.
export async function sendPushToAll(msg: PushMessage) {
  if (!configured) return { configured: false, sent: 0, failed: 0, pruned: 0 };
  let subs: SubRow[] = [];
  try {
    subs = await prisma.pushSubscription.findMany({ select: { id: true, endpoint: true, p256dh: true, auth: true } });
  } catch (e) {
    console.error("[push] učitavanje pretplata nije uspjelo:", e);
    return { configured: true, sent: 0, failed: 0, pruned: 0 };
  }
  return sendToSubs(subs, msg);
}

// Pošalji na jednu pretplatu po endpointu (za "Pošalji test").
export async function sendPushToEndpoint(endpoint: string, msg: PushMessage) {
  if (!configured) return { configured: false, sent: 0, failed: 0, pruned: 0 };
  let sub: SubRow | null = null;
  try {
    sub = await prisma.pushSubscription.findUnique({
      where: { endpoint },
      select: { id: true, endpoint: true, p256dh: true, auth: true }
    });
  } catch {
    /* ignore */
  }
  if (!sub) return { configured: true, sent: 0, failed: 0, pruned: 0 };
  return sendToSubs([sub], msg);
}

// "Ivana Rukavina" → "Ivana R." (kratko za obavijest na mobitelu).
function shortName(full: string) {
  const parts = (full || "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "Kupac";
  if (parts.length === 1) return parts[0];
  return `${parts[0]} ${parts[parts.length - 1].charAt(0).toUpperCase()}.`;
}

// Tekst obavijesti o novim povratima (GLS/HP kurir javio povrat). Do 3 imena pa "+N".
// SAMO obavijest — status se mijenja tek kad GLS pokaže da je paket stigao natrag.
export function buildReturnedText(list: { name: string; total: number }[]) {
  const shown = list.slice(0, 3).map((r) => `${shortName(r.name)} (${(r.total || 0).toFixed(2).replace(".", ",").replace(",00", "")} €)`);
  const more = list.length > 3 ? ` +${list.length - 3}` : "";
  return `${shown.join(", ")}${more} — vraća se; kad ga GLS vrati nama, sam se označi "Vraćeno"`;
}

// Novi povrati iz GLS crona → JEDAN push svima. Best-effort (pozivatelj hvata grešku).
export async function sendReturnedPush(list: { name: string; total: number }[]) {
  if (list.length === 0) return { configured, sent: 0, failed: 0, pruned: 0 };
  return sendPushToAll({
    title: list.length === 1 ? "↩ Povrat" : `↩ Povrati (${list.length})`,
    body: buildReturnedText(list),
    url: "/admin/narudzbe/",
    tag: "returned",
    kind: "returned"
  });
}

// Povrati koji su STIGLI natrag (GLS) i sami su označeni "Vraćeno". Stavke kojima zaliha
// nije vraćena (npr. veličina bez praćenog stanja) izričito navedi, da se upišu ručno.
export function buildAutoReturnedText(list: { name: string; items: string; notRestocked: string }[]) {
  return list
    .map((r) => `${shortName(r.name)}${r.items ? ` (${r.items})` : ""}${r.notRestocked ? ` — zaliha NIJE vraćena za: ${r.notRestocked}` : " — vraćeno na stanje"}`)
    .join("; ");
}
export async function sendAutoReturnedPush(list: { name: string; items: string; notRestocked: string }[]) {
  if (list.length === 0) return { configured, sent: 0, failed: 0, pruned: 0 };
  return sendPushToAll({
    title: list.length === 1 ? "↩ Povrat stigao natrag" : `↩ Povrati stigli natrag (${list.length})`,
    body: buildAutoReturnedText(list),
    url: "/admin/narudzbe/",
    tag: "auto-returned",
    kind: "returned"
  });
}

// Nova narudžba → push svima. Best-effort (pozivatelj hvata grešku).
export async function sendNewOrderPush(order: OrderPayload) {
  const ref = getOrderReference(order.createdAt);
  const total = (order.total ?? 0).toFixed(2).replace(".", ",");
  const items = order.itemCount ?? order.items?.length ?? 0;
  const city = order.city ? ` · ${order.city}` : "";
  return sendPushToAll({
    title: "🛒 Nova narudžba!",
    body: `${order.name || "Kupac"}${city} — ${total} € · ${items} ${items === 1 ? "artikl" : "artikla"}`,
    url: `/admin/narudzbe/?q=${encodeURIComponent(ref)}`, // ravno na tu narudžbu
    tag: `order-${ref}`,
    kind: "order"
  });
}

// Pošalji samo vlasniku/vlasnicima (OWNER profili) — za Media obavijesti
// (jutarnji pregled, objavljeno/nije uspjelo). Ostali u obitelji ih ne dobivaju.
export async function sendPushToOwners(msg: PushMessage) {
  if (!configured) return { configured: false, sent: 0, failed: 0, pruned: 0 };
  let subs: SubRow[] = [];
  try {
    const owners = await prisma.adminUser.findMany({ where: { role: "OWNER", active: true }, select: { username: true } });
    // + "Igor": sintetički vlasnik stare zajedničke lozinke (lib/admin-auth getAdminUser).
    const names = Array.from(new Set([...owners.map((o) => o.username), "Igor"]));
    subs = await prisma.pushSubscription.findMany({
      where: { username: { in: names } },
      select: { id: true, endpoint: true, p256dh: true, auth: true }
    });
  } catch (e) {
    console.error("[push] učitavanje vlasnikovih pretplata nije uspjelo:", e);
    return { configured: true, sent: 0, failed: 0, pruned: 0 };
  }
  return sendToSubs(subs, msg);
}
