"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

import { formatCroatianPhone, phoneKey } from "@/lib/utils";
import { waLink } from "@/components/admin/ui";
import { adminPost } from "@/lib/admin-fetch";
import { osobnoFixedBy } from "@/lib/osobno";
import { isSizelessPaket } from "@/lib/paket";
import { ProductPicker, refreshOrderCatalog } from "@/components/admin/product-picker";

const eur = (n: number) =>
  `${(n ?? 0).toLocaleString("hr-HR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;

// Čista stat-pločica za sažetke (ikona u boji + velika brojka + podnaslov).
const TILE_TONES: Record<string, string> = {
  amber: "bg-[var(--a-warn-bg)] text-[var(--a-warn)]",
  sky: "bg-[var(--a-info-bg)] text-[var(--a-info)]",
  emerald: "bg-[var(--a-good-bg)] text-[var(--a-good)]",
  slate: "bg-[var(--a-surface-2)] text-[var(--a-text-2)]"
};
// Boja progress-bara po tonu kartice (usklađeno s ikonom).
const BAR_TONES: Record<string, string> = {
  amber: "var(--a-warn)",
  sky: "var(--a-info)",
  emerald: "var(--a-good)",
  slate: "var(--a-text-3)"
};
function Tile({ icon, label, value, sub, tone, hero, progress }: { icon: string; label: string; value: string; sub?: ReactNode; tone: keyof typeof TILE_TONES; hero?: boolean; progress?: { pct: number; caption: ReactNode } }) {
  const pct = progress ? Math.max(0, Math.min(100, Math.round(progress.pct * 100))) : 0;
  return (
    <div className={`relative overflow-hidden rounded-2xl border bg-[var(--a-card)] p-4 shadow-[0_1px_2px_rgba(0,0,0,0.04)] ${hero ? "border-[var(--a-accent)]/40" : "border-[var(--a-line)]"}`}>
      {hero && (
        <div
          className="pointer-events-none absolute -right-8 -top-8 h-28 w-28 rounded-full"
          style={{ background: "radial-gradient(circle, color-mix(in srgb, var(--a-accent) 24%, transparent), transparent 70%)" }}
        />
      )}
      <div className="flex items-center gap-2">
        <div className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-sm ${TILE_TONES[tone]}`}>{icon}</div>
        <div className="text-[10px] font-bold uppercase leading-tight tracking-[0.09em] text-[var(--a-text-3)]">{label}</div>
      </div>
      <div className="mt-2.5 text-[24px] font-extrabold leading-none tracking-[-0.02em] text-[var(--a-text)] tabular-nums">{value}</div>
      {sub ? <div className="mt-2.5 text-[11.5px] leading-snug text-[var(--a-text-2)]">{sub}</div> : null}
      {progress ? (
        <div className="mt-3">
          <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--a-surface-2)]">
            <div className="h-full rounded-full transition-[width] duration-500 ease-out" style={{ width: `${pct}%`, background: BAR_TONES[tone] }} />
          </div>
          <div className="mt-1.5 flex items-center justify-between text-[10.5px] font-semibold text-[var(--a-text-3)]">
            <span style={{ color: BAR_TONES[tone] }}>{pct}%</span>
            <span>{progress.caption}</span>
          </div>
        </div>
      ) : null}
    </div>
  );
}

// "12 dresova + 3 kompleta" (izostavi dio koji je 0; ako oba 0 → "0 kom").
const komLabel = (dresovi: number, kompleti: number) => {
  const parts: string[] = [];
  if (dresovi > 0) parts.push(`${dresovi} ${dresovi === 1 ? "dres" : "dresova"}`);
  if (kompleti > 0) parts.push(`${kompleti} ${kompleti === 1 ? "komplet" : "kompleta"}`);
  return parts.length ? parts.join(" + ") : "0 kom";
};

type Order = {
  id: string;
  date: string;
  reference: string;
  customerName: string;
  phone: string;
  email: string;
  ip: string;
  ipInfo: string;
  note: string;
  address: string;
  itemCount: number;
  total: number;
  cod: number; // puni iznos pouzeća (roba + dostava) — za paket.hr
  status: string;
  cancelReason: string | null; // zašto je otkazano
  shippedBy: string | null;
  courier: string | null; // "gls" | "hp" | "osobno" — kurir ili osobna predaja (novac na ruke)
  tracking: string;
  pin: string | null; // GLS paketomat PIN (auto-uvoz iz paket.hr)
  deliveryStatus: "prep" | "transit" | "delivered" | "returned" | null; // GLS status dostave (auto-provjera)
  deliveryInfo?: string | null; // zadnji GLS događaj, npr. "04-Sken dostavne liste · Donji Stupnik · 23.11. 09:24"
  registered?: boolean; // kupac bio prijavljen (Clerk) pri narudžbi
  promoCode: string | null;
  cashCollected: boolean;
  risk?: { failed: number; collected: number; priorOrders: number; min?: number };
  mergeWith?: { id: string; reference: string }[]; // druge NEPOSLANE narudžbe istog kupca → "Spoji"
  items: { id: string; slug: string | null; image: string | null; scene?: ItemSceneData; klub: string; igrac: string; label: string; size: string; quantity: number; unitPrice: number }[];
};

// unlinked: admin je kliknuo "Promijeni" na povezanoj stavci (svjesno maknuo vezu na zalihu).
// touched: stavci je mijenjan dres/veličina (samo tada se traži veličina).
type EditItem = { id: string; slug: string; klub: string; igrac: string; size: string; unitPrice: string; unlinked?: boolean; touched?: boolean; priceEdited?: boolean };

function ItemsEditor({ orderId, items, onSaved }: { orderId: string; items: Order["items"]; onSaved: () => void }) {
  const [rows, setRows] = useState<EditItem[]>(items.map((it) => ({ id: it.id, slug: it.slug ?? "", klub: it.klub, igrac: it.igrac, size: it.size, unitPrice: String(it.unitPrice) })));
  const [saving, setSaving] = useState(false);

  // Novi redovi imaju privremeni id ("new:…") koji se NE šalje serveru — server ih tada stvara.
  function addRow() {
    setRows((rs) => [...rs, { id: `new:${Date.now()}:${rs.length}`, slug: "", klub: "", igrac: "", size: "", unitPrice: "20" }]);
  }

  async function save() {
    if (saving) return;
    // poklon paket bez dresa nema veličinu — iznimka
    if (rows.some((r) => r.slug && !r.size && !isSizelessPaket({ slug: r.slug }) && (r.touched || r.id.startsWith("new:")))) { window.alert("Odaberi veličinu za svaki odabrani dres."); return; }
    setSaving(true);
    const res = await adminPost(`/api/admin/orders/${orderId}/items/`, {
      items: rows.map((r) => ({
        ...(r.id.startsWith("new:") ? {} : { id: r.id }),
        slug: r.slug || null,
        ...(r.unlinked && !r.slug ? { unlink: true } : {}),
        klub: r.klub,
        igrac: r.igrac,
        size: r.size,
        unitPrice: Number(r.unitPrice.replace(",", ".")) || 0
      }))
    });
    setSaving(false);
    if (!res) return; // ne javljaj uspjeh ako izmjena artikala nije prošla
    refreshOrderCatalog();
    onSaved();
  }

  return (
    <div className="a-sub mt-2 space-y-2 p-2.5">
      {rows.map((r, i) => (
        <div key={r.id} className="flex flex-wrap items-start gap-1.5">
          <ProductPicker
            value={r}
            setPrice={r.id.startsWith("new:")}
            onChange={({ unitPrice, ...patch }) => setRows((rs) => rs.map((x, k) => (k === i ? {
              ...x,
              ...patch,
              ...(unitPrice !== undefined && !x.priceEdited ? { unitPrice } : {}),
              unlinked: x.unlinked || (!!x.slug && patch.slug === ""),
              touched: x.touched || "size" in patch || (!!patch.slug && patch.slug !== x.slug)
            } : x)))}
            inputClass="a-input px-2 py-1 text-[12px]"
          />
          {!r.slug ? <input value={r.size} onChange={(e) => setRows((rs) => rs.map((x, k) => (k === i ? { ...x, size: e.target.value } : x)))} placeholder="Vel." className="a-input w-14 px-2 py-1 text-[12px]" /> : null}
          <input value={r.unitPrice} onChange={(e) => setRows((rs) => rs.map((x, k) => (k === i ? { ...x, unitPrice: e.target.value, priceEdited: true } : x)))} inputMode="decimal" className="a-input w-14 px-2 py-1 text-[12px]" />
          <button type="button" onClick={() => setRows((rs) => rs.filter((_, k) => k !== i))} className="a-btn-sm a-btn-danger px-3 py-2 text-[12px] min-h-[40px]">✕</button>
        </div>
      ))}
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={addRow} className="a-btn-sm px-3 py-1.5 text-[11px]">
          ➕ Dodaj artikl
        </button>
        <button type="button" onClick={save} disabled={saving} className="a-btn a-btn-primary px-3 py-1.5 text-[11px]">
          {saving ? "Spremam…" : "Spremi artikle"}
        </button>
      </div>
    </div>
  );
}

function ContactEditor({ orderId, initial, onSaved }: { orderId: string; initial: { customerName: string; phone: string; address: string }; onSaved: () => void }) {
  const [name, setName] = useState(initial.customerName);
  const [phone, setPhone] = useState(initial.phone);
  const [address, setAddress] = useState(initial.address);
  const [saving, setSaving] = useState(false);

  async function save() {
    if (saving) return;
    setSaving(true);
    const res = await adminPost(`/api/admin/orders/${orderId}/contact/`, { customerName: name, phone, address });
    setSaving(false);
    if (!res) return;
    onSaved();
  }

  return (
    <div className="a-sub mt-2 space-y-2 p-2.5">
      <label className="block text-[11px] font-medium text-[var(--a-text-2)]">Ime i prezime
        <input value={name} onChange={(e) => setName(e.target.value)} className="a-input mt-0.5 w-full px-2 py-1 text-[13px]" />
      </label>
      <label className="block text-[11px] font-medium text-[var(--a-text-2)]">Telefon
        <input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" className="a-input mt-0.5 w-full px-2 py-1 text-[13px]" />
      </label>
      <label className="block text-[11px] font-medium text-[var(--a-text-2)]">Adresa (ulica, poštanski broj, mjesto)
        <input value={address} onChange={(e) => setAddress(e.target.value)} className="a-input mt-0.5 w-full px-2 py-1 text-[13px]" />
      </label>
      <button type="button" onClick={save} disabled={saving} className="a-btn a-btn-primary px-3 py-1.5 text-[11px]">
        {saving ? "Spremam…" : "Spremi podatke"}
      </button>
    </div>
  );
}

