"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";

import { isSizelessPaket } from "@/lib/paket";

// Ručni unos narudžbe u adminu (Igor 1.12.): dok se tipka "real mba…", predlaže dres sa
// slikom i zalihom po veličini. Odabrani proizvod veže stavku na slug → server skida
// zalihu, a otkaz/povrat je vraća. Slobodan tekst i dalje radi (samo bez veze na zalihu).

export type CatalogProduct = {
  slug: string;
  klub: string;
  igrac: string;
  liga: string;
  category: string;
  price: number;
  image: string | null;
  sizes: string[];
  kids: string[];
  stock: Record<string, number> | null;
  soldOut: string[];
  outOfStock: string | null;
  total: number | null; // zaliha proizvoda bez veličina (poklon paket bez dresa)
};

// ---------- Katalog: jedan dohvat za sve redove, kratko živi (zaliha se mijenja) ----------
const TTL_MS = 60_000;
let cache: { at: number; promise: Promise<CatalogProduct[] | null> } | null = null;
const listeners = new Set<() => void>();

function loadCatalog(force = false): Promise<CatalogProduct[] | null> {
  if (!cache || force || Date.now() - cache.at > TTL_MS) {
    const promise = fetch("/api/admin/orders/catalog/", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => (d?.ok && Array.isArray(d.products) ? (d.products as CatalogProduct[]) : null))
      .catch(() => null);
    const entry = { at: Date.now(), promise };
    cache = entry;
    // Neuspjeh (null) ne ostaje u kešu — sljedeći pokušaj ide ponovno na server.
    // Slušači se zovu SAMO na uspjeh — na grešku bi svaki opet povukao i nastala bi petlja.
    void promise.then((list) => {
      if (!list) { if (cache === entry) cache = null; return; }
      listeners.forEach((f) => f());
    });
  }
  return cache.promise;
}
// Nakon spremanja narudžbe: zaliha se promijenila → svi otvoreni obrasci povlače nove brojeve.
export function refreshOrderCatalog() { void loadCatalog(true); }

type CatalogState = { list: CatalogProduct[] | null; error: boolean; retry: () => void };

