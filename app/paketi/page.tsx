import Link from "next/link";

import { Breadcrumbs } from "@/components/site/breadcrumbs";
import { CatalogBrowser } from "@/components/site/catalog-browser";
import { ProductCard } from "@/components/site/product-card";
import { forCards, getPaketProducts } from "@/lib/data/product-overrides";
import { NOVI_DIZAJN } from "@/lib/novi-dizajn";
import { PAKET_CONTENTS, PAKET_KIT_PRICE_EUR, PAKET_PRICE_EUR } from "@/lib/paket";
import { buildBreadcrumbSchema, buildItemListSchema, buildMetadata } from "@/lib/seo";

// Poklon paketi (Igor 9.12.2026): set igračaka po igraču — 25 € bez dresa ili 45 € s
// dječjim dresom i hlačicama. Po uzoru na /trenirke (novi dizajn: tamni katalog).
export const metadata = buildMetadata({
  title: "Poklon paketi — set igračaka po igraču",
  description: `Poklon paket za male navijače: lopta, figura, privjesci, nogometne karte i iznenađenja. ${PAKET_PRICE_EUR} € ili ${PAKET_KIT_PRICE_EUR} € s dječjim dresom i hlačicama. Plaćanje pouzećem.`,
  path: "/paketi",
  keywords: ["poklon paket", "poklon za dijete nogomet", "nogometni poklon", "messi poklon", "ronaldo poklon", "poklon paket s dresom", "nogometne igračke"]
});

const INTRO = `Set igračaka po igraču — ${PAKET_CONTENTS}. ${PAKET_PRICE_EUR} € bez dresa ili ${PAKET_KIT_PRICE_EUR} € s dječjim dresom i hlačicama.`;

export default async function PaketiPage() {
  const products = await getPaketProducts();

  const breadcrumbSchema = buildBreadcrumbSchema([
    { name: "Početna", path: "/" },
    { name: "Poklon paketi", path: "/paketi" }
  ]);
  const itemListSchema = buildItemListSchema("Poklon paketi", "/paketi", products);

  const empty = (
    <>
      <h2 className="mt-8 font-heading text-2xl uppercase">Uskoro</h2>
      <p className="mt-2 max-w-md text-sm leading-6 opacity-60">Poklon paketi stižu uskoro. U međuvremenu pogledaj dresove.</p>
    </>
  );

  if (NOVI_DIZAJN) {
    return (
      <section className="bg-[#0a0a0a] py-6 sm:py-8 lg:py-10">
        <div className="mx-auto w-full max-w-[1620px] px-3 sm:px-6 lg:px-10">
          <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbSchema) }} />
          {products.length > 0 ? <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(itemListSchema) }} /> : null}
          <Breadcrumbs items={[{ label: "Početna", href: "/" }, { label: "Poklon paketi" }]} />
          {products.length > 0 ? (
            // apparel: filter po klubu; filter veličine se sam skriva (paketi nemaju slovnih veličina)
            <CatalogBrowser
              filterSet="apparel"
              countKind="items"
              products={forCards(products)}
              headingLabel="Poklon za male navijače"
              headingTitle="Poklon paketi"
              headingDesc={INTRO}
            />
          ) : (
            <div className="border-b border-white/10 pb-10 text-white">
              <h1 className="font-heading text-[clamp(2.6rem,9vw,5rem)] uppercase leading-[0.9]">Poklon paketi</h1>
              {empty}
              <Link href="/dresovi" className="mt-6 inline-flex min-h-[48px] items-center bg-[#e8ff3c] px-7 font-heading text-lg uppercase tracking-[0.1em] text-black">
                Pogledaj dresove
              </Link>
            </div>
          )}
          <PaketiSeo />
        </div>
      </section>
    );
  }

  // Stari dizajn (bez zastavice): jednostavna mreža kartica.
  return (
    <section className="bg-white text-slate-900">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbSchema) }} />
      <div className="mx-auto w-full max-w-[1620px] px-3 py-8 sm:px-6 lg:px-10">
        <Breadcrumbs items={[{ label: "Početna", href: "/" }, { label: "Poklon paketi" }]} />
        <h1 className="mt-4 font-heading text-[clamp(2.6rem,9vw,5rem)] uppercase leading-[0.9]">Poklon paketi</h1>
        <p className="mt-4 max-w-xl text-sm leading-6 text-slate-500 sm:text-base">{INTRO}</p>
        {products.length > 0 ? (
          <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4 xl:grid-cols-5">
            {forCards(products).map((p, i) => (
              <ProductCard key={p.slug} product={p} priority={i < 5} />
            ))}
          </div>
        ) : (
          empty
        )}
      </div>
    </section>
  );
}

// SEO tekst (tamni, kao na /trenirke u novom dizajnu).
function PaketiSeo() {
  return (
    <div className="mx-auto mt-14 max-w-3xl border-t border-white/10 pt-10">
      <h2 className="font-heading text-2xl uppercase leading-none text-white sm:text-3xl">Poklon paket za male navijače</h2>
      <div className="mt-5 space-y-4 text-sm leading-7 text-white/60 sm:text-[15px]">
        <p>
          Svaki poklon paket posvećen je jednom igraču. U njemu su <strong className="text-white">{PAKET_CONTENTS}</strong>. Paket
          bez dresa stoji <strong className="text-white">{PAKET_PRICE_EUR} €</strong> i nema odabira veličine.
        </p>
        <p>
          Paket s dresom stoji <strong className="text-white">{PAKET_KIT_PRICE_EUR} €</strong> i uz igračke uključuje dječji dres i
          hlačice istog igrača. Veličinu biraš po visini djeteta (104–176 cm).
        </p>
        <h3 className="pt-2 font-heading text-lg uppercase tracking-[0.04em] text-white">Dostava i plaćanje</h3>
        <p>
          U Zagrebu dostavljamo <strong className="text-white">unutar 24 sata</strong>. U ostatak Hrvatske šaljemo GLS kurirskom službom na svaku adresu, rok je 2–5 radnih dana. Plaćaš{" "}
          <strong className="text-white">pouzećem</strong>, tek kad ti paket stigne na vrata. Osim paketa nudimo i{" "}
          <Link href="/dresovi" className="font-semibold text-[#e8ff3c] hover:underline">nogometne dresove</Link> te{" "}
          <Link href="/trenirke" className="font-semibold text-[#e8ff3c] hover:underline">trenirke</Link>.
        </p>
      </div>
    </div>
  );
}