type NewItem = { key: number; slug: string; klub: string; igrac: string; size: string; unitPrice: string; priceEdited?: boolean };
let rowSeq = 0; // stabilan ključ reda — brisanje reda ne smije "preseliti" stanje polja u susjedni red
const emptyItem = (): NewItem => ({ key: ++rowSeq, slug: "", klub: "", igrac: "", size: "", unitPrice: "20" });

function NewOrderForm({ onCreated }: { onCreated: () => void }) {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [address, setAddress] = useState("");
  const [email, setEmail] = useState("");
  const [note, setNote] = useState("");
  const [rows, setRows] = useState<NewItem[]>([emptyItem()]);
  const [shipping, setShipping] = useState("7");
  const [shippedBy, setShippedBy] = useState<"" | "igor" | "ivica">("");
  const [status, setStatus] = useState<"new" | "shipped">("new");
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState("");

  const subtotal = rows.reduce((s, r) => s + (Number(r.unitPrice.replace(",", ".")) || 0), 0);
  const total = subtotal + (Number(shipping.replace(",", ".")) || 0);

  function setRow(i: number, patch: Partial<NewItem>) { setRows((rs) => rs.map((r, k) => (k === i ? { ...r, ...patch } : r))); }

  async function save() {
    if (saving) return;
    if (!name.trim()) { setErr("Upiši ime kupca"); return; }
    if (!rows.some((r) => r.klub.trim() || r.igrac.trim() || Number(r.unitPrice) > 0)) { setErr("Dodaj barem jedan artikl"); return; }
    if (rows.some((r) => r.slug && !r.size && !isSizelessPaket({ slug: r.slug }))) { setErr("Odaberi veličinu za svaki odabrani dres"); return; }
    setErr(""); setSaving(true);
    const res = await fetch("/api/admin/orders/create/", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ customerName: name, phone, address, email, note, shipping, status, shippedBy: shippedBy || null, items: rows.map((r) => ({ slug: r.slug || undefined, klub: r.klub, igrac: r.igrac, size: r.size, unitPrice: r.unitPrice })) })
    }).catch(() => null);
    setSaving(false);
    if (res && res.ok) {
      setName(""); setPhone(""); setAddress(""); setEmail(""); setNote(""); setRows([emptyItem()]); setShipping("7"); setShippedBy(""); setStatus("new");
      refreshOrderCatalog(); // zaliha se promijenila — sljedeći unos vidi nove brojeve
      onCreated();
    } else {
      const d = res ? await res.json().catch(() => ({})) : {};
      setErr(d?.message || "Greška pri spremanju");
    }
  }

  const inp = "rounded border border-[var(--a-line)] bg-[var(--a-card)] px-2 py-1.5 text-[13px] outline-none focus:border-slate-400";

  return (
    <div className="mb-4 rounded-[12px] border border-[var(--a-line)] bg-[var(--a-card)] p-3">
      <div className="mb-2 text-sm font-semibold text-[var(--a-text)]">➕ Nova narudžba (ručno — Instagram)</div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ime i prezime *" className={`col-span-2 ${inp}`} />
        <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Telefon (09…)" inputMode="tel" className={`col-span-2 ${inp}`} />
        <input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Adresa (ulica, pošt. br., mjesto)" className={`col-span-2 ${inp}`} />
        <input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Email (nije obavezno)" inputMode="email" className={`col-span-2 ${inp}`} />
      </div>

      <div className="mt-3 space-y-1.5">
        <div className="text-[11px] font-medium uppercase tracking-wide text-[var(--a-text-3)]">Artikli</div>
        {rows.map((r, i) => (
          <div key={r.key} className="flex flex-wrap items-start gap-1.5">
            <ProductPicker
              value={r}
              // Ručno upisana cijena (popust) se ne prepisuje cijenom iz kataloga.
              onChange={({ unitPrice, ...patch }) => setRow(i, r.priceEdited || unitPrice === undefined ? patch : { ...patch, unitPrice })}
              inputClass={inp}
            />
            {!r.slug ? <input value={r.size} onChange={(e) => setRow(i, { size: e.target.value })} placeholder="Vel." className={`w-16 ${inp}`} /> : null}
            <input value={r.unitPrice} onChange={(e) => setRow(i, { unitPrice: e.target.value.replace(/[^0-9.,]/g, ""), priceEdited: true })} inputMode="decimal" placeholder="€" className={`w-16 ${inp}`} />
            <button type="button" onClick={() => setRows((rs) => rs.filter((_, k) => k !== i))} disabled={rows.length === 1} className="a-btn-sm a-btn-danger px-3 py-2 text-[12px] min-h-[40px]">✕</button>
          </div>
        ))}
        <button type="button" onClick={() => setRows((rs) => [...rs, emptyItem()])} className="a-btn-sm px-3 py-2 text-[12px] min-h-[40px]">+ Dodaj artikl</button>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2 text-[13px]">
        <label className="flex items-center gap-1 text-[var(--a-text-2)]">Dostava <input value={shipping} onChange={(e) => setShipping(e.target.value.replace(/[^0-9.,]/g, ""))} inputMode="decimal" className={`w-14 ${inp}`} /> €</label>
        <label className="flex items-center gap-1 text-[var(--a-text-2)]">Šalje
          <select value={shippedBy} onChange={(e) => setShippedBy(e.target.value as "" | "igor" | "ivica")} className={inp}>
            <option value="">—</option><option value="igor">Igor</option><option value="ivica">Ivica</option>
          </select>
        </label>
        <label className="flex items-center gap-1 text-[var(--a-text-2)]">Status
          <select value={status} onChange={(e) => setStatus(e.target.value as "new" | "shipped")} className={inp}>
            <option value="new">Nova</option><option value="shipped">Poslano</option>
          </select>
        </label>
        <span className="ml-auto text-[var(--a-text-2)]">Roba: <b className="text-[var(--a-text)]">{subtotal.toFixed(0)} €</b> · Ukupno (s dostavom): <b className="text-[var(--a-text)]">{total.toFixed(0)} €</b></span>
      </div>

      <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Napomena (nije obavezno)" className={`mt-2 w-full ${inp}`} />

      {err ? <div className="mt-2 text-[12px] font-medium text-red-500">{err}</div> : null}
      <button type="button" onClick={save} disabled={saving} className="a-btn a-btn-primary mt-2 px-4 py-1.5 text-[12px]">
        {saving ? "Spremam…" : "Spremi narudžbu"}
      </button>
    </div>
  );
}

// GLS pošiljke pratimo na GLS-u, HP na Hrvatskoj pošti — link ide na pravog kurira.
const TRACK_URL = { gls: "https://online.gls-croatia.com/index.php", hp: "https://posiljka.posta.hr/en" };

// Telefon za GLS formu: domaći spojeni oblik (0918765432), bez +385/385 i bez
// razmaka. Puno brojeva je spremljeno bez vodeće nule ("918765432") ili s
// pozivnim brojem — sve svodimo na 09x…. Strani broj (npr. +380) ostaje kakav je.
function localPhone(phone: string | null | undefined): string {
  const raw = (phone || "").trim();
  const d = raw.replace(/\D/g, "");
  if (!d) return raw;
  // Strani broj koji NIJE hrvatski (+385) — ne diramo, samo maknemo razmake.
  if (raw.startsWith("+") && !d.startsWith("385")) return raw.replace(/\s+/g, "");
  if (d.startsWith("00385")) return "0" + d.slice(5);
  if (d.startsWith("385")) return "0" + d.slice(3);
  if (!d.startsWith("0")) return "0" + d; // fali vodeća nula (918765432 → 0918765432)
  return d;
}

// Kopiraj tekst. Fallback preko skrivenog textarea za iPhone PWA gdje clipboard API zna odbiti.
async function copyText(value: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(value); return true; } catch { /* fallback ispod */ }
  const ta = document.createElement("textarea");
  ta.value = value; ta.setAttribute("readonly", ""); ta.style.position = "fixed"; ta.style.opacity = "0";
  document.body.appendChild(ta); ta.select(); ta.setSelectionRange(0, value.length);
  let done = false;
  try { done = document.execCommand("copy"); } catch { /* ništa */ }
  document.body.removeChild(ta);
  return done;
}

// Napomena kupca: gumb kopira cijelu, a tekst se može i označiti (globals.css inače
// zabranjuje označavanje na cijeloj stranici) kad treba samo dio.
function OrderNote({ note }: { note: string }) {
  const [ok, setOk] = useState(false);
  async function copy(e: React.MouseEvent) {
    e.stopPropagation();
    if (await copyText(note)) { setOk(true); setTimeout(() => setOk(false), 1500); }
  }
  return (
    <div className="mt-1.5 flex items-start gap-2 rounded-[8px] border border-amber-400/40 bg-amber-400/10 px-2.5 py-1.5 text-[13px] font-medium text-amber-700 dark:text-amber-300">
      <span aria-hidden="true">📝</span>
      <span className="min-w-0 flex-1 cursor-text select-text whitespace-pre-line break-words [-webkit-touch-callout:default]">{note}</span>
      <button type="button" onClick={copy} title="Kopiraj napomenu" aria-label="Kopiraj napomenu"
        className={`-my-0.5 shrink-0 rounded-[6px] border px-2 py-1 text-[11px] font-semibold transition-colors ${ok ? "border-emerald-300 bg-emerald-100 text-emerald-700" : "border-amber-400/50 hover:bg-amber-400/20"}`}>
        {ok ? "✓ kopirano" : "Kopiraj"}
      </button>
    </div>
  );
}

// Broj telefona na narudžbi: dodir ga odmah kopira (domaći oblik 09x…, bez razmaka).
function CopyPhone({ phone }: { phone: string }) {
  const [ok, setOk] = useState(false);
  const value = localPhone(phone);
  if (!value) return null;
  async function copy(e: React.MouseEvent) {
    e.stopPropagation();
    if (await copyText(value)) { setOk(true); setTimeout(() => setOk(false), 1500); }
  }
  return (
    <button type="button" onClick={copy} title="Kopiraj broj"
      className={`inline-flex items-center gap-1 rounded-[6px] px-1 -mx-1 font-semibold underline decoration-dotted underline-offset-2 transition-colors ${ok ? "bg-emerald-100 text-emerald-700 no-underline" : "text-[var(--a-text)] hover:bg-[var(--a-hover,rgba(0,0,0,.05))]"}`}>
      {ok ? "✓ kopirano" : formatCroatianPhone(phone)}
    </button>
  );
}

// Ime/prezime za GLS formu: zadnja riječ = prezime, ostalo = ime.
function splitName(full: string): { ime: string; prezime: string } {
  const parts = (full || "").trim().split(/\s+/).filter(Boolean);
  if (parts.length <= 1) return { ime: full.trim(), prezime: "" };
  return { ime: parts.slice(0, -1).join(" "), prezime: parts[parts.length - 1] };
}

