"use client";

import Link from "next/link";
import { Zap } from "lucide-react";

import { useLanguage } from "@/contexts/language-context";
import { useShopSettings } from "@/contexts/shop-settings-context";
import { zagrebDostava } from "@/lib/dostava";

/* ------------------------------------------------------------------ */
/*  Traka s obaviješću iznad navigacije (Igor 11.12.2026.).              */
/*  Pali/gasi se i piše u Postavkama (Traka na vrhu); prazan tekst =      */
/*  zadana poruka o dostavi u Zagrebu. Na skrolu se sklopi. Košarica i    */
/*  blagajna je nemaju (tamo poruka stoji uz način dostave).             */
/* ------------------------------------------------------------------ */

/** Visina trake (px). Razmak ispod fiksnog zaglavlja (NavSpacer) je dodaje kad je traka uključena. */
export const OBAVIJEST_H = 32;

export function useObavijestOn() {
  return useShopSettings().announcementActive;
}

export function ObavijestBar({ hidden = false }: { hidden?: boolean }) {
  const { announcementActive, announcementText } = useShopSettings();
  const en = useLanguage().locale === "en";
  if (!announcementActive) return null;
  return (
    <div
      className="overflow-hidden bg-[#e8ff3c] transition-[height] duration-200 ease-out"
      style={{ height: hidden ? 0 : OBAVIJEST_H }}
      aria-hidden={hidden || undefined}
    >
      <Link
        href="/dostava-i-povrat"
        tabIndex={hidden ? -1 : undefined}
        className="flex items-center justify-center gap-2 px-4 text-[13px] font-bold leading-none text-black lg:text-[14px]"
        style={{ height: OBAVIJEST_H }}
      >
        {announcementText ? (
          <span className="truncate leading-normal">{announcementText}</span>
        ) : (
          <>
            <Zap aria-hidden className="h-[15px] w-[15px] shrink-0 fill-black" strokeWidth={1.5} />
            <span className="truncate leading-normal">{zagrebDostava(en)}</span>
            <span className="hidden font-medium text-black/70 sm:inline">{en ? "· Rest of Croatia 2–5 days" : "· Ostatak Hrvatske 2–5 dana"}</span>
          </>
        )}
      </Link>
    </div>
  );
}
