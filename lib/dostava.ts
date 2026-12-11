/** Igor 11.12.2026: u Zagrebu dostavljamo unutar 24 sata; ostatak Hrvatske 2–5 radnih dana.
 *  Jedino mjesto za ovaj tekst — kad se rok promijeni, mijenja se samo ovdje. */
export const ZAGREB_24H = "Zagreb: dostava unutar 24 sata";
export const ZAGREB_24H_EN = "Zagreb: delivery within 24 hours";

export const zagrebDostava = (en: boolean) => (en ? ZAGREB_24H_EN : ZAGREB_24H);