// Adresa je jedno polje ("Ulica 12, 21000, Split"), a GLS forma traži ulicu,
// kućni broj, poštanski i grad odvojeno. Raščlanjujemo po zarezu: 5-znamenkasti
// broj (uz moguću točku) je poštanski, iza njega je grad, prije njega ulica —
// iz koje pokušamo izdvojiti kućni broj na kraju. Kad ne prepozna, sve ide u ulicu.
function parseAddressForGls(address: string): { ulica: string; broj: string; grad: string; postanski: string } {
  const empty = { ulica: (address || "").trim(), broj: "", grad: "", postanski: "" };
  const raw = (address || "").trim();
  if (!raw) return empty;

  const parts = raw.split(",").map((p) => p.trim()).filter(Boolean);
  const postIdx = parts.findIndex((p) => /^\d{4,5}\.?$/.test(p));
  if (postIdx === -1) return empty;

  const postanski = parts[postIdx].replace(/\D/g, "");
  const grad = parts[postIdx + 1] ? parts.slice(postIdx + 1).join(", ") : "";
  const street = parts.slice(0, postIdx).join(", ").trim();

  // Kućni broj = broj (uz moguće slovo) na kraju ulice: "Ilica 9a" → "Ilica" + "9a".
  const m = street.match(/^(.*?)[\s]+(\d+[a-zA-Z]?)$/);
  if (m) return { ulica: m[1].trim(), broj: m[2], grad, postanski };
  return { ulica: street, broj: "", grad, postanski };
}

// Panel s podacima primatelja složenim točno po GLS (paket.hr) formi. Svako
// polje ima gumb za kopiranje da se ne prepisuje ručno svaki put.
// Link koji otvara paket.hr formu s podacima narudžbe u #hash-u.
// Tampermonkey userscript na paket.hr to pročita i sam popuni formu.
function buildPaketHref(o: Order): string {
  const { ime, prezime } = splitName(o.customerName);
  const { ulica, broj, grad, postanski } = parseAddressForGls(o.address);
  const data = {
    first_name: ime,
    last_name: prezime,
    email: o.email || "",
    phone: (localPhone(o.phone) || "").replace(/^0/, ""),
    address: ulica,
    house_number: broj,
    city: grad,
    zip: postanski,
    cod: o.cod != null ? String(o.cod) : "",
    ref: o.reference || ""
  };
  let b64 = "";
  try {
    b64 = window.btoa(unescape(encodeURIComponent(JSON.stringify(data))));
  } catch {
    b64 = "";
  }
  return `https://paket.hr/posalji-paket-pl#dresify=${encodeURIComponent(b64)}`;
}

function GlsCopyPanel({ order }: { order: Order }) {
  const { ime, prezime } = splitName(order.customerName);
  const { ulica, broj, grad, postanski } = parseAddressForGls(order.address);
  const fields: { label: string; value: string }[] = [
    { label: "Ime", value: ime },
    { label: "Prezime", value: prezime },
    { label: "Email", value: order.email },
    { label: "Broj telefona", value: localPhone(order.phone) },
    { label: "Ulica", value: ulica },
    { label: "Kućni broj", value: broj },
    { label: "Grad", value: grad },
    { label: "Poštanski broj", value: postanski }
  ];
  // Podaci za paket.hr bookmarklet — ključevi = ID-evi polja na paket.hr formi.
  const paketData = {
    first_name: ime,
    last_name: prezime,
    email: order.email || "",
    phone: (localPhone(order.phone) || "").replace(/^0/, ""), // paket.hr traži "9X..." (bez vodeće nule)
    address: ulica,
    house_number: broj,
    city: grad,
    zip: postanski,
    cod: order.cod != null ? String(order.cod) : "", // iznos pouzeća (roba + dostava)
    ref: order.reference || "" // poziv na broj / referenca
  };
  const [copied, setCopied] = useState<string | null>(null);

  async function copy(key: string, val: string) {
    try {
      await navigator.clipboard.writeText(val);
      setCopied(key);
      setTimeout(() => setCopied((c) => (c === key ? null : c)), 1200);
    } catch { /* bez međuspremnika — vidljivo je za ručno prepisivanje */ }
  }

  return (
    <div className="mt-2 rounded-[12px] border border-[var(--a-line)] bg-[var(--a-surface-2)] p-3">
      <div className="mb-1.5 flex items-center justify-between">
        <span className="text-[11px] font-bold uppercase tracking-wide text-[var(--a-text-3)]">Za paket.hr / GLS formu</span>
        <div className="flex gap-1.5">
          <button
            type="button"
            onClick={() => copy("paket", JSON.stringify(paketData))}
            title="Kopiraj podatke pa na paket.hr formi klikni bookmark 'Popuni paket.hr'"
            className="rounded-[8px] bg-[var(--a-good)] px-2 py-0.5 text-[10px] font-semibold text-white hover:opacity-90"
          >
            {copied === "paket" ? "✓ kopirano — klikni bookmark" : "🚀 Za paket.hr"}
          </button>
          <button
            type="button"
            onClick={() => copy("all", fields.filter((f) => f.value).map((f) => `${f.label}: ${f.value}`).join("\n"))}
            className="rounded-[8px] bg-[var(--a-text)] px-2 py-0.5 text-[10px] font-semibold text-[var(--a-card)] hover:opacity-90"
          >
            {copied === "all" ? "✓ kopirano" : "Kopiraj sve"}
          </button>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-1.5">
        {fields.map((f) => (
          <button
            key={f.label}
            type="button"
            onClick={() => copy(f.label, f.value)}
            disabled={!f.value}
            title={f.value ? "Klikni za kopiranje" : "Nema podatka — raščlani ručno"}
            className="flex items-center justify-between gap-2 rounded-[8px] border border-[var(--a-line)] bg-[var(--a-card)] px-2 py-1 text-left text-[12px] transition hover:border-slate-400 disabled:cursor-default disabled:opacity-50"
          >
            <span className="min-w-0">
              <span className="block text-[9px] uppercase tracking-wide text-[var(--a-text-3)]">{f.label}</span>
              <span className="block truncate text-[var(--a-text)]">{f.value || "—"}</span>
            </span>
            {f.value && (
              <span className={`shrink-0 rounded-[6px] px-1.5 py-0.5 text-[10px] font-semibold ${copied === f.label ? "bg-emerald-100 text-emerald-700" : "bg-[var(--a-text)] text-[var(--a-card)]"}`}>
                {copied === f.label ? "✓ ok" : "Kopiraj"}
              </span>
            )}
          </button>
        ))}
      </div>
      <p className="mt-1.5 text-[10px] text-[var(--a-text-3)]">Država je uvijek Hrvatska. Provjeri ulicu/broj ako adresa nije standardna.</p>
    </div>
  );
}

// Igor 23.11.: točno stanje dostave na kartici — zadnji GLS događaj, a na dodir cijela povijest uživo.
type TrackEv = { date: string; status: string; depot: string; info: string };
function DeliveryTimeline({ id, initial }: { id: string; initial: string | null }) {
  const [open, setOpen] = useState(false);
  const [latest, setLatest] = useState(initial);
  const [events, setEvents] = useState<TrackEv[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function toggle() {
    if (open) { setOpen(false); return; }
    setOpen(true);
    setLoading(true);
    setErr(null);
    try {
      const r = await fetch(`/api/admin/orders/${id}/tracking-events/`, { cache: "no-store" });
      const d = await r.json().catch(() => null);
      if (d?.ok) {
        setEvents(d.events || []);
        if (d.latest) setLatest(d.latest);
      } else setErr(d?.message || "Ne mogu dohvatiti stanje.");
    } catch {
      setErr("Problem s mrežom.");
    }
    setLoading(false);
  }

  const fmt = (d: string) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})\s+(\d{2}):(\d{2})/.exec(d);
    return m ? `${Number(m[3])}.${Number(m[2])}. ${m[4]}:${m[5]}` : d;
  };
  const tone = (s: string) =>
    /vrat|povrat|odbi|pogre[sš]n|nije/i.test(s) ? "text-red-600 dark:text-red-400"
      : /^05-|dostavljen|uru[cč]en/i.test(s) ? "text-emerald-600 dark:text-emerald-400"
      : "text-[var(--a-text)]";

  return (
    <div className="mt-2">
      <button
        type="button"
        onClick={toggle}
        className="flex w-full items-center gap-2 rounded-[10px] border border-[var(--a-line)] bg-[var(--a-surface-2)] px-2.5 py-1.5 text-left text-[12px]"
        title="Točno stanje pošiljke na GLS-u — dodirni za cijelu povijest"
      >
        <span>📍</span>
        <span className={`min-w-0 flex-1 truncate font-semibold ${latest ? tone(latest) : "text-[var(--a-text-2)]"}`}>
          {latest || "Gdje je paket? Dodirni za stanje"}
        </span>
        <span className="shrink-0 text-[11px] text-[var(--a-text-3)]">{open ? "▲" : "▼"}</span>
      </button>
      {open && (
        <div className="mt-1 rounded-[10px] border border-[var(--a-line)] bg-[var(--a-card)] px-2.5 py-2">
          {loading ? (
            <div className="text-[12px] text-[var(--a-text-3)]">Pitam GLS…</div>
          ) : err ? (
            <div className="text-[12px] text-[var(--a-bad)]">{err}</div>
          ) : events && events.length > 0 ? (
            <ol className="space-y-1.5">
              {events.map((e, i) => (
                <li key={i} className="flex gap-2 text-[12px] leading-snug">
                  <span className="w-[88px] shrink-0 whitespace-nowrap font-mono text-[11px] text-[var(--a-text-3)]">{fmt(e.date)}</span>
                  <span className="min-w-0">
                    <span className={`font-semibold ${i === 0 ? tone(e.status) : "text-[var(--a-text-2)]"}`}>{e.status}</span>
                    {e.depot && !/^0 Croatia$/.test(e.depot) ? <span className="text-[var(--a-text-3)]"> · {e.depot.replace(/^\d+\s+/, "")}</span> : null}
                    {e.info && !/^MyGLS-/.test(e.info) ? <span className="block text-[11px] text-[var(--a-text-3)]">{e.info}</span> : null}
                  </span>
                </li>
              ))}
            </ol>
          ) : (
            <div className="text-[12px] text-[var(--a-text-3)]">GLS još nema podataka o ovoj pošiljci.</div>
          )}
        </div>
      )}
    </div>
  );
}

