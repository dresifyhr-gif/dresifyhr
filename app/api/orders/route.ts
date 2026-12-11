import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";

import { parseOrderPayload } from "@/lib/orders";
import { lookupPromo } from "@/lib/promo-db";
import { phoneKey } from "@/lib/utils";
import { SHIPPING_PRICE_EUR, FREE_SHIPPING_THRESHOLD_EUR, JERSEY_PRICE_EUR } from "@/lib/site";
import { sendOrderNotifications, sendAdminTelegramText } from "@/lib/notifications";
import { sendNewOrderPush } from "@/lib/push";
import { logOrderToSheet } from "@/lib/sheets";
import { saveOrderToDb } from "@/lib/order-db";
import { getProductsFresh } from "@/lib/data/product-overrides";
import { getJerseyBySlug, getJerseySizeOptions, isPurchasable } from "@/lib/data/jerseys";
import { isSizelessPaket } from "@/lib/paket";
import { normalizeIgHandle, autoEnterGiveaway } from "@/lib/giveaway";
import { sendCapiPurchase } from "@/lib/meta-capi";
import { cartShortages } from "@/lib/paket-stock";
import { decrementSizeStock } from "@/lib/stock";
import { bustCache } from "@/lib/cache-tags";
import { MIX_ADDON_PRICE_EUR, addonCount, addonsText, isMixEligible, stripAddonText, type MixAddons } from "@/lib/mix";

export const runtime = "nodejs";

// Iz Cookie headera izvuče _fbp/_fbc (Meta browser identifikatori) — jako
// poboljšava povezivanje server-side kupnje s korisnikom (match quality).
function readFbCookies(cookieHeader: string | null) {
  const get = (name: string) => cookieHeader?.match(new RegExp(`${name}=([^;]+)`))?.[1];
  return { fbp: get("_fbp"), fbc: get("_fbc") };
}

// Serverska provjera dostupnosti pri narudžbi — da rasprodana veličina/segment
// NE prođe čak i ako je kupac imao staru (keširanu) stranicu otvorenu. Čita stanje
// IZRAVNO iz baze (getProductsFresh), na keš pada samo kad baza ne radi.
// Fail-open: ako provjera pukne, ne blokira narudžbu (nikad ne rušimo prodaju).
type FreshProducts = Map<string, ReturnType<typeof getJerseyBySlug>>;

// Svježe iz baze, jednim upitom za sve artikle (ne iz keša trgovine). Koristi se i za
// provjeru zalihe i za cijene. Kad baza ne radi → prazna mapa (fail-open).
async function loadFreshProducts(items: { slug: string }[]): Promise<FreshProducts> {
  const slugs = Array.from(new Set(items.map((it) => it.slug).filter(Boolean)));
  if (!slugs.length) return new Map();
  return getProductsFresh(slugs.map((slug) => ({ slug, base: getJerseyBySlug(slug) }))).catch(() => new Map());
}

// SIGURNOST NOVCA: cijena svakog artikla uzima se iz kataloga (baze), ne od klijenta.
// Ručne/nepoznate stavke zadržavaju klijentsku cijenu. Vraća novi subtotal.
function repriceItems(items: { slug: string; unitPrice: number; addons?: MixAddons }[], products: FreshProducts) {
  let changed = false;
  for (const it of items) {
    const p = it.slug ? products.get(it.slug) : undefined;
    // Mix: lopta/kapa +10 € svaka — cijena kataloga + dodaci (applyMixAddons ih je već provjerio).
    // Većina dresova nema upisanu cijenu (= zadanih 20 €), pa za mix stavke uzimamo
    // zadanu — inače bi klijentska cijena prošla bez provjere dodataka.
    const n = addonCount(it.addons);
    const base = typeof p?.price === "number" ? p.price : p && n ? JERSEY_PRICE_EUR : undefined;
    const price = typeof base === "number" ? base + n * MIX_ADDON_PRICE_EUR : undefined;
    if (typeof price === "number" && price > 0 && price !== it.unitPrice) {
      it.unitPrice = price;
      changed = true;
    }
  }
  return { changed, subtotal: items.reduce((sum, it) => sum + (it.unitPrice || 0), 0) };
}

