import { Wordmark } from "@/components/clean-demo/d/d-chrome";

/* Božićna traka je zamijenjena trakom s obaviješću (e-obavijest.tsx, Igor 11.12.2026.). */

/** Kapica na "D" — ista slika i isti položaj (em) kao živi SantaHat, ali mirna (bez njihanja). */
function XmasHat() {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src="/bozic/kapica-sm.webp"
      alt=""
      aria-hidden
      width={64}
      height={52}
      decoding="async"
      className="pointer-events-none absolute select-none"
      style={{ width: "0.67em", height: "auto", left: "-0.068em", top: "-0.346em", transform: "rotate(-11deg)", transformOrigin: "40% 88%", filter: "drop-shadow(0 2px 3px rgba(0,0,0,.45))" }}
    />
  );
}

/** Znak zaglavlja; s uključenom temom dobije kapicu na "D". */
export function XWordmark({ size }: { size: number }) {
  // Igor 19.11.: kapica maknuta s loga (traka ostaje)
  return <Wordmark size={size} />;
}