function TrackingRow({ id, initial, courier }: { id: string; initial: string; courier: string | null }) {
  const isHp = courier === "hp";
  const trackUrl = isHp ? TRACK_URL.hp : TRACK_URL.gls;
  const trackLabel = isHp ? "Prati na Pošti" : "Prati na GLS-u";
  const [val, setVal] = useState(initial);
  const [baseline, setBaseline] = useState(initial); // zadnje spremljeno stanje
  const [saving, setSaving] = useState(false);
  const isSaved = val.trim() === baseline.trim() && baseline.trim() !== "";

  async function save() {
    if (saving) return;
    setSaving(true);
    const res = await adminPost(`/api/admin/orders/${id}/tracking/`, { tracking: val });
    setSaving(false);
    if (!res) return;
    setBaseline(val); // nakon spremanja gumb ostane "✓ Spremljeno" i onemogućen
  }

  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      <input
        value={val}
        onChange={(e) => setVal(e.target.value)}
        placeholder="Tracking / broj pošiljke"
        className="w-full min-w-0 flex-1 basis-[140px] rounded-[10px] border border-[var(--a-line)] bg-[var(--a-surface-2)] px-2.5 py-1 text-[12px] text-[var(--a-text)] outline-none focus:border-slate-400 focus:bg-[var(--a-card)]"
      />
      <button
        type="button"
        onClick={save}
        disabled={saving || isSaved || val.trim() === baseline.trim()}
        className={`rounded-[10px] border px-2.5 py-1 text-[11px] font-medium transition disabled:cursor-default ${
          isSaved
            ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
            : "border-[var(--a-line)] text-[var(--a-text-2)] hover:bg-[var(--a-surface-2)] disabled:opacity-40"
        }`}
      >
        {saving ? "Spremam…" : isSaved ? "✓ Spremljeno" : "Spremi"}
      </button>
      {val.trim() && (
        <a
          href={trackUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="shrink-0 rounded-[10px] bg-[var(--a-text)] px-2.5 py-1 text-[11px] font-semibold text-[var(--a-card)] transition hover:opacity-90"
          title={isHp ? "Otvori praćenje na Hrvatskoj pošti" : "Otvori praćenje na GLS-u"}
        >
          🔗 {trackLabel}
        </a>
      )}
    </div>
  );
}

// Jedna skupina filter-pilula (Poslao / Naplata / Kurir / Dostava) — isti izgled svugdje.
function FilterGroup({ label, value, onChange, options }: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: { v: string; l: string }[];
}) {
  return (
    <label className="flex items-center gap-2">
      <span className="text-[11px] font-bold uppercase tracking-wide text-[var(--a-text-3)]">{label}</span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={`h-9 cursor-pointer rounded-[10px] border px-2.5 text-[12px] font-semibold outline-none transition ${value ? "border-transparent bg-[var(--a-text)] text-[var(--a-card)]" : "border-[var(--a-line)] bg-[var(--a-card)] text-[var(--a-text-2)] hover:bg-[var(--a-surface-2)]"}`}
      >
        {options.map((o) => (
          <option key={o.v} value={o.v}>{o.l}</option>
        ))}
      </select>
    </label>
  );
}

const FilterDivider = () => <span className="hidden h-5 w-px shrink-0 bg-[var(--a-line)] sm:block" />;

const STATUS: Record<string, { label: string; cls: string }> = {
  new: { label: "čeka slanje", cls: "bg-[var(--a-warn-bg)] text-[var(--a-warn)]" },
  shipped: { label: "poslano", cls: "bg-[var(--a-good-bg)] text-[var(--a-good)]" },
  done: { label: "gotovo", cls: "bg-[var(--a-good-bg)] text-[var(--a-good)]" },
  returned: { label: "vraćeno", cls: "bg-[var(--a-bad-bg)] text-[var(--a-bad)]" },
  cancelled: { label: "otkazano", cls: "bg-[var(--a-surface-2)] text-[var(--a-text-2)]" }
};

const TABS = [
  { value: "", label: "Sve" },
  { value: "new", label: "Za slanje" },
  { value: "shipped", label: "Poslano" },
  { value: "returned", label: "Vraćeno" },
  { value: "cancelled", label: "Otkazano" }
];

// Gotovi razlozi otkazivanja — jedan klik. "Ostalo" otvara upis.
const CANCEL_REASONS = [
  "Nemam tu veličinu",
  "Nemam taj dres",
  "Predugo čekanje — kupac odustao",
  "Kupac se predomislio",
  "Krivi ili lažni podaci"
];

// Picker koji iskoči kad se klikne "Otkazano" — biraš razlog pa se tek onda otkaže.
function CancelPicker({ onPick, onClose }: { onPick: (reason: string) => void; onClose: () => void }) {
  const [other, setOther] = useState("");
  return (
    <div className="mt-2 rounded-[12px] border border-[var(--a-bad)]/30 bg-[var(--a-bad-bg)] p-3">
      <div className="mb-2 flex items-center justify-between">
        <span className="text-[11px] font-bold uppercase tracking-wide text-[var(--a-bad)]">Zašto otkazuješ?</span>
        <button type="button" onClick={onClose} className="text-[11px] text-[var(--a-text-3)] hover:text-[var(--a-text)]">✕ odustani</button>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {CANCEL_REASONS.map((r) => (
          <button key={r} type="button" onClick={() => onPick(r)}
            className="rounded-[10px] border border-red-200 bg-[var(--a-card)] px-2.5 py-1 text-[12px] text-[var(--a-text)] transition hover:border-red-400 hover:bg-red-100">
            {r}
          </button>
        ))}
        <button type="button" onClick={() => onPick("")}
          className="rounded-[10px] border border-[var(--a-line)] bg-[var(--a-card)] px-2.5 py-1 text-[12px] text-[var(--a-text-2)] transition hover:bg-[var(--a-surface-2)]">
          Bez razloga
        </button>
      </div>
      <div className="mt-2 flex gap-1.5">
        <input value={other} onChange={(e) => setOther(e.target.value)} placeholder="Ostalo — upiši svoj razlog…"
          onKeyDown={(e) => { if (e.key === "Enter" && other.trim()) onPick(other.trim()); }}
          className="a-input min-w-0 flex-1 px-2.5 py-1 text-[12px]" />
        <button type="button" disabled={!other.trim()} onClick={() => onPick(other.trim())}
          className="a-btn-sm a-btn-danger shrink-0 px-2.5 py-1 text-[11px] disabled:opacity-40">Otkaži</button>
      </div>
    </div>
  );
}

type Addon = { label: string; img: string | null } | null;
type ItemSceneData = { kid: boolean; shorts: string | null; lopta: Addon; kapa: Addon; figura?: Addon; base?: string; front?: string | null; pants?: string | null };

// Igor 20.11.: "scena" stavke kao na stranici — dres (+ hlačice za dječje) + lopta/kapa ako su naručene.
function ItemScene({ src, scene, big = false }: { src: string; scene?: ItemSceneData; big?: boolean }) {
  const extra = scene ? ([scene.lopta?.img, scene.kapa?.img, scene.figura?.img].filter(Boolean) as string[]) : [];
  // Igor 21.11.: uvijek prednja + stražnja strana; dječji još hlačice, trenirka još hlače; uz to lopta/kapa.
  // Svjetlosiva podloga (vide se i crni i bijeli dresovi); sličica je uvijek iste veličine, na klik puna veličina.
  const wear = [scene?.front, src].filter(Boolean) as string[];
  const lower = scene?.shorts ?? scene?.pants ?? null;
  if (big) {
    // Igor 23.11.: na mobitelu NE preko cijelog ekrana — prednja + stražnja jedna do druge, hlačice uz njih.
    return (
      <span className="flex w-full items-end justify-center gap-2 rounded-[14px] bg-[#ececec] p-3 sm:gap-3 sm:p-4">
        {wear.map((w, i) => (
          <span key={w} className="flex min-w-0 flex-1 flex-col items-center gap-1">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={w} alt="" className="max-h-[34dvh] w-full object-contain sm:max-h-[56vh]" />
            {wear.length > 1 ? <span className="text-[10px] font-semibold uppercase tracking-wide text-[#555]">{i === 0 ? "Prednja" : "Stražnja"}</span> : null}
          </span>
        ))}
        {lower ? (
          <span className="flex min-w-0 flex-[0.7] flex-col items-center gap-1">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={lower} alt="" className="max-h-[22dvh] w-full object-contain sm:max-h-[36vh]" />
            <span className="text-[10px] font-semibold uppercase tracking-wide text-[#555]">{scene?.pants ? "Hlače" : "Hlačice"}</span>
          </span>
        ) : null}
        {extra.length ? (
          <span className="flex min-w-0 flex-[0.5] flex-col items-center justify-end gap-1">
            {extra.map((x) => (
              // eslint-disable-next-line @next/next/no-img-element
              <img key={x} src={x} alt="" className="max-h-[12dvh] w-full object-contain sm:max-h-[20vh]" />
            ))}
          </span>
        ) : null}
      </span>
    );
  }
  return (
    <span className="flex h-[60px] w-[100px] shrink-0 items-end justify-center gap-0.5 overflow-hidden rounded-md sm:h-[80px] sm:w-[136px] border border-[var(--a-line)] bg-[#ececec] p-1">
      {wear.map((w) => (
        // eslint-disable-next-line @next/next/no-img-element
        <img key={w} src={w} alt="" loading="lazy" className="h-full min-w-0 flex-1 object-contain" />
      ))}
      {lower ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={lower} alt="" loading="lazy" className="h-[66%] min-w-0 flex-[0.7] object-contain" />
      ) : null}
      {extra.length ? (
        <span className="flex h-full min-w-0 flex-[0.5] flex-col justify-end gap-0.5">
          {extra.map((x) => (
            // eslint-disable-next-line @next/next/no-img-element
            <img key={x} src={x} alt="" loading="lazy" className="h-[44%] w-auto object-contain" />
          ))}
        </span>
      ) : null}
    </span>
  );
}