export function useOrderCatalog(): CatalogState {
  const [list, setList] = useState<CatalogProduct[] | null>(null);
  const [error, setError] = useState(false);
  const pull = useCallback((force = false) => {
    void loadCatalog(force).then((l) => { if (l) { setList(l); setError(false); } else setError(true); });
  }, []);
  useEffect(() => {
    pull();
    const onChange = () => pull();
    listeners.add(onChange);
    // Admin je PWA koji stoji otvoren satima — povratkom u aplikaciju osvježi (TTL odlučuje).
    const onVisible = () => { if (document.visibilityState === "visible") pull(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { listeners.delete(onChange); document.removeEventListener("visibilitychange", onVisible); };
  }, [pull]);
  return { list, error, retry: () => pull(true) };
}

// ---------- Pretraga ----------
// Bez dijakritike i velikih slova: "Mbappé" = "mbappe", "Španjolska" = "spanjolska", "đ" = "d".
export function norm(s: string) {
  return s.toLowerCase().replace(/đ/g, "d").normalize("NFD").replace(/[̀-ͯ]/g, "");
}

// Česti nadimci kod upisa (kupci i mi pišemo "barca", "psg", "city"…).
const ALIASES: Record<string, string> = {
  barca: "barcelona", barsa: "barcelona", fcb: "barcelona", real: "real madrid", rm: "real madrid",
  psg: "paris saint-germain", city: "manchester city", united: "manchester united",
  trenirka: "trenirka komplet", trenirku: "trenirka komplet", komplet: "komplet trenirka", hrv: "hrvatska",
};

// Riječi koje opisuju veličinu/dob, ne proizvod ("yamal 152", "mbappe M", "dječji").
const SIZE_WORDS = new Set(["xs", "s", "m", "l", "xl", "xxl", "2xl"]);
const AGE_WORDS = new Set(["djeca", "djecji", "djeciji", "dijete", "odrasli", "odrasla", "vel", "velicina", "velicine"]);

export type ParsedQuery = { tokens: string[]; size: string | null };
export function parseQuery(q: string): ParsedQuery {
  const raw = norm(q).split(/[\s,.\-/]+/).filter(Boolean);
  let size: string | null = null;
  const tokens: string[] = [];
  for (const t of raw) {
    if (/^1[0-7]\d$/.test(t) && Number(t) >= 104 && Number(t) <= 176) { size = t; continue; } // 104–176 (dječje)
    if (SIZE_WORDS.has(t)) { size = t === "2xl" ? "XXL" : t.toUpperCase(); continue; }
    if (AGE_WORDS.has(t)) continue;
    tokens.push(t);
  }
  return { tokens, size };
}

const squash = (s: string) => s.replace(/(.)\1+/g, "$1"); // "mbappe" = "mbape", "halland" = "haland"

function lev(a: string, b: string): number {
  if (a === b) return 0;
  const m = a.length, n = b.length;
  if (!m || !n) return m || n;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}

// Tipfeler: CIJELA riječ se razlikuje za 1 slovo (2 kod dužih), ili je riječ tek malo duža
// od upisa (upis nedovršen). Namjerno NE uspoređuje upis s početkom puno duže riječi —
// inače "ronaldo" pogađa "ronaldinho" i Enter odabere krivi dres.
function fuzzyHit(token: string, words: string[]): boolean {
  if (token.length < 4 || /\d/.test(token)) return false;
  const t = squash(token);
  const max = t.length >= 7 ? 2 : 1;
  return words.some((w) => {
    const sw = squash(w);
    if (sw.length < t.length - max || sw.length > t.length + 2) return false;
    return lev(t, sw) <= max || (sw.length > t.length && lev(t, sw.slice(0, t.length)) <= 1 && sw.length - t.length <= 2);
  });
}

function haystack(p: CatalogProduct) {
  const cat = p.category === "trenirka" ? "trenirka komplet" : p.category === "streetwear" ? "streetwear set" : p.category === "dugi-rukav" ? "dugi rukav" : p.category === "paket" ? "poklon paket" : "dres";
  return norm(`${p.klub} ${p.igrac} ${p.liga} ${cat} ${p.slug.replace(/-/g, " ")}`);
}

// Ukupno komada na zalihi (null = zaliha nije upisana).
export function totalStock(p: CatalogProduct): number | null {
  if (isSizelessPaket(p)) return p.outOfStock === "all" ? 0 : p.total == null ? null : Math.max(0, p.total);
  if (!p.stock) return null;
  return Object.values(p.stock).reduce((s, n) => s + Math.max(0, n || 0), 0);
}

// Je li veličina rasprodana: upisan broj 0, ručna oznaka ili "sve/odrasli/djeca rasprodano".
export function sizeOut(p: CatalogProduct, size: string): boolean {
  const n = p.stock?.[size];
  if (typeof n === "number") return n <= 0;
  if (p.soldOut.includes(size) || p.outOfStock === "all") return true;
  const kid = p.kids.includes(size);
  return (p.outOfStock === "adults" && !kid) || (p.outOfStock === "kids" && kid);
}

export type Hit = { p: CatalogProduct; exact: boolean };
export function searchCatalog(list: CatalogProduct[], tokens: string[], limit = 8): Hit[] {
  if (!tokens.length) return [];
  const scored: { p: CatalogProduct; score: number; exact: boolean }[] = [];
  for (const p of list) {
    const h = haystack(p);
    const words = h.split(/\s+/);
    let score = 0;
    let exact = true;
    let ok = true;
    for (const t of tokens) {
      const alts = [t, ...(ALIASES[t] ? [ALIASES[t]] : [])];
      const hit = alts.find((a) => h.includes(a));
      if (!hit) {
        if (fuzzyHit(t, words)) { score += 1; exact = false; continue; }
        ok = false; break;
      }
      // Pogodak na početku riječi vrijedi više od pogotka usred riječi.
      score += new RegExp(`(^|\\s)${hit.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`).test(h) ? 3 : 1;
      if (/^\d+$/.test(t) && new RegExp(`nr${t}(\\s|$)`).test(h)) score += 2; // "10" → nr10
    }
    if (!ok) continue;
    const total = totalStock(p);
    if (total !== null && total > 0) score += 1; // ono što imamo na zalihi ide gore
    scored.push({ p, score, exact });
  }
  // Ako postoje točni pogoci, tipfeler-pogoci se ne miješaju s njima.
  const anyExact = scored.some((x) => x.exact);
  return scored
    .filter((x) => !anyExact || x.exact)
    .sort((a, b) => b.score - a.score || a.p.klub.localeCompare(b.p.klub, "hr") || a.p.igrac.localeCompare(b.p.igrac, "hr"))
    .slice(0, limit)
    .map(({ p, exact }) => ({ p, exact }));
}

export function productLabel(p: { klub: string; igrac: string }) {
  return [p.klub, p.igrac].filter(Boolean).join(" ");
}

function StockBadge({ p }: { p: CatalogProduct }) {
  const total = totalStock(p);
  if (total === null) return <span className="text-[11px] text-[var(--a-text-3)]">zaliha nije upisana</span>;
  if (total <= 0) return <span className="text-[11px] font-semibold text-[var(--a-bad)]">rasprodano</span>;
  return <span className="text-[11px] font-semibold text-[var(--a-good)]">{total} kom</span>;
}

export type PickedItem = { slug: string; klub: string; igrac: string; size: string; unitPrice: string };

type Props = {
  value: PickedItem;
  onChange: (patch: Partial<PickedItem>) => void;
  inputClass: string;
  // false = postojeća stavka: cijena koju je kupac platio se NE prepisuje cijenom iz kataloga.
  setPrice?: boolean;
};

// Polje "Dres" s prijedlozima + izbor veličine sa stanjem zalihe.
export function ProductPicker({ value, onChange, inputClass, setPrice = true }: Props) {
  const { list: catalog, error, retry } = useOrderCatalog();
  const listId = useId();
  const [q, setQ] = useState(value.slug ? "" : productLabel(value));
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const boxRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Vanjski reset (obrazac očišćen nakon spremanja) → očisti i tekst u polju.
  const empty = !value.slug && !value.klub && !value.igrac;
  useEffect(() => { if (empty) setQ(""); }, [empty]);

  const product = useMemo(() => (value.slug && catalog ? catalog.find((p) => p.slug === value.slug) ?? null : null), [value.slug, catalog]);
  const parsed = useMemo(() => parseQuery(q), [q]);
  const results = useMemo(
    () => (catalog && open && !value.slug ? searchCatalog(catalog, parsed.tokens) : []),
    [catalog, open, parsed, value.slug]
  );

  // Zatvaranje na KLIK izvan polja (ne touchstart — na iPhoneu bi se zatvorilo već
  // pri pomicanju stranice, a popis se ne bi dao ponovno otvoriti bez tipkanja).
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("click", close);
    return () => document.removeEventListener("click", close);
  }, [open]);

  function pick(p: CatalogProduct) {
    // Veličina: iz upisa ("yamal 152"), inače zadrži staru ako je taj proizvod ima.
    const wanted = parsed.size && p.sizes.includes(parsed.size) ? parsed.size : "";
    const keepSize = value.size && p.sizes.includes(value.size) ? value.size : "";
    onChange({ slug: p.slug, klub: p.klub, igrac: p.igrac, size: wanted || keepSize, ...(setPrice ? { unitPrice: String(p.price) } : {}) });
    setQ("");
    setOpen(false);
  }

  function type(text: string) {
    setQ(text);
    setOpen(true);
    setActive(0);
    onChange({ slug: "", klub: "", igrac: text });
  }

  function onKey(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Escape") { setOpen(false); return; }
    if (e.key === "ArrowDown" && !open) { e.preventDefault(); setOpen(true); return; }
    if (!results.length) return;
    if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => (a + 1) % results.length); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => (a - 1 + results.length) % results.length); }
    else if (e.key === "Enter") { e.preventDefault(); pick(results[Math.min(active, results.length - 1)].p); }
  }

  function unlink() {
    onChange({ slug: "", klub: "", igrac: "", size: "" });
    setQ("");
    setOpen(true);
    setTimeout(() => inputRef.current?.focus(), 0);
  }

  const sizeIsOut = product && value.size ? sizeOut(product, value.size) : false;
  const sizeCount = product && value.size ? product.stock?.[value.size] : undefined;
  const showNone = open && !!catalog && !value.slug && parsed.tokens.length > 0 && q.trim().length >= 2 && results.length === 0;

  // ---- Povezana stavka: naziv je samo za čitanje (tipkanje ne smije tiho maknuti vezu) ----
  if (value.slug) {
    return (
      <div className="min-w-[180px] flex-1">
        <div className="flex items-center gap-1.5">
          {product?.image ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={product.image} alt="" className="h-9 w-9 shrink-0 rounded bg-[#262626] object-contain" />
          ) : null}
          <div className={`flex min-h-[36px] w-full items-center ${inputClass} border-[var(--a-good)]`} title="Povezano sa zalihom">
            <span className="truncate">✓ {productLabel(value)}</span>
          </div>
          <button type="button" onClick={unlink} className="a-btn-sm min-h-[36px] shrink-0 px-2 py-1 text-[11px]">Promijeni</button>
        </div>

        {product ? (
          <div className="mt-1.5 flex flex-wrap items-center gap-1">
            {product.sizes.map((s) => {
              const n = product.stock?.[s];
              const out = sizeOut(product, s);
              const sel = value.size === s;
              return (
                <button
                  key={s}
                  type="button"
                  onClick={() => onChange({ size: sel ? "" : s })}
                  title={typeof n === "number" ? `${n} kom na zalihi` : out ? "Označeno kao rasprodano" : "Zaliha nije upisana"}
                  className={`min-h-[36px] rounded-[8px] border px-2.5 py-1 text-[12px] font-semibold ${
                    sel
                      ? "border-[var(--a-text)] bg-[var(--a-text)] text-[var(--a-card)]"
                      : out
                        ? "border-[var(--a-line)] text-[var(--a-text-3)] line-through opacity-60"
                        : "border-[var(--a-line)] text-[var(--a-text)]"
                  }`}
                >
                  {s}
                  {typeof n === "number" ? <span className={`ml-1 text-[10px] font-normal ${!sel && n > 0 ? "text-[var(--a-good)]" : ""}`}>{n}</span> : null}
                </button>
              );
            })}
          </div>
        ) : (
          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--a-text-3)]">
            <span>{catalog ? "Proizvod je sakriven ili maknut iz dućana — veza na zalihu ostaje." : error ? "Ne mogu učitati proizvode." : "Učitavam proizvod…"}</span>
            {error ? <button type="button" onClick={retry} className="underline">Pokušaj ponovno</button> : null}
            <input value={value.size} onChange={(e) => onChange({ size: e.target.value })} placeholder="Vel." className={`w-16 ${inputClass}`} />
          </div>
        )}
        {product && !value.size && !isSizelessPaket(product) ? <div className="mt-1 text-[11px] font-semibold text-[var(--a-warn,#b45309)]">Odaberi veličinu</div> : null}
        {product && isSizelessPaket(product) && totalStock(product) !== null ? (
          <div className={`mt-1 text-[11px] ${totalStock(product) === 0 ? "font-semibold text-[var(--a-bad)]" : "text-[var(--a-text-3)]"}`}>
            {totalStock(product) === 0 ? "Paket je rasprodan — svejedno se može upisati." : `Na zalihi ${totalStock(product)}`}
          </div>
        ) : null}
        {product && value.size ? (
          <div className={`mt-1 text-[11px] ${sizeIsOut ? "font-semibold text-[var(--a-bad)]" : "text-[var(--a-text-3)]"}`}>
            {sizeIsOut
              ? `Veličina ${value.size} je na stanju 0 / rasprodana — svejedno se može upisati.`
              : typeof sizeCount === "number"
                ? `Na zalihi ${sizeCount} → nakon spremanja ${Math.max(0, sizeCount - 1)}`
                : "Za ovu veličinu zaliha nije upisana — ništa se ne skida."}
          </div>
        ) : null}
      </div>
    );
  }

  // ---- Slobodno polje s prijedlozima ----
  return (
    <div ref={boxRef} className="relative min-w-[180px] flex-1">
      <input
        ref={inputRef}
        value={q}
        onChange={(e) => type(e.target.value)}
        onFocus={() => { if (q.trim()) setOpen(true); }}
        onClick={() => { if (q.trim()) setOpen(true); }}
        onKeyDown={onKey}
        // Tab / dodir izvan polja (iOS ne šalje "click" na prazan dio stranice) zatvara popis.
        onBlur={(e) => { if (!boxRef.current?.contains(e.relatedTarget as Node | null)) setOpen(false); }}
        placeholder="Upiši dres (npr. real mbappe 152, barca trenirka)"
        role="combobox"
        aria-expanded={open && results.length > 0}
        aria-controls={listId}
        aria-autocomplete="list"
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="none"
        spellCheck={false}
        // 16px na mobitelu: iOS inače zumira stranicu kad se fokusira polje.
        className={`w-full ${inputClass} max-sm:!text-[16px]`}
      />

      {open && results.length > 0 ? (
        <ul id={listId} role="listbox" className="absolute left-0 right-0 top-full z-50 mt-1 max-h-[min(340px,50vh)] overflow-auto overscroll-contain rounded-[10px] border border-[var(--a-line)] bg-[var(--a-card)] p-1 shadow-xl">
          {results.map(({ p, exact }, i) => (
            <li key={p.slug} role="option" aria-selected={i === active}>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => setActive(i)}
                onClick={() => pick(p)}
                className={`flex w-full items-center gap-2 rounded-[8px] px-2 py-1.5 text-left ${i === active ? "bg-[var(--a-surface-2)]" : ""}`}
              >
                {p.image ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={p.image} alt="" loading="lazy" className="h-11 w-11 shrink-0 rounded bg-[#262626] object-contain" />
                ) : (
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded bg-[var(--a-surface-2)] text-[15px] font-bold">{p.klub[0] ?? "?"}</span>
                )}
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-semibold text-[var(--a-text)]">{p.klub} <span className="font-normal">{p.igrac}</span></span>
                  <span className="flex flex-wrap items-center gap-x-2 text-[11px] text-[var(--a-text-3)]">
                    {p.category === "trenirka" ? "Trenirka" : p.category === "streetwear" ? "Streetwear" : p.category === "paket" ? "Paket" : "Dres"} · {p.price} € · <StockBadge p={p} />
                    {!exact ? <span className="italic">sličan upis?</span> : null}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {showNone ? (
        <div className="absolute left-0 right-0 top-full z-50 mt-1 rounded-[10px] border border-[var(--a-line)] bg-[var(--a-card)] px-3 py-2 text-[12px] text-[var(--a-text-3)] shadow-xl">
          Nema takvog proizvoda — ostaje kao slobodan tekst (bez skidanja zalihe).
        </div>
      ) : null}
      {open && error && !catalog ? (
        <div className="absolute left-0 right-0 top-full z-50 mt-1 flex items-center gap-2 rounded-[10px] border border-[var(--a-line)] bg-[var(--a-card)] px-3 py-2 text-[12px] text-[var(--a-bad)] shadow-xl">
          Ne mogu učitati proizvode.
          <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={retry} className="a-btn-sm px-2 py-1 text-[11px]">Pokušaj ponovno</button>
        </div>
      ) : null}
      {q.trim() && !open ? <div className="mt-1 text-[11px] text-[var(--a-text-3)]">Slobodan tekst — nije povezano sa zalihom.</div> : null}
    </div>
  );
}