// "Složi svoj mix": dodaci samo uz dresove koji ih smiju imati; inače se odbacuju
// (repriceItems tada vrati cijenu na katalošku). Tekst dodataka ide u igrac stavke,
// pa ga vide admin, mailovi, Sheets i obračun nabave (mixAddonsInText).
function applyMixAddons(items: { slug: string; igrac: string; addons?: MixAddons }[], products: FreshProducts) {
  for (const it of items) {
    it.igrac = stripAddonText(it.igrac || ""); // dodatke upisuje SAMO server (i naplati ih)
    if (!addonCount(it.addons)) { it.addons = undefined; continue; }
    const p = (it.slug ? products.get(it.slug) : undefined) ?? (it.slug ? getJerseyBySlug(it.slug) : undefined);
    if (!p || !isMixEligible(p)) { it.addons = undefined; continue; }
    it.igrac = `${it.igrac}${addonsText(it.addons)}`;
  }
}

async function findUnavailableItems(
  items: { slug: string; klub: string; igrac: string; size: string }[],
  products: FreshProducts
) {
  const bad: string[] = [];
  // Poklon paket BEZ dresa nema veličinu — blokira se samo kad je ručno rasprodan
  // (outOfStock "all" ili stock 0), isto pravilo kao na stranici (isPurchasable).
  const sizeless = (slug: string) => {
    const p = products.get(slug);
    return p ? isSizelessPaket(p) : isSizelessPaket({ slug });
  };
  for (const it of items) {
    if (!it.slug || !sizeless(it.slug)) continue;
    try {
      const product = products.get(it.slug);
      if (product && !isPurchasable(product)) bad.push(`${product.klub} ${product.igrac}`.replace(/\s+/g, " ").trim());
    } catch {
      // fail-open
    }
  }
  const checked = items.filter((it) => it.slug && it.size && !sizeless(it.slug)); // ručne stavke / bez veličine / paket bez dresa — preskoči
  for (const it of checked) {
    try {
      const product = products.get(it.slug);
      if (!product) continue; // nepoznat slug — ne blokiraj
      const opts = getJerseySizeOptions(product);
      const isAdultSize = (opts.adults as readonly string[]).includes(it.size);
      const isKidSize = (opts.kids as readonly string[]).includes(it.size);
      const oos =
        (isAdultSize && opts.adultsOutOfStock) ||
        (isKidSize && opts.kidsOutOfStock) ||
        opts.soldOutSizes.includes(it.size);
      if (oos) bad.push(`${product.klub} ${product.igrac} (${it.size})`.replace(/\s+/g, " ").trim());
    } catch {
      // fail-open — ne blokiraj narudžbu zbog greške u provjeri
    }
  }
  return bad;
}