// Mala sličica proizvoda u stavci narudžbe; fallback = pločica s inicijalom.
function ItemThumb({ src, klub }: { src: string | null; klub: string }) {
  const [err, setErr] = useState(false);
  if (!src || err) {
    return (
      <span className="flex h-[60px] w-[100px] shrink-0 items-center justify-center rounded-md border border-[var(--a-line)] bg-[#ececec] text-[22px] sm:h-[80px] sm:w-[136px] sm:text-[26px] font-bold text-[#111]">
        {/mystery/i.test(klub || "") ? "?" : klub?.trim()?.[0]?.toUpperCase() || "?"}
      </span>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt=""
      loading="lazy"
      onError={() => setErr(true)}
      className="h-[60px] w-[100px] shrink-0 rounded-md border border-[var(--a-line)] bg-[#ececec] object-contain p-1 sm:h-[80px] sm:w-[136px]"
    />
  );
}

export function OrdersManager() {
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const [shipper, setShipper] = useState(""); // "" | igor | ivica
  const [cashF, setCashF] = useState(""); // "" | collected | pending
  const [courierF, setCourierF] = useState(""); // "" | gls | hp
  const [deliveryF, setDeliveryF] = useState(""); // "" | delivered | transit | prep
  const [filtersOpen, setFiltersOpen] = useState(false); // mobitel: skrij napredne filtere dok ne zatrebaju
  const [sort, setSort] = useState(""); // "" new-first | new | old
  const [from, setFrom] = useState(""); // period: YYYY-MM-DD (Zagreb dan); prazno = sve
  const [to, setTo] = useState("");
  const [periodSummary, setPeriodSummary] = useState<{ count: number; promet: number; shipped: number } | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [editingContact, setEditingContact] = useState<string | null>(null);
  const [glsOpen, setGlsOpen] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState<string | null>(null);
  const [personalOpen, setPersonalOpen] = useState<string | null>(null); // "Osobno dostavljeno" → tko je preuzeo novac
  const [isOwner, setIsOwner] = useState(false); // povrat (↩ Vraćeno) = samo Igor (OWNER)
  const [canCash, setCanCash] = useState(false); // osobna predaja (novac na ruke): Igor/Ivica biraju, Ana/Nina pod fiksnim imenom
  const [osobnoBy, setOsobnoBy] = useState<"igor" | "ivica" | null>(null); // Nina → ivica, Ana → igor (bez biranja)
  useEffect(() => {
    fetch("/api/admin/me/")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        const boss = d?.role === "OWNER" || d?.role === "PARTNER";
        const fixed = boss ? null : osobnoFixedBy(d?.username);
        setOsobnoBy(fixed);
        setCanCash(boss || !!fixed);
        setIsOwner(d?.role === "OWNER");
      })
      .catch(() => {});
  }, []);
  const [lightbox, setLightbox] = useState<{ image: string; label: string; scene?: ItemSceneData } | null>(null); // povećana slika proizvoda
  const [showNew, setShowNew] = useState(false);
  const [orders, setOrders] = useState<Order[]>([]);
  const [cash, setCash] = useState<{ pendingCount: number; pendingTotal: number; pendingDresovi: number; pendingKompleti: number; collectedTotal: number; collectedDresovi: number; collectedKompleti: number; igorCollected: number; ivicaCollected: number; igorPending: number; ivicaPending: number; igorDresovi: number; igorKompleti: number; ivicaDresovi: number; ivicaKompleti: number } | null>(null);
  const [deliveredPending, setDeliveredPending] = useState<{ total: number; count: number; glsPendingTotal: number; net: number } | null>(null);
  const [total, setTotal] = useState(0);
  const [filteredItems, setFilteredItems] = useState({ dresovi: 0, kompleti: 0 });
  const [cancelReasons, setCancelReasons] = useState<{ reason: string; count: number }[]>([]);
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  const [glsChecking, setGlsChecking] = useState(false);
  const debounce = useRef<ReturnType<typeof setTimeout>>();
  const sentinel = useRef<HTMLDivElement>(null);
  const reqId = useRef(0);
  const statusRef = useRef("");
  statusRef.current = status;
  const sortRef = useRef("");
  sortRef.current = sort;
  const shipperRef = useRef("");
  shipperRef.current = shipper;
  const cashRef = useRef("");
  cashRef.current = cashF;
  const courierRef = useRef("");
  courierRef.current = courierF;
  const deliveryRef = useRef("");
  deliveryRef.current = deliveryF;
  const fromRef = useRef("");
  fromRef.current = from;
  const toRef = useRef("");
  toRef.current = to;

  const fetchPage = useCallback(async (query: string, p: number, append: boolean) => {
    const my = ++reqId.current;
    setLoading(true);
    try {
      const res = await fetch(
        `/api/admin/orders/search/?q=${encodeURIComponent(query)}&status=${statusRef.current}&shipper=${shipperRef.current}&cash=${cashRef.current}&courier=${courierRef.current}&delivery=${deliveryRef.current}&sort=${sortRef.current}&from=${fromRef.current}&to=${toRef.current}&page=${p}`
      );
      const d = await res.json();
      if (my !== reqId.current) return; // stale response, ignore
      if (d?.ok) {
        setOrders((prev) => (append ? [...prev, ...d.orders] : d.orders));
        setTotal(d.total);
        setFilteredItems({ dresovi: d.filteredDresovi ?? 0, kompleti: d.filteredKompleti ?? 0 });
        setPeriodSummary(d.periodSummary ?? null);
        setPages(d.pages);
        setPage(p);
        if (d.cash) setCash(d.cash);
        if (d.deliveredPending) setDeliveredPending(d.deliveredPending);
        setCancelReasons(Array.isArray(d.cancelReasons) ? d.cancelReasons : []);
      }
    } catch {
      /* ignore */
    }
    if (my === reqId.current) setLoading(false);
  }, []);

  // Početni pojam iz URL-a (?q=…) — kad ⌘K paleta skoči na kupca.
  useEffect(() => {
    const urlQ = new URLSearchParams(window.location.search).get("q");
    if (urlQ) setQ(urlQ);
  }, []);

  // initial + debounced search (resets list); also refetches when status tab changes
  useEffect(() => {
    clearTimeout(debounce.current);
    debounce.current = setTimeout(() => fetchPage(q, 1, false), 300);
    return () => clearTimeout(debounce.current);
  }, [q, status, shipper, cashF, courierF, deliveryF, sort, from, to, fetchPage]);

  // Presetovi perioda (lokalni datum = zagrebački za korisnika u HR).
  const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const applyPreset = (id: "danas" | "ovaj" | "prosli" | "sve") => {
    const now = new Date();
    if (id === "sve") { setFrom(""); setTo(""); return; }
    if (id === "danas") { const t = ymd(now); setFrom(t); setTo(t); return; }
    if (id === "ovaj") { setFrom(ymd(new Date(now.getFullYear(), now.getMonth(), 1))); setTo(ymd(now)); return; }
    setFrom(ymd(new Date(now.getFullYear(), now.getMonth() - 1, 1))); // prošli mjesec
    setTo(ymd(new Date(now.getFullYear(), now.getMonth(), 0)));
  };

  // infinite scroll
  useEffect(() => {
    const el = sentinel.current;
    if (!el) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting && !loading && page < pages) {
          fetchPage(q, page + 1, true);
        }
      },
      { rootMargin: "400px" }
    );
    io.observe(el);
    return () => io.disconnect();
  }, [q, page, pages, loading, fetchPage]);

  // Spoji dvije neposlane narudžbe istog kupca u jednu pošiljku (starija ostaje).
  async function mergeOrders(id: string, otherId: string, otherRef: string) {
    if (!confirm(`Spojiti s narudžbom ${otherRef} u JEDNU pošiljku?\n\nSvi artikli idu u stariju narudžbu, dostava se naplaćuje jednom, a druga narudžba se briše. Ovo se ne može poništiti.`)) return;
    setBusy(id);
    try {
      const res = await fetch(`/api/admin/orders/${id}/merge/`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ otherId })
      });
      const j = await res.json().catch(() => null);
      if (!res.ok || !j?.ok) {
        alert(`⚠️ Nije spojeno — ${j?.message || `greška ${res.status}`}`);
      } else {
        alert(`✅ Spojeno u ${j.reference}: ${j.itemCount} kom, pouzeće ${Number(j.total).toFixed(2)} €`);
      }
    } catch {
      alert("⚠️ Nije spojeno — problem s mrežom.");
    } finally {
      setBusy(null);
      fetchPage(q, 1, false);
    }
  }

  async function act(id: string, endpoint: string, body: object) {
    if (busy) return;
    setBusy(id);
    await adminPost(`/api/admin/orders/${id}/${endpoint}/`, body);
    // refresh current list in place (keeps scroll position, updated statuses)
    await fetchPage(q, 1, false);
    setBusy(null);
  }

  // Provjeri GLS dostavu za sve poslane pošiljke i označi dostavljene.
  async function checkDeliveries() {
    if (glsChecking) return;
    setGlsChecking(true);
    const res = await fetch("/api/admin/gls-check/", { method: "POST" }).then((r) => r.json()).catch(() => null);
    setGlsChecking(false);
    if (res?.ok) {
      const back: { name: string; items: string; notRestocked: string }[] = res.autoReturned ?? [];
      const backText = back.length
        ? `\n\n↩ Stiglo natrag, označeno "Vraćeno":\n${back.map((b) => `${b.name}${b.items ? ` (${b.items})` : ""}${b.notRestocked ? ` — zaliha NIJE vraćena za: ${b.notRestocked}` : ""}`).join("\n")}`
        : "";
      alert(`GLS provjera gotova (${res.checked} pošiljki).\n✅ Dostavljeno: ${res.delivered} · ↩ Vraćeno: ${res.returned ?? 0} · 🚚 Na dostavi: ${res.transit} · 📦 U pripremi: ${res.prep}\nNovih dostavljeno: ${res.newlyDelivered} · Novih vraćeno: ${res.newlyReturned ?? 0}${backText}`);
      await fetchPage(q, 1, false);
    } else {
      alert("Greška pri provjeri dostave. Pokušaj ponovno.");
    }
  }

  function toggleSel(id: string) {
    setSelected((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  async function bulk(action: "ship" | "collect", by?: "igor" | "ivica") {
    if (bulkBusy || selected.size === 0) return;
    const ids = [...selected];
    const label = action === "ship" ? `označiti POSLANO${by ? ` (${by})` : ""}` : "označiti NAPLAĆENO";
    if (!window.confirm(`Za ${ids.length} narudžbi: ${label}?`)) return;
    setBulkBusy(true);
    await adminPost("/api/admin/orders/bulk/", { ids, action, by });
    setSelected(new Set());
    await fetchPage(q, 1, false);
    setBulkBusy(false);
  }

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => setShowNew((v) => !v)} className="a-btn a-btn-primary px-3 py-1.5 text-[12px]">
          {showNew ? "✕ Zatvori" : "➕ Nova narudžba (ručno)"}
        </button>
        <a
          href={`/api/admin/export/orders/xlsx/?q=${encodeURIComponent(q)}&status=${status}&shipper=${shipper}&cash=${cashF}&courier=${courierF}`}
          className="rounded-[10px] border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-[12px] font-semibold text-emerald-700 transition hover:bg-emerald-100"
          title="Preuzmi trenutačno filtrirane narudžbe kao uređeni Excel (.xlsx) — boje, širi stupci, filteri"
        >
          ⬇️ Izvezi Excel{total > 0 ? ` (${total})` : ""}
        </a>
        <button
          type="button"
          onClick={checkDeliveries}
          disabled={glsChecking}
          title="Provjeri kod kurira (GLS + HP) koje su pošiljke dostavljene i označi ih (može potrajati par sekundi)"
          className="whitespace-nowrap rounded-[10px] border border-sky-300 bg-sky-50 px-3 py-1.5 text-[12px] font-semibold text-sky-700 transition-colors hover:bg-sky-100 disabled:opacity-50"
        >
          {glsChecking ? "⏳ Provjeravam…" : "🚚 Provjeri dostave"}
        </button>
        <a
          href="/admin/gls-isplata"
          title="Označi prikupljeno po iznosu tjedne GLS uplate"
          className="rounded-[10px] border border-[var(--a-line)] bg-[var(--a-card)] px-3 py-1.5 text-[12px] font-semibold text-[var(--a-text-2)] transition hover:bg-[var(--a-surface-2)] hover:text-[var(--a-text)]"
        >
          💶 GLS isplata
        </a>
      </div>
      {showNew && <NewOrderForm onCreated={() => { setShowNew(false); fetchPage(q, 1, false); }} />}
      {cash && (cash.pendingCount > 0 || cash.collectedTotal > 0) && (() => {
        // "Kolač" = ukupno poslano u pouzeću (prikupljeno + za prikupiti). Sve tri pločice
        // pokazuju svoj udio tog istog iznosa, pa se progress-barovi nadovezuju.
        const kolac = cash.collectedTotal + cash.pendingTotal;
        return (
        <div className="mb-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Tile
              hero
              icon="🛍️" tone="amber" label="Za prikupiti · poslano" value={eur(cash.pendingTotal)}
              sub={`${cash.pendingCount} narudžbi · ${komLabel(cash.pendingDresovi, cash.pendingKompleti)}`}
              progress={{
                pct: kolac > 0 ? cash.pendingTotal / kolac : 0,
                caption: <>još otvoreno</>
              }}
            />
            <Tile
              icon="🚚" tone="sky" label="Za sjesti na račun · dostavljeno"
              value={eur(deliveredPending?.total ?? 0)}
              sub={<>{deliveredPending?.count ?? 0} dostavljeno · nenaplaćeno<br /><span className="text-[var(--a-text-3)]">od toga neto <b className="text-[var(--a-text-2)]">{eur(deliveredPending?.net ?? 0)}</b></span></>}
              progress={{
                // GLS nazivnik: od SVEG GLS pouzeća što treba sjesti na račun, koliko je već dostavljeno.
                pct: (deliveredPending?.glsPendingTotal ?? 0) > 0 ? (deliveredPending?.total ?? 0) / (deliveredPending?.glsPendingTotal ?? 1) : 0,
                caption: <>od {eur(deliveredPending?.glsPendingTotal ?? 0)} GLS pouzeća</>
              }}
            />
            <Tile
              icon="📦" tone="emerald" label="Prikupljeno" value={eur(cash.collectedTotal)}
              sub={komLabel(cash.collectedDresovi, cash.collectedKompleti)}
              progress={{
                pct: kolac > 0 ? cash.collectedTotal / kolac : 0,
                caption: <>od {eur(kolac)} poslano</>
              }}
            />
          </div>
          <div className="mt-2 flex flex-wrap gap-x-6 gap-y-1 px-1 text-xs text-[var(--a-text-2)]">
            <span>💰 Igor prikupio: <b className="text-[var(--a-text)]">{eur(cash.igorCollected)}</b> <span className="text-[var(--a-text-3)]">({komLabel(cash.igorDresovi, cash.igorKompleti)})</span>{cash.igorPending > 0 ? <> · fali {eur(cash.igorPending)}</> : null}</span>
            <span>💰 Ivica prikupila: <b className="text-[var(--a-text)]">{eur(cash.ivicaCollected)}</b> <span className="text-[var(--a-text-3)]">({komLabel(cash.ivicaDresovi, cash.ivicaKompleti)})</span>{cash.ivicaPending > 0 ? <> · fali {eur(cash.ivicaPending)}</> : null}</span>
          </div>
        </div>
        );
      })()}
      {/* Period: presetovi + od–do + zbroj (broj narudžbi + promet) za odabrani period */}
      <div className="a-sub mb-3 flex flex-wrap items-center gap-x-2 gap-y-2 px-3 py-2">
        <span className="text-[11px] font-bold uppercase tracking-wide text-[var(--a-text-3)]">Period</span>
        {[
          { id: "danas", l: "Danas" },
          { id: "ovaj", l: "Ovaj mjesec" },
          { id: "prosli", l: "Prošli mjesec" },
          { id: "sve", l: "Sve" }
        ].map((pr) => (
          <button
            key={pr.id}
            type="button"
            onClick={() => applyPreset(pr.id as "danas" | "ovaj" | "prosli" | "sve")}
            className="rounded-full border border-[var(--a-line)] bg-[var(--a-card)] px-3 py-1.5 text-xs font-semibold text-[var(--a-text-2)] transition hover:bg-[var(--a-surface-2)]"
          >
            {pr.l}
          </button>
        ))}
        <label className="flex items-center gap-1 text-[11px] text-[var(--a-text-3)]">
          od
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="rounded-[8px] border border-[var(--a-line)] bg-[var(--a-surface-2)] px-2 py-1 text-[12px] text-[var(--a-text)] outline-none focus:border-[var(--a-text-3)]" />
        </label>
        <label className="flex items-center gap-1 text-[11px] text-[var(--a-text-3)]">
          do
          <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="rounded-[8px] border border-[var(--a-line)] bg-[var(--a-surface-2)] px-2 py-1 text-[12px] text-[var(--a-text)] outline-none focus:border-[var(--a-text-3)]" />
        </label>
        {(from || to) && periodSummary && (
          <span className="ml-auto rounded-full bg-[var(--a-good-bg)] px-3 py-1 text-[12px] font-semibold text-[var(--a-good)]">
            📅 {periodSummary.count} narudžbi · {eur(periodSummary.promet)} prometa
          </span>
        )}
      </div>

      <div className="a-sub mb-3 flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2">
        <span className="text-[11px] font-bold uppercase tracking-wide text-[var(--a-text-3)]">Status</span>
        {TABS.map((tb) => (
          <button
            key={tb.value}
            type="button"
            onClick={() => setStatus(tb.value)}
            className={`rounded-full px-3 py-1.5 text-xs font-semibold transition ${status === tb.value ? "bg-[var(--a-text)] text-[var(--a-card)]" : "border border-[var(--a-line)] bg-[var(--a-card)] text-[var(--a-text-2)] hover:bg-[var(--a-surface-2)]"}`}
          >
            {tb.label}
          </button>
        ))}
      </div>

      {/* Sažetak razloga otkazivanja — vidi se samo na filteru "Otkazano". */}
      {status === "cancelled" && cancelReasons.length > 0 && (
        <div className="a-sub mb-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 px-3 py-2">
          <span className="text-[11px] font-bold uppercase tracking-wide text-[var(--a-text-3)]">Razlozi</span>
          {cancelReasons.map((r) => (
            <span key={r.reason} className="text-[12px] text-[var(--a-text)]">
              {r.reason} <b className="text-[var(--a-bad)]">{r.count}×</b>
            </span>
          ))}
        </div>
      )}

      {/* Mobitel: gumb koji otvara/zatvara napredne filtere (na desktopu su uvijek vidljivi). */}
      {(() => {
        const activeCount = [shipper, cashF, courierF, deliveryF].filter(Boolean).length;
        return (
          <button
            type="button"
            onClick={() => setFiltersOpen((o) => !o)}
            className="mb-2 flex w-full items-center justify-between rounded-[12px] border border-[var(--a-line)] px-3 py-2 text-xs font-semibold text-[var(--a-text-2)] lg:hidden"
          >
            <span className="flex items-center gap-2">
              🔎 Filteri
              {activeCount > 0 && (
                <span className="rounded-full bg-[var(--a-text)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--a-card)]">{activeCount}</span>
              )}
            </span>
            <span className="text-[var(--a-text-3)]">{filtersOpen ? "▲ sakrij" : "▼ prikaži"}</span>
          </button>
        );
      })()}

      {/* Odvojeno po pošiljatelju i po naplati — za organizirano praćenje */}
      <div className={`a-sub mb-3 ${filtersOpen ? "flex" : "hidden"} flex-wrap items-center gap-x-5 gap-y-2 px-3 py-2 lg:flex`}>
        <FilterGroup label="Poslao" value={shipper} onChange={setShipper}
          options={[{ v: "", l: "Svi" }, { v: "igor", l: "Igor" }, { v: "ivica", l: "Ivica" }]} />
        <FilterDivider />
        <FilterGroup label="Naplata" value={cashF} onChange={setCashF}
          options={[{ v: "", l: "Sve" }, { v: "collected", l: "💰 Prikupljeno" }, { v: "pending", l: "⏳ Nije prikupljeno" }]} />
        <FilterDivider />
        <FilterGroup label="Kurir" value={courierF} onChange={setCourierF}
          options={[{ v: "", l: "Svi" }, { v: "gls", l: "🚚 GLS" }, { v: "hp", l: "🚚 HP" }, { v: "osobno", l: "🤝 Osobno" }]} />
        <FilterDivider />
        <FilterGroup label="Dostava" value={deliveryF} onChange={setDeliveryF}
          options={[{ v: "", l: "Sve" }, { v: "delivered", l: "✅ Dostavljeno" }, { v: "returned", l: "↩ Vraćeno" }, { v: "transit", l: "🚚 Na dostavi" }, { v: "prep", l: "📦 U pripremi" }]} />
        {(shipper || cashF || courierF || deliveryF) && (
          <button
            type="button"
            onClick={() => { setShipper(""); setCashF(""); setCourierF(""); setDeliveryF(""); }}
            className="ml-auto text-[11px] font-semibold text-[var(--a-text-3)] underline decoration-dotted hover:text-[var(--a-text)]"
          >
            ↺ Poništi
          </button>
        )}
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Traži po imenu, broju mobitela ili adresi…"
          className="a-input min-w-[180px] flex-1 px-3.5 py-2.5 text-sm"
        />
        <select
          value={sort}
          onChange={(e) => setSort(e.target.value)}
          className="shrink-0 rounded-[12px] border border-[var(--a-line)] bg-[var(--a-surface-2)] px-3 py-2.5 text-sm text-[var(--a-text)] outline-none focus:border-slate-400"
        >
          <option value="">Zadano (za slanje prvo)</option>
          <option value="new">Najnovije prvo</option>
          <option value="old">Najstarije prvo</option>
        </select>
        <span className="shrink-0 text-xs text-[var(--a-text-3)]">{total} narudžbi · {komLabel(filteredItems.dresovi, filteredItems.kompleti)}</span>
      </div>

      {/* Skupne akcije — pojave se kad je nešto označeno */}
      {selected.size > 0 && (
        <div className="sticky top-[100px] z-30 mb-3 flex flex-wrap items-center gap-2 rounded-[12px] border border-[var(--a-line)] bg-[var(--a-text)] px-3 py-2 text-[var(--a-card)] shadow-lg lg:top-4">
          <span className="text-sm font-semibold">{selected.size} označeno</span>
          <span className="text-[var(--a-card)]/40">·</span>
          <span className="text-xs text-[var(--a-card)]/70">Označi poslano:</span>
          <button type="button" disabled={bulkBusy} onClick={() => bulk("ship", "ivica")} className="rounded-[10px] bg-[var(--a-card)]/10 px-2.5 py-1 text-xs font-semibold hover:bg-[var(--a-card)]/20 disabled:opacity-50">📦 Pošalji</button>
          <span className="text-[var(--a-card)]/40">·</span>
          <button type="button" disabled={bulkBusy} onClick={() => bulk("collect")} className="a-btn-sm a-btn-ok px-2.5 py-1 text-xs">💰 Naplaćeno</button>
          <button type="button" onClick={() => setSelected(new Set())} className="ml-auto rounded-[10px] px-2 py-1 text-xs text-[var(--a-card)]/60 hover:text-[var(--a-card)]">Odznači</button>
        </div>
      )}

      {orders.length === 0 ? (
        <div className="py-8 text-center text-sm text-[var(--a-text-3)]">{loading ? "Učitavam…" : "Nema rezultata."}</div>
      ) : (
        <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
          {orders.map((o) => {
            const st = STATUS[o.status] || { label: o.status, cls: "bg-[var(--a-surface-2)] text-[var(--a-text-2)]" };
            const isBusy = busy === o.id;
            // Statusna traka u boji (lijevi rub): čeka=amber, poslano=plavo, prikupljeno=zeleno, vraćeno/otkazano=crveno.
            const stripe = o.status === "returned" || o.status === "cancelled" ? "var(--a-bad)"
              : o.cashCollected ? "var(--a-good)"
              : (o.status === "shipped" || o.status === "done") ? "var(--a-info)"
              : "var(--a-warn)";
            return (
              <div key={o.id} style={{ borderLeftWidth: "5px", borderLeftColor: stripe }} className={`a-row flex min-w-0 flex-col p-3 ${selected.has(o.id) ? "!border-black/20 !bg-[var(--a-surface-2)]" : ""}`}>
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 flex-1 items-start gap-2">
                    <input
                      type="checkbox"
                      checked={selected.has(o.id)}
                      onChange={() => toggleSel(o.id)}
                      className="mt-1 h-4 w-4 shrink-0 cursor-pointer accent-[#1d1d1f]"
                      title="Označi za skupnu akciju"
                    />
                    <div className="min-w-0 flex-1">
                    <div className="flex items-start gap-2">
                    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
                      {phoneKey(o.phone) ? (
                        <a href={`/admin/kupci/${phoneKey(o.phone)}`} className="font-semibold text-[var(--a-text)] underline decoration-slate-300 underline-offset-2 hover:decoration-slate-500" title="Otvori profil kupca">{o.customerName}</a>
                      ) : (
                        <span className="font-semibold text-[var(--a-text)]">{o.customerName}</span>
                      )}
                      <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${st.cls}`}>{st.label}</span>
                      {o.registered && (
                        <span className="rounded bg-[var(--a-info-bg)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--a-info)]" title="Kupac je bio prijavljen (registriran) pri narudžbi">★ Registriran</span>
                      )}
                      {o.status === "cancelled" && o.cancelReason && (
                        <span className="rounded bg-[var(--a-bad-bg)] px-1.5 py-0.5 text-[10px] text-[var(--a-bad)]" title="Razlog otkazivanja">↳ {o.cancelReason}</span>
                      )}
                      {o.promoCode && (
                        <span
                          title="Osvojena nagrada na igrici — besplatna dostava (bez +7 €)"
                          className="rounded bg-[var(--a-warn-bg)] px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-[var(--a-warn)]"
                        >
                          🎁 {o.promoCode} · bespl. dostava
                        </span>
                      )}
                      {o.shippedBy && o.courier !== "osobno" && <span className="text-[10px] text-[var(--a-text-3)]">({o.shippedBy})</span>}
                      {o.courier === "osobno" && (o.status === "shipped" || o.status === "done") && (
                        <span title="Predano osobno — novac preuzet na ruke (bez dostave)" className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-emerald-700">
                          🤝 Osobno · {o.shippedBy === "ivica" ? "Ivica" : "Igor"}
                        </span>
                      )}
                      {o.courier !== "osobno" && (o.status === "shipped" || o.status === "done") && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => act(o.id, "courier", { courier: o.courier === "hp" ? "gls" : "hp" })}
                          title="Klikni za prebacivanje kurira (GLS ↔ HP)"
                          className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide transition disabled:opacity-40 ${
                            o.courier === "hp" ? "bg-blue-100 text-blue-700 hover:bg-blue-200" : "bg-orange-100 text-orange-700 hover:bg-orange-200"
                          }`}
                        >
                          🚚 {o.courier === "hp" ? "HP" : "GLS"}
                        </button>
                      )}
                      {o.pin && (
                        <button
                          type="button"
                          onClick={() => navigator.clipboard?.writeText(o.pin || "").catch(() => {})}
                          title="GLS paketomat PIN (auto-uvezen iz paket.hr) — klikni za kopiranje"
                          className="rounded-md bg-lime-300 px-2 py-0.5 text-sm font-black tracking-wider text-black shadow-sm transition hover:bg-lime-400"
                        >
                          🔑 {o.pin}
                        </button>
                      )}
                      {o.deliveryStatus && !o.cashCollected && (o.status === "shipped" || o.status === "done") && (
                        <span
                          title="Status dostave (auto-provjera) — samo za nenaplaćene"
                          className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide ${
                            o.deliveryStatus === "delivered" ? "bg-emerald-100 text-emerald-700"
                              : o.deliveryStatus === "returned" ? "bg-red-100 text-red-700"
                              : o.deliveryStatus === "transit" ? "bg-sky-100 text-sky-700"
                              : "bg-slate-100 text-slate-600"
                          }`}
                        >
                          {o.deliveryStatus === "delivered" ? "✅ Dostavljeno" : o.deliveryStatus === "returned" ? "↩ Vraćeno (kurir)" : o.deliveryStatus === "transit" ? "🚚 Na dostavi" : "📦 U pripremi"}
                        </span>
                      )}
                      {o.risk && o.risk.failed >= (o.risk.min ?? 1) && o.risk.failed > 0 && (
                        <span
                          title={`Ovaj broj je ranije ${o.risk.failed}× vratio pošiljku (odbio pouzeće)${o.risk.collected > 0 ? `, a ${o.risk.collected}× uredno preuzeo` : ""}. Provjeri prije slanja.`}
                          className="rounded bg-red-100 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-red-700"
                        >
                          ⚠️ Rizičan · {o.risk.failed}× odbio{o.risk.collected > 0 ? ` · ${o.risk.collected}× ok` : ""}
                        </span>
                      )}
                    </div>
                    <div className="shrink-0 text-right">
                      <div className="text-[18px] font-extrabold leading-none tracking-tight text-[var(--a-text)] sm:text-[19px]">{eur(o.total)}</div>
                      <div className="mt-1 text-[11px] text-[var(--a-text-3)]">{o.itemCount} kom</div>
                    </div>
                    </div>
                    {o.mergeWith && o.mergeWith.length > 0 && (
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5 rounded-[10px] bg-amber-50 px-2.5 py-1.5 text-[12px] text-amber-800">
                        <span className="font-semibold">🔗 Isti kupac ima još {o.mergeWith.length === 1 ? "jednu neposlanu narudžbu" : `${o.mergeWith.length} neposlane narudžbe`}:</span>
                        {o.mergeWith.map((m) => (
                          <button key={m.id} type="button" disabled={isBusy} onClick={() => mergeOrders(o.id, m.id, m.reference)}
                            className="rounded-[8px] bg-amber-500 px-2.5 py-1 text-[12px] font-bold text-white disabled:opacity-50">
                            Spoji s {m.reference}
                          </button>
                        ))}
                      </div>
                    )}
                    <div className="mt-0.5 text-xs text-[var(--a-text-2)]">
                      {o.date} · <CopyPhone phone={o.phone} />
                      {o.address ? (
                        <>
                          {" · "}{o.address}{" "}
                          <a
                            href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(o.address)}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="whitespace-nowrap font-medium text-emerald-600 hover:underline"
                          >
                            📍 Karta
                          </a>
                        </>
                      ) : null}
                    </div>
                    {o.email ? (
                      <div className="mt-0.5 truncate text-xs text-[var(--a-text-2)]">
                        ✉️ <a href={`mailto:${o.email}`} className="font-medium text-[var(--a-text-2)] hover:text-[var(--a-text)] hover:underline">{o.email}</a>
                      </div>
                    ) : null}
                    {o.ip ? (
                      <div className="mt-0.5 hidden text-xs text-[var(--a-text-3)] sm:block">
                        🌐 IP:{" "}
                        <a
                          href={`https://ipinfo.io/${encodeURIComponent(o.ip)}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="font-mono hover:text-[var(--a-text)] hover:underline"
                          title="Provjeri odakle je IP"
                        >
                          {o.ip}
                        </a>
                        {o.ipInfo ? <span className="text-[var(--a-text-2)]"> · {o.ipInfo}</span> : null}
                      </div>
                    ) : null}
                    <div className="mt-0.5 font-mono text-[11px] text-[var(--a-text-3)]">#{o.reference}</div>
                    {o.items.length > 0 && (
                      <ul className="mt-2 space-y-1.5 rounded-[10px] border border-[var(--a-line)] bg-[var(--a-surface-2)] p-2.5">
                        {o.items.map((it, idx) => (
                          <li key={idx}>
                            <button
                              type="button"
                              onClick={() => it.image && setLightbox({ image: it.image, label: it.label, scene: it.scene })}
                              disabled={!it.image}
                              title={it.image ? "Klikni za veću sliku" : undefined}
                              className="flex w-full items-center gap-2.5 rounded-md text-left text-[13px] text-[var(--a-text)] transition-colors enabled:hover:bg-[var(--a-card)] disabled:cursor-default"
                            >
                              {it.image && !/mystery/i.test(it.label) ? <ItemScene src={it.image} scene={it.scene} /> : <ItemThumb src={null} klub={it.label} />}
                              <span className="min-w-0 flex-1">
                                {it.quantity > 1 ? <span className="font-semibold">{it.quantity}× </span> : null}
                                <span className="font-medium">{it.scene?.base ? [it.klub, it.scene.base].filter(Boolean).join(" — ") : it.label}</span>
                                {it.size ? <span className="text-[var(--a-text-2)]"> · vel. {it.size}</span> : null}
                                {it.scene?.kid ? <span className="ml-1.5 rounded bg-sky-500/15 px-1.5 py-0.5 text-[11px] font-semibold text-sky-600 dark:text-sky-300">DJEČJI + hlačice</span> : null}
                                {it.scene?.lopta ? <span className="mt-0.5 block text-[12px] font-semibold text-[var(--a-text)]">⚽ Lopta: {it.scene.lopta.label}</span> : null}
                                {it.scene?.kapa ? <span className="block text-[12px] font-semibold text-[var(--a-text)]">🧢 Kapa: {it.scene.kapa.label}</span> : null}
                                {it.scene?.figura ? <span className="block text-[12px] font-semibold text-[var(--a-text)]">🎁 Figura: {it.scene.figura.label}</span> : null}
                              </span>
                              {it.image ? <span className="shrink-0 text-[12px] text-[var(--a-text-3)]">🔍</span> : null}
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                    {o.note ? <OrderNote note={o.note} /> : null}
                    </div>
                  </div>
                </div>

                <div className="order-actions mt-auto grid grid-cols-4 gap-1.5 border-t border-[var(--a-line)] pt-3 sm:flex sm:flex-wrap sm:gap-2">
                  {(o.status === "shipped" || o.status === "done") ? (
                    <button type="button" disabled={isBusy || (o.courier === "osobno" && !canCash)}
                      onClick={() => {
                        if (o.courier === "osobno" && !confirm("Poništiti osobnu predaju? Narudžba se vraća u nove, makne se naplata i vrati dostava.")) return;
                        act(o.id, "ship", { shipped: false });
                      }}
                      title={o.courier === "osobno" ? "Predano osobno — klikni da poništiš" : "Poslano — klikni da vratiš u nove"}
                      className="a-btn-sm a-btn-ok px-3 py-2 text-[12px] min-h-[40px]">{o.courier === "osobno" ? "✓ Predano" : "✓ Poslano"}</button>
                  ) : (o.status !== "returned" && o.status !== "cancelled") ? (
                    <>
                      <button type="button" disabled={isBusy} onClick={() => act(o.id, "ship", { shipped: true, by: "ivica" })}
                        className="rounded-[10px] px-3 py-2 text-[12px] min-h-[40px] font-semibold bg-[var(--a-good)] text-white transition hover:opacity-90 disabled:opacity-50">📦 Pošalji</button>
                      {canCash && <button type="button" disabled={isBusy} onClick={() => setPersonalOpen((c) => (c === o.id ? null : o.id))}
                        title="Predali smo osobno i preuzeli gotovinu (kupac plaća samo robu, bez dostave)"
                        className={`rounded-[10px] px-3 py-2 text-[12px] min-h-[40px] font-semibold transition disabled:opacity-50 ${personalOpen === o.id ? "bg-emerald-600 text-white" : "bg-emerald-100 text-emerald-800 hover:bg-emerald-200"}`}>🤝 Osobno</button>}
                    </>
                  ) : null}
                  {(o.status === "shipped" || o.status === "done") && o.courier !== "osobno" && (
                    <button type="button" disabled={isBusy} onClick={() => act(o.id, "collect", { collected: !o.cashCollected })}
                      title={o.cashCollected ? "Novci prikupljeni — klikni da poništiš" : "Označi da su novci (pouzeće) prikupljeni"}
                      className={`rounded-[10px] px-3 py-2 text-[12px] min-h-[40px] font-semibold transition disabled:opacity-50 ${o.cashCollected ? "bg-[var(--a-good)] text-white hover:opacity-90" : "bg-[var(--a-good-bg)] text-[var(--a-good)] hover:opacity-90"}`}>
                      {o.cashCollected ? "💰 Naplaćeno ✓" : "💰 Naplata?"}
                    </button>
                  )}
                  {waLink(o.phone) && (
                    <a href={waLink(o.phone)!} target="_blank" rel="noopener noreferrer"
                      className="a-btn-sm a-btn-ok px-3 py-2 text-[12px] min-h-[40px]">💬 WhatsApp</a>
                  )}
                  {o.status !== "returned" && o.status !== "cancelled" && o.courier !== "osobno" && (
                    <a href={buildPaketHref(o)} target="_blank" rel="noopener noreferrer"
                      title="Otvori paket.hr s popunjenim podacima (treba Tampermonkey skript)"
                      className="a-btn-sm px-3 py-2 text-[12px] min-h-[40px] font-semibold"
                      style={{ background: "var(--a-info-bg)", color: "var(--a-info)" }}>🚚 paket.hr</a>
                  )}
                  {o.status === "returned" ? (isOwner &&
                    <button type="button" disabled={isBusy} onClick={() => act(o.id, "return", { returned: false })}
                      title="Poništi povrat — vrati narudžbu natrag u aktivne (vraća i kupčevu potrošnju)"
                      className="a-btn-sm a-btn-ok px-3 py-2 text-[12px] min-h-[40px] font-semibold">↩️ Vrati u narudžbe</button>
                  ) : o.status === "cancelled" ? (
                    <button type="button" disabled={isBusy} onClick={() => act(o.id, "cancel", { cancelled: false })}
                      title="Poništi otkazivanje — vrati narudžbu natrag u aktivne"
                      className="a-btn-sm a-btn-ok px-3 py-2 text-[12px] min-h-[40px] font-semibold">↩️ Vrati u narudžbe</button>
                  ) : (
                    <>
                      {isOwner && <button type="button" disabled={isBusy} onClick={() => act(o.id, "return", { returned: true })}
                        className="a-btn-sm a-btn-danger px-3 py-2 text-[12px] min-h-[40px]">↩ Vraćeno</button>}
                      <button type="button" disabled={isBusy} onClick={() => setCancelling((c) => (c === o.id ? null : o.id))}
                        className="a-btn-sm px-3 py-2 text-[12px] min-h-[40px]">✕ Otkazano</button>
                    </>
                  )}
                  <button type="button" onClick={() => { const open = editing === o.id || editingContact === o.id; setEditing(open ? null : o.id); setEditingContact(open ? null : o.id); }}
                    className="a-btn-sm px-3 py-2 text-[12px] min-h-[40px]">✏️ Uredi</button>
                  {o.address && (
                    <button type="button" onClick={() => setGlsOpen((e) => (e === o.id ? null : o.id))}
                      title="Podaci primatelja složeni za GLS formu — kopiraj bez prepisivanja"
                      className="a-btn-sm px-3 py-2 text-[12px] min-h-[40px]">📋 {glsOpen === o.id ? "Sakrij formu" : "Forma"}</button>
                  )}
                </div>

                {canCash && personalOpen === o.id && o.status !== "shipped" && o.status !== "done" && (
                  <div className="mt-2 rounded-[12px] border border-emerald-300 bg-emerald-50 p-3 dark:bg-emerald-950/30">
                    <div className="text-[13px] font-semibold text-[var(--a-text)]">{osobnoBy ? `🤝 Osobno dostavljeno — novac ide pod ${osobnoBy === "igor" ? "Igora" : "Ivicu"}` : "🤝 Osobno dostavljeno — tko je preuzeo novac?"}</div>
                    <div className="mt-0.5 text-[12px] text-[var(--a-text-2)]">
                      Kupac plaća samo robu: <b>{eur(o.total)}</b> (bez dostave). Narudžba odmah postaje predana i naplaćena.
                    </div>
                    <div className="mt-2 grid grid-cols-3 gap-2">
                      {(osobnoBy ? [osobnoBy] : (["igor", "ivica"] as const)).map((who) => (
                        <button key={who} type="button" disabled={isBusy}
                          onClick={() => { setPersonalOpen(null); act(o.id, "ship", { shipped: true, courier: "osobno", by: who }); }}
                          className="min-h-[44px] rounded-[10px] bg-emerald-600 px-3 text-[14px] font-bold text-white transition hover:bg-emerald-700 disabled:opacity-50">
                          {osobnoBy ? "✓ Potvrdi" : who === "igor" ? "Igor" : "Ivica"}
                        </button>
                      ))}
                      <button type="button" onClick={() => setPersonalOpen(null)} className="a-btn-sm min-h-[44px] px-3 text-[13px]">Odustani</button>
                    </div>
                  </div>
                )}

                {glsOpen === o.id && <GlsCopyPanel order={o} />}

                {cancelling === o.id && (
                  <CancelPicker
                    onClose={() => setCancelling(null)}
                    onPick={(reason) => { setCancelling(null); act(o.id, "cancel", { cancelled: true, reason }); }}
                  />
                )}

                {editing === o.id && (
                  <ItemsEditor orderId={o.id} items={o.items} onSaved={() => { setEditing(null); fetchPage(q, 1, false); }} />
                )}

                {editingContact === o.id && (
                  <ContactEditor orderId={o.id} initial={{ customerName: o.customerName, phone: o.phone, address: o.address }} onSaved={() => { setEditingContact(null); fetchPage(q, 1, false); }} />
                )}

                {o.courier !== "osobno" && o.courier !== "hp" && o.tracking && (o.status === "shipped" || o.status === "done") && !o.cashCollected && (
                  <DeliveryTimeline key={`${o.id}-${o.tracking}`} id={o.id} initial={o.deliveryInfo ?? null} />
                )}
                {o.courier !== "osobno" && <TrackingRow id={o.id} initial={o.tracking} courier={o.courier} />}
              </div>
            );
          })}
        </div>
      )}

      {/* infinite-scroll sentinel */}
      <div ref={sentinel} className="h-8" />
      {loading && orders.length > 0 && <div className="py-3 text-center text-xs text-[var(--a-text-3)]">Učitavam još…</div>}
      {page >= pages && orders.length > 0 && <div className="py-3 text-center text-xs text-[#c7c7cc]">— kraj popisa —</div>}

      {/* Lightbox: povećana slika proizvoda (klik na stavku narudžbe) */}
      {lightbox && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => setLightbox(null)}
          className="fixed inset-0 z-[200] flex items-center justify-center bg-black/75 px-3"
        >
          <div className="relative w-full max-w-[720px]">
            <div className="mb-2 flex items-center justify-between gap-3">
              <div className="min-w-0 text-[13px] font-semibold leading-tight text-white">{lightbox.label}</div>
              <button type="button" aria-label="Zatvori" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/20 text-lg font-bold text-white">✕</button>
            </div>
            <ItemScene src={lightbox.image} scene={lightbox.scene} big />
            <div className="mt-2 text-center text-[11px] text-white/60">Dodirni bilo gdje za zatvaranje</div>
          </div>
        </div>
      )}
    </div>
  );
}