export async function POST(request: Request) {
  try {
    const body = await request.json();

    // Honeypot: skriveno polje "website" — pravi kupac ga ne vidi ni ne ispuni,
    // a botovi automatski popune sva polja. Ako je popunjeno → tiho vrati "uspjeh"
    // (da bot ne shvati da je blokiran) bez slanja obavijesti i spremanja.
    if (typeof body.website === "string" && body.website.trim() !== "") {
      return NextResponse.json({ ok: true });
    }

    const { payload, errors } = parseOrderPayload(body);

    if (errors.length) {
      return NextResponse.json(
        {
          ok: false,
          message: errors[0]
        },
        { status: 400 }
      );
    }

    // IP pošiljatelja (za otkrivanje botova/spama) — sprema se na narudžbu.
    const clientIp =
      request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || request.headers.get("x-real-ip") || null;
    payload!.ip = clientIp;

    // ── SIGURNOST NOVCA: server prekalkulira dostavu i popust; NE vjeruje klijentu. ──
    // Pogodnosti (besplatna dostava ≥60€, popusti) vrijede SAMO za prijavljene kupce.
    // Ovako nitko ne može podvaliti dostava=0 ni lažni popust (bitno za Igor/Ivica podjelu).
    const { userId } = await auth();
    const signedIn = !!userId;

    // Cijene iz kataloga (svježe iz baze). Ako se razlikuju od onoga što je kupac
    // vidio (stara stranica ili podvala), vrijedi katalog + napomena za admina.
    const freshProducts = await loadFreshProducts(payload!.items ?? []);
    const items = payload!.items ?? [];
    applyMixAddons(items, freshProducts);
    // Samo kad je SVAKA stavka u košarici imala cijenu — inače klijentski subtotal ostaje.
    if (items.length && items.every((it) => it.unitPrice > 0)) {
      const clientSubtotal = payload!.subtotal;
      const { subtotal } = repriceItems(items, freshProducts);
      if (subtotal > 0 && subtotal !== clientSubtotal) {
        payload!.subtotal = subtotal;
        const warn = `⚠ Cijena ispravljena po katalogu: kupac vidio ${clientSubtotal} €, katalog ${subtotal} €.`;
        payload!.note = payload!.note ? `${warn}\n${payload!.note}` : warn;
      }
    }
    const goods = payload!.subtotal;
    let discount = 0;
    let freeship = false;
    let promoCode: string | undefined;
    if (signedIn && payload!.promoCode) {
      // buyerKey veže osobne kodove (KLUB-/kolo-) uz vlasnika — tuđi kod se odbija.
      const look = await lookupPromo(payload!.promoCode, goods, phoneKey(payload!.phone));
      if (look.ok) {
        promoCode = look.promo.code;
        discount = look.discount;
        freeship = look.promo.kind === "freeship";
      }
    }
    const shipping = signedIn && (goods >= FREE_SHIPPING_THRESHOLD_EUR || freeship) ? 0 : SHIPPING_PRICE_EUR;
    payload!.shipping = shipping;
    payload!.discount = discount;
    payload!.promoCode = promoCode;
    payload!.total = Math.max(0, goods - discount) + shipping;
    payload!.userId = signedIn ? userId : null;
    payload!.igHandle = normalizeIgHandle(payload!.igHandle); // PS5 nagradna igra — auto-prijava

    // Odbij narudžbu za rasprodanu veličinu/segment PRIJE slanja obavijesti —
    // da OOS narudžba nikad ne uđe (npr. kupac imao staru stranicu otvorenu).
    const unavailable = await findUnavailableItems(payload!.items ?? [], freshProducts);
    if (unavailable.length) {
      return NextResponse.json(
        {
          ok: false,
          code: "OUT_OF_STOCK",
          message: `Nažalost, u međuvremenu je rasprodano: ${unavailable.join(", ")}. Ukloni iz košarice ili odaberi drugu veličinu.`
        },
        { status: 409 }
      );
    }

    // Ima ga, ali manje nego što je u košarici (npr. zadnji dres zasebno + isti dres u poklon paketu).
    let short: string[] = [];
    try {
      short = cartShortages(payload!.items ?? [], (slug) => freshProducts.get(slug));
    } catch {
      // fail-open
    }
    if (short.length) {
      return NextResponse.json(
        {
          ok: false,
          code: "OUT_OF_STOCK",
          message: `Nemamo toliko komada: ${short.join(", ")}. Smanji količinu u košarici. Dres u poklon paketu broji se kao isti dres.`
        },
        { status: 409 }
      );
    }

    const notificationResult = await sendOrderNotifications(payload!);

    if (notificationResult.configuredChannels === 0) {
      return NextResponse.json(
        {
          ok: false,
          code: "NOTIFICATIONS_NOT_CONFIGURED",
          message:
            "Narudžbe preko forme još nisu povezane s mailom i WhatsAppom. Za sada pošalji narudžbu direktno na WhatsApp."
        },
        { status: 503 }
      );
    }

    // Narudžba pada samo ako NIJEDAN uključeni kanal nije prošao (prije je
    // tražila baš admin email, pa bi gašenje emaila u Postavkama rušilo narudžbe).
    if (notificationResult.successfulChannels === 0) {
      return NextResponse.json(
        {
          ok: false,
          code: "NOTIFICATIONS_FAILED",
          message: "Narudžbu trenutno nismo uspjeli zaprimiti. Pokušaj ponovno za minutu."
        },
        { status: 502 }
      );
    }

    // Meta CAPI Purchase (server-side) — best-effort. eventId dolazi s klijenta
    // i dijeli se s browser pikselom radi deduplikacije (Meta broji jednom).
    const { fbp, fbc } = readFbCookies(request.headers.get("cookie"));
    const capiPurchase = sendCapiPurchase({
      eventId: typeof body.fbEventId === "string" ? body.fbEventId : undefined,
      eventSourceUrl: request.headers.get("referer") || undefined,
      email: payload!.email,
      phone: payload!.phone,
      value: payload!.total,
      currency: "EUR",
      contentIds: payload!.items?.map((it) => it.slug).filter(Boolean),
      numItems: payload!.itemCount ?? payload!.items?.length,
      clientIp,
      userAgent: request.headers.get("user-agent"),
      fbp,
      fbc: fbc || (typeof body.fbc === "string" ? body.fbc : undefined)
    });

    // Zaliha PRIJE upisa u bazu: po stavci se zapiše je li stvarno skinuta, pa otkaz/
    // izmjena u adminu vraćaju samo skinuto. decrementSizeStock nikad ne baca (best-effort).
    const stockStates = await decrementSizeStock(payload!.items).catch(() => undefined);

    // Log to Google Sheet + mirror to DB (both best-effort — never block/fail the order)
    const [, dbResult] = await Promise.allSettled([
      logOrderToSheet(payload!),
      saveOrderToDb(payload!, stockStates),
      autoEnterGiveaway(payload!.igHandle, payload!.name, payload!.userId ?? null, payload!.email, payload!.phone),
      capiPurchase,
      sendNewOrderPush(payload!) // PWA push adminu — best-effort, nikad ne blokira narudžbu
    ]);
    // Javi kešu trgovine da postoji nova narudžba (skočni prozor "upravo je
    // naručio", prodani dresovi, broj kupaca na /ps5) — samo ako je stvarno
    // upisana u bazu. bustCache nikad ne baca, pa ne može srušiti narudžbu.
    // (Zalihe javlja decrementSizeStock sam, tagom "products".)
    if (dbResult.status === "fulfilled" && dbResult.value?.ok) bustCache("orders");
    // Narudžba je stigla (mail/Telegram), ali NIJE upisana u admin bazu → ne bi se
    // vidjela u adminu ni u obračunu. Javi odmah na Telegram da se ne izgubi.
    const dbSkipped = dbResult.status === "fulfilled" && "skipped" in dbResult.value && dbResult.value.skipped;
    if (!dbSkipped && !(dbResult.status === "fulfilled" && dbResult.value?.ok)) {
      await sendAdminTelegramText(
        `⚠️ Narudžba NIJE upisana u admin bazu — dodaj je ručno.\n${payload!.name} · ${payload!.phone} · ${payload!.total} €\n(podaci su u mailu/Telegram poruci i Google Sheetu)`
      );
    }

    return NextResponse.json({
      ok: true,
      notifications: notificationResult
    });
  } catch (error) {
    console.error("[orders] Unexpected order submission error", error);

    return NextResponse.json(
      {
        ok: false,
        message: "Dogodila se greška prilikom slanja narudžbe. Pokušaj ponovno."
      },
      { status: 500 }
    );
  }
}

export function GET() {
  return NextResponse.json(
    {
      ok: true,
      message: "Order API is ready."
    },
    { status: 200 }
  );
}
