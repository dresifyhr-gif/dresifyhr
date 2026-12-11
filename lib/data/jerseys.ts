import { repairText } from "@/lib/utils";
import { PAKET_CONTENTS, isPaketWithKit, isSizelessPaket } from "@/lib/paket";

export type Jersey = {
  id: number;
  slug: string;
  klub: string;
  igrac: string;
  liga: string;
  retro: boolean;
  vel: string;
  price?: number;
  badge?: "bestseller" | "novo";
  // Ručno odabran u adminu za sekciju "Najprodavaniji dresovi" na naslovnici.
  featured?: boolean;
  outOfStock?: "adults" | "kids" | "all";
  // Specific sizes that are sold out (e.g. ["XL","XXL"] or kids ["104","116"]).
  soldOutSizes?: string[];
  // Ručno postavljena lista veličina (admin) — ako postoji, zamjenjuje zadanu po kategoriji.
  customSizes?: string[];
  // Admin-uređeni opis (paragrafi odvojeni \n); ako postoji, koristi se umjesto auto-opisa.
  descriptionOverride?: string;
  // Slike za custom dresove (dodane iz admina); ako postoje, koriste se umjesto statičke galerije.
  images?: { src: string; altLabel?: string }[];
  // Označava dres dodan kroz admin (nije u kodu).
  isCustom?: boolean;
  // Ocjena (zvjezdice) — samo za dresove koji su se prodali.
  rating?: { value: number; count: number };
  hidden?: boolean; // sakriven u adminu → noindex na /dres/<slug>/
  // Kategorija: "dres" (default) ili "streetwear". Streetwear ide na svoju stranicu.
  category?: string;
  // Ručno postavljena količina (stanje) iz admina; prazno = automatska.
  stock?: number;
  // Količina po veličini iz admina (npr. { S: 3, M: 5, L: 0 }); 0 = rasprodana veličina.
  sizeStock?: Record<string, number>;
  toysStock?: number | null; // paket s dresom: broj setova igračaka (vodi se na paketu bez dresa, i kad je skriven)
};

// Puni statični katalog (uključuje i proizvode koji su preusmjereni). Za izlistavanje
// koristi `jerseys` ispod — on izbacuje REDIRECTED_PRODUCT_SLUGS.
const allJerseys: Jersey[] = [
  { id: 1, slug: "francuska-zidane-sp1998", klub: "Francuska", igrac: "Zidane nr10", liga: "Reprezentacija", retro: true, vel: "Djeca: 104-176 · Odrasli: S-XXL" },
  { id: 11, slug: "barcelona-yamal-rozo", klub: "FC Barcelona", igrac: "Yamal nr10 — rozo/plavi", liga: "La Liga", retro: false, vel: "Djeca: 104-176 · Odrasli: S-XXL" },
  { id: 22, slug: "santos-neymar-bijeli", klub: "Santos", igrac: "Neymar Jr. nr10 — bijeli", liga: "Brazil", retro: false, vel: "Djeca: 104-176 · Odrasli: S-XXL" },
  { id: 23, slug: "barcelona-yamal-sareni", klub: "FC Barcelona", igrac: "Yamal nr11 — šareni", liga: "La Liga", retro: false, vel: "Djeca: 104-176 · Odrasli: S-XXL" },
  { id: 25, slug: "barcelona-neymar-retro-qatar", klub: "FC Barcelona", igrac: "Neymar Jr. nr11 — retro Qatar", liga: "La Liga", retro: true, vel: "Djeca: 104-176 · Odrasli: S-XXL" },
  { id: 26, slug: "barcelona-yamal-domaci", klub: "FC Barcelona", igrac: "Yamal nr10 — domaći", liga: "La Liga", retro: false, vel: "Djeca: 104-176 · Odrasli: S-XXL" },
  { id: 27, slug: "chelsea-palmer", klub: "Chelsea", igrac: "Palmer nr10 — bijeli", liga: "Premier Liga", retro: false, vel: "Djeca: 104-176 · Odrasli: S-XXL" },
  { id: 34, slug: "manutd-ronaldo-crveni-ucl", klub: "Manchester United", igrac: "Ronaldo nr7 — crveni UCL", liga: "Premier Liga", retro: true, vel: "Djeca: 104-176 · Odrasli: S-XXL" },
  { id: 36, slug: "barcelona-raphinha", klub: "FC Barcelona", igrac: "Raphinha nr11 — domaći CL", liga: "La Liga", retro: false, vel: "Djeca: 104-176 · Odrasli: S-XXL" },
  { id: 40, slug: "psg-doue-2526", klub: "PSG", igrac: "D.Doué nr14 — 25/26", liga: "Ligue 1", retro: false, vel: "Djeca: 104-176 · Odrasli: S-XXL" },
  { id: 42, slug: "real-ronaldo-balmain", klub: "Real Madrid", igrac: "Ronaldo nr7 — crni Balmain", liga: "La Liga", retro: false, vel: "Djeca: 104-176 · Odrasli: S-XXL" },
  { id: 44, slug: "barcelona-messi-cl-berlin", klub: "FC Barcelona", igrac: "Messi nr10 — CL Berlin 2015", liga: "La Liga", retro: true, vel: "Djeca: 104-176 · Odrasli: S-XXL" },
  { id: 45, slug: "brazil-ronaldinho-zuti-sp", klub: "Brazil", igrac: "Ronaldinho nr11 — žuti SP", liga: "Reprezentacija", retro: true, vel: "Djeca: 104-176 · Odrasli: S-XXL" },
  { id: 47, slug: "real-mbappe-2526", klub: "Real Madrid", igrac: "Mbappé nr10 — 25/26", liga: "La Liga", retro: false, vel: "Djeca: 104-176 · Odrasli: S-XXL" },
  { id: 48, slug: "alnassr-ronaldo-zuti", klub: "Al-Nassr", igrac: "Ronaldo nr7 — žuti KAFD", liga: "Saudi Pro", retro: false, vel: "Djeca: 104-176 · Odrasli: S-XXL", badge: "bestseller" },
  { id: 49, slug: "brazil-kaka-crni", klub: "Brazil", igrac: "Kaka nr8 — crni posebno", liga: "Reprezentacija", retro: false, vel: "Djeca: 104-176 · Odrasli: S-XXL" },
  { id: 51, slug: "barcelona-yamal-crni-rozi", klub: "FC Barcelona", igrac: "Yamal nr10 — crni/rozi", liga: "La Liga", retro: false, vel: "Djeca: 104-176 · Odrasli: S-XXL" },
  { id: 52, slug: "dortmund-adeyemi", klub: "Borussia Dortmund", igrac: "Adeyemi nr27", liga: "Bundesliga", retro: false, vel: "Djeca: 104-176 · Odrasli: S-XXL", badge: "bestseller" },
  { id: 53, slug: "atletico-griezmann", klub: "Atletico Madrid", igrac: "Griezmann nr7", liga: "La Liga", retro: false, vel: "Djeca: 104-176 · Odrasli: S-XXL", badge: "bestseller" },
  { id: 54, slug: "psg-kvaratskhelia", klub: "PSG", igrac: "Kvaratskhelia nr7", liga: "Ligue 1", retro: false, vel: "Djeca: 104-176 · Odrasli: S-XXL" },
  { id: 55, slug: "real-bellingham", klub: "Real Madrid", igrac: "Bellingham nr5", liga: "La Liga", retro: false, vel: "Djeca: 104-176 · Odrasli: S-XXL", badge: "bestseller" },
  { id: 56, slug: "psg-doue-bijeli", klub: "PSG", igrac: "D.Doué nr14 — bijeli", liga: "Ligue 1", retro: false, vel: "Djeca: 104-176 · Odrasli: S-XXL" },
  { id: 57, slug: "bayern-musiala-crveni", klub: "Bayern München", igrac: "Musiala nr42 — crveni", liga: "Bundesliga", retro: false, vel: "Djeca: 104-176 · Odrasli: S-XXL" },
  { id: 58, slug: "intermiami-messi-rozi", klub: "Inter Miami", igrac: "Messi nr10 — rozi", liga: "MLS", retro: false, vel: "Djeca: 104-176 · Odrasli: S-XXL" },
  { id: 60, slug: "milan-modric", klub: "AC Milan", igrac: "Modrić nr14", liga: "Serie A", retro: false, vel: "Djeca: 104-176 · Odrasli: S-XXL", badge: "bestseller" },
  { id: 61, slug: "alnassr-ronaldo-home", klub: "Al-Nassr", igrac: "Ronaldo nr7 — home", liga: "Saudi Pro", retro: false, vel: "Djeca: 104-176 · Odrasli: S-XXL", badge: "novo" },
  { id: 62, slug: "barcelona-yamal-se-plavi", klub: "FC Barcelona", igrac: "Yamal nr10 — plavo/crveni SE", liga: "La Liga", retro: false, vel: "Djeca: 104-176 · Odrasli: S-XXL" },
  { id: 70, slug: "barcelona-raphinha-zeleni", klub: "FC Barcelona", igrac: "Raphinha nr11 — zeleni SE", liga: "La Liga", retro: false, vel: "Djeca: 104-176 · Odrasli: S-XXL" },
  { id: 71, slug: "barcelona-raphinha-crni", klub: "FC Barcelona", igrac: "Raphinha nr11 — crni", liga: "La Liga", retro: false, vel: "Djeca: 104-176 · Odrasli: S-XXL" },
  { id: 72, slug: "bayern-kane-crveni", klub: "Bayern München", igrac: "Kane nr9 — crveni", liga: "Bundesliga", retro: false, vel: "Djeca: 104-176 · Odrasli: S-XXL", badge: "novo" },
  { id: 73, slug: "real-bellingham-narancasti", klub: "Real Madrid", igrac: "Bellingham nr5 — narančasti", liga: "La Liga", retro: false, vel: "Djeca: 104-176 · Odrasli: S-XXL" },
  { id: 74, slug: "bih-bajraktarevic", klub: "BiH", igrac: "Bajraktarević nr10", liga: "Reprezentacija", retro: false, vel: "Djeca: 104-176 · Odrasli: S-XXL", outOfStock: "adults" },
  { id: 75, slug: "bih-dzeko", klub: "BiH", igrac: "Džeko nr9", liga: "Reprezentacija", retro: false, vel: "Djeca: 104-176 · Odrasli: S-XXL", outOfStock: "adults" },
  { id: 76, slug: "brazil-neymar-domaci", klub: "Brazil", igrac: "Neymar nr10 — domaći žuti", liga: "Reprezentacija", retro: false, vel: "Djeca: 104-176 · Odrasli: S-XXL" },
  { id: 77, slug: "brazil-ronaldinho-posebni", klub: "Brazil", igrac: "Ronaldinho — posebno izdanje", liga: "Reprezentacija", retro: true, vel: "Djeca: 104-176 · Odrasli: S-XXL" },
  { id: 78, slug: "brazil-vinitjr", klub: "Brazil", igrac: "Vinícius Jr nr7 — domaći", liga: "Reprezentacija", retro: false, vel: "Djeca: 104-176 · Odrasli: S-XXL" },
  { id: 79, slug: "hrvatska-modric-2026", klub: "Hrvatska", igrac: "Modrić nr10 — 2026", liga: "Reprezentacija", retro: false, vel: "Djeca: 104-176 · Odrasli: S-XXL", badge: "novo", soldOutSizes: ["XL", "XXL"] },
  { id: 80, slug: "barcelona-yamal-plavi", klub: "FC Barcelona", igrac: "Yamal nr10 — plavi", liga: "La Liga", retro: false, vel: "Djeca: 104-176 · Odrasli: S-XXL" },
  { id: 81, slug: "argentina-messi-retro", klub: "Argentina", igrac: "Messi nr10 — retro", liga: "Reprezentacija", retro: true, vel: "Djeca: 104-176 · Odrasli: S-XXL" },
  { id: 82, slug: "intermiami-messi-crni", klub: "Inter Miami", igrac: "Messi nr10 — crni", liga: "MLS", retro: false, vel: "Djeca: 104-176 · Odrasli: S-XXL" },
  { id: 83, slug: "njemacka-wirtz", klub: "Njemačka", igrac: "Wirtz nr10 — domaći", liga: "Reprezentacija", retro: false, vel: "Djeca: 104-176 · Odrasli: S-XXL" },
  { id: 84, slug: "psg-doue-crni", klub: "PSG", igrac: "D.Doué nr14 — crni SE", liga: "Ligue 1", retro: false, vel: "Djeca: 104-176 · Odrasli: S-XXL" },
  { id: 85, slug: "real-mbappe-bijeli-2026", klub: "Real Madrid", igrac: "Mbappé nr10 — bijeli 2026", liga: "La Liga", retro: false, vel: "Djeca: 104-176 · Odrasli: S-XXL", badge: "novo" },
  { id: 87, slug: "portugal-ronaldo-crveni", klub: "Portugal", igrac: "Ronaldo nr7 — crveni", liga: "Reprezentacija", retro: false, vel: "Djeca: 104-176 · Odrasli: S-XXL", badge: "bestseller", soldOutSizes: ["S", "M", "XL", "XXL", "104", "116", "128", "140", "152", "164"] },
  { id: 88, slug: "real-ronaldo-2018", klub: "Real Madrid", igrac: "Ronaldo nr7 — 2018", liga: "La Liga", retro: true, vel: "Djeca: 104-176 · Odrasli: S-XXL" },
  { id: 89, slug: "brazil-vinitjr-plavi", klub: "Brazil", igrac: "Vinícius Jr nr7 — plavi", liga: "Reprezentacija", retro: false, vel: "Djeca: 104-176 · Odrasli: S-XXL" },
  { id: 90, slug: "milan-ibrahimovic", klub: "AC Milan", igrac: "Ibrahimović nr11 — retro", liga: "Serie A", retro: true, vel: "Djeca: 104-176 · Odrasli: S-XXL" },
  { id: 91, slug: "milan-maldini-gucci", klub: "AC Milan", igrac: "Maldini nr3 — Gucci edition", liga: "Serie A", retro: true, vel: "Djeca: 104-176 · Odrasli: S-XXL" },
  { id: 92, slug: "bayern-karl", klub: "Bayern München", igrac: "KARL — posebno izdanje", liga: "Bundesliga", retro: false, vel: "Djeca: 104-176 · Odrasli: S-XXL" },
  { id: 93, slug: "bayern-luis-diaz", klub: "Bayern München", igrac: "Luis Díaz", liga: "Bundesliga", retro: false, vel: "Djeca: 104-176 · Odrasli: S-XXL" },
  { id: 94, slug: "brazil-neymar-plavi", klub: "Brazil", igrac: "Neymar nr10 — plavi", liga: "Reprezentacija", retro: false, vel: "Djeca: 104-176 · Odrasli: S-XXL" },
  { id: 95, slug: "brazil-pele-jesus", klub: "Brazil", igrac: "Pelé nr10 — Jesus Edition", liga: "Reprezentacija", retro: true, vel: "Djeca: 104-176 · Odrasli: S-XXL" },
  { id: 96, slug: "barcelona-yamal-bijelo-rozi", klub: "FC Barcelona", igrac: "Yamal nr10 — bijelo/rozi", liga: "La Liga", retro: false, vel: "Djeca: 104-176 · Odrasli: S-XXL" },
  { id: 97, slug: "barcelona-neymar-2015", klub: "FC Barcelona", igrac: "Neymar nr11 — 2015 home", liga: "La Liga", retro: true, vel: "Djeca: 104-176 · Odrasli: S-XXL" },
  { id: 98, slug: "barcelona-ronaldo-r9", klub: "FC Barcelona", igrac: "Ronaldo R9 nr9 — Kappa", liga: "La Liga", retro: true, vel: "Djeca: 104-176 · Odrasli: S-XXL" },
  { id: 101, slug: "hrvatska-gvardiol-2026", klub: "Hrvatska", igrac: "Gvardiol nr4 — 2026", liga: "Reprezentacija", retro: false, vel: "Djeca: 104-176 · Odrasli: S-XXL", outOfStock: "adults" },
  { id: 102, slug: "hrvatska-livakovic", klub: "Hrvatska", igrac: "Livaković nr1", liga: "Reprezentacija", retro: false, vel: "Djeca: 104-176 · Odrasli: S-XXL" },
  { id: 103, slug: "hrvatska-perisic", klub: "Hrvatska", igrac: "Perišić nr14", liga: "Reprezentacija", retro: false, vel: "Djeca: 104-176 · Odrasli: S-XXL" },
  { id: 104, slug: "hrvatska-stanisic-2026", klub: "Hrvatska", igrac: "Stanišić nr2 — 2026", liga: "Reprezentacija", retro: false, vel: "Djeca: 104-176 · Odrasli: S-XXL" },
  { id: 105, slug: "juventus-sp10", klub: "Juventus", igrac: "Posebno izdanje nr10", liga: "Serie A", retro: false, vel: "Djeca: 104-176 · Odrasli: S-XXL" },
  { id: 106, slug: "liverpool-ekitike", klub: "Liverpool", igrac: "Ekitikè", liga: "Premier Liga", retro: false, vel: "Djeca: 104-176 · Odrasli: S-XXL" },
  { id: 107, slug: "mancity-cherki", klub: "Manchester City", igrac: "Cherki", liga: "Premier Liga", retro: false, vel: "Djeca: 104-176 · Odrasli: S-XXL" },
  { id: 108, slug: "manutd-sesko", klub: "Manchester United", igrac: "Šeško", liga: "Premier Liga", retro: false, vel: "Djeca: 104-176 · Odrasli: S-XXL" },
  { id: 109, slug: "psg-hakimi", klub: "PSG", igrac: "Hakimi nr2", liga: "Ligue 1", retro: false, vel: "Djeca: 104-176 · Odrasli: S-XXL" },
  { id: 110, slug: "psg-ronaldinho", klub: "PSG", igrac: "Ronaldinho nr10 — retro", liga: "Ligue 1", retro: true, vel: "Djeca: 104-176 · Odrasli: S-XXL" },
  { id: 111, slug: "portugal-ronaldo-2026", klub: "Portugal", igrac: "Ronaldo nr7 — 2026 WC", liga: "Reprezentacija", retro: false, vel: "Djeca: 104-176 · Odrasli: S-XXL" },
  { id: 112, slug: "real-ramos-2018-cl", klub: "Real Madrid", igrac: "Ramos nr4 — 2018 CL Final", liga: "La Liga", retro: true, vel: "Djeca: 104-176 · Odrasli: S-XXL" },
  { id: 113, slug: "real-ronaldo-ljubicasti-cl", klub: "Real Madrid", igrac: "Ronaldo nr7 — ljubičasti CL", liga: "La Liga", retro: true, vel: "Djeca: 104-176 · Odrasli: S-XXL" },
  { id: 114, slug: "real-arda-guler", klub: "Real Madrid", igrac: "Arda Güler nr15", liga: "La Liga", retro: false, vel: "Djeca: 104-176 · Odrasli: S-XXL" },
  { id: 115, slug: "real-ronaldo-bijeli-cl", klub: "Real Madrid", igrac: "Ronaldo nr7 — bijeli CL", liga: "La Liga", retro: true, vel: "Djeca: 104-176 · Odrasli: S-XXL" },
  { id: 59, slug: "hrvatska-modric-komplet", klub: "Hrvatska", igrac: "Modrić nr10 — komplet (dres + hlačice + lopta + kapa)", liga: "Komplet", retro: false, vel: "Djeca: 104-176 · Odrasli: S-XXL", price: 40 },
  { id: 63, slug: "portugal-ronaldo-komplet", klub: "Portugal", igrac: "Ronaldo nr7 — komplet (dres + hlačice + lopta + kapa)", liga: "Komplet", retro: false, vel: "Djeca: 104-176 · Odrasli: S-XXL", price: 40 },
  { id: 64, slug: "barcelona-yamal-komplet", klub: "FC Barcelona", igrac: "Yamal nr10 — komplet (dres + hlačice + lopta + kapa)", liga: "Komplet", retro: false, vel: "Djeca: 104-176 · Odrasli: S-XXL", price: 40 },
  { id: 65, slug: "real-mbappe-komplet", klub: "Real Madrid", igrac: "Mbappé nr10 — komplet (dres + hlačice + lopta + kapa)", liga: "Komplet", retro: false, vel: "Djeca: 104-176 · Odrasli: S-XXL", price: 40 },
  { id: 66, slug: "bayern-kane-komplet", klub: "Bayern München", igrac: "Kane nr9 — komplet (dres + hlačice + lopta + kapa)", liga: "Komplet", retro: false, vel: "Djeca: 104-176 · Odrasli: S-XXL", price: 40 },
  { id: 67, slug: "intermiami-messi-komplet", klub: "Inter Miami", igrac: "Messi nr10 — komplet (dres + hlačice + lopta + kapa)", liga: "Komplet", retro: false, vel: "Djeca: 104-176 · Odrasli: S-XXL", price: 40 },
  { id: 68, slug: "njemacka-wirtz-komplet", klub: "Njemačka", igrac: "Wirtz nr17 — komplet (dres + hlačice + lopta + kapa)", liga: "Komplet", retro: false, vel: "Djeca: 104-176 · Odrasli: S-XXL", price: 40 },
  { id: 69, slug: "milan-modric-komplet", klub: "AC Milan", igrac: "Modrić nr14 — komplet (dres + hlačice + lopta + kapa)", liga: "Komplet", retro: false, vel: "Djeca: 104-176 · Odrasli: S-XXL", price: 40 },
];

// Slugovi čiji /dres/* URL ima 301/308 u next.config.mjs → redirects().
// MORA odgovarati /dres/* izvorima tamo: dok redirect postoji, proizvod ne smije
// biti u karticama, ItemList schemi, sitemapu ni feedovima (Google bi dobio URL
// koji preusmjerava). Ako se dres vrati u prodaju — makni ga odavde I iz redirecta.
// Vrijedi i za custom proizvode iz admina (product-overrides ih filtrira istim setom).
// manutd-sesko: isti dres kao custom "manchester-united-sesko" (ista slika, cijena,
// veličine) → 308 na njega, da Google ne vidi dvije stranice istog proizvoda.
export const REDIRECTED_PRODUCT_SLUGS = new Set<string>(["milan-ibrahimovic", "manutd-sesko", "real-madrid-mbappe-nr10-bijeli-2026-27"]);

// Katalog za izlistavanje (kartice, ItemList, sitemap, feedovi).
export const jerseys: Jersey[] = allJerseys.filter((j) => !REDIRECTED_PRODUCT_SLUGS.has(j.slug));

// Flagship product — always shown first across the site
export const FLAGSHIP_SLUG = "hrvatska-modric-2026";

export const adultSizes = ["S", "M", "L", "XL", "XXL"] as const;
export const kidSizes = ["104", "116", "128", "140", "152", "164", "176"] as const;
// Streetwear ide u vlastitom rasponu XS–L (bez dječjih).
export const streetwearSizes = ["XS", "S", "M", "L"] as const;
// Dugi rukav — vlastiti raspon 152–L (youth 152-176 + odrasli S-L), bez 104-140 i bez XL/XXL.
export const longSleeveKidSizes = ["152", "164", "176"] as const;
export const longSleeveAdultSizes = ["S", "M", "L"] as const;
// Trenirka (komplet: jakna + hlače) — spojene EU veličine + XS. Po trenirci se
// prikazuju SAMO one za koje je upisana zaliha (npr. Brazil ima i 110/116, ostale kreću od 128/134).
export const trenirkaSizes = ["110/116", "128/134", "158/164", "170/176", "XS"] as const;

// National-team kits go up to XXL; club kits only up to XL (we don't stock club XXL).
const NATIONAL_TEAMS = new Set(["Hrvatska", "Argentina", "Brazil", "Portugal", "Francuska", "Njemačka", "BiH"]);
const adultSizesNoXXL = adultSizes.filter((s) => s !== "XXL");

export const PLAYER_FILTER_OPTIONS = [
  "Messi",
  "Ronaldo",
  "Neymar",
  "Yamal",
  "Ronaldinho",
  "Modrić",
  "Mbappé",
  "Bellingham",
  "Haaland",
  "Ibrahimović",
  "Maldini",
  "Zidane",
  "R.Carlos",
  "Palmer",
  "Szoboszlai",
  "Güler",
  "Ramos"
] as const;

const playerFilterAliases: Record<(typeof PLAYER_FILTER_OPTIONS)[number], string[]> = {
  Messi: ["messi"],
  Ronaldo: ["ronaldo"],
  Neymar: ["neymar"],
  Yamal: ["yamal"],
  Ronaldinho: ["ronaldinho"],
  "Modrić": ["modric", "modrić"],
  "Mbappé": ["mbappe", "mbappé"],
  Bellingham: ["bellingham"],
  Haaland: ["haaland"],
  "Ibrahimović": ["ibrahimovic", "ibrahimović"],
  Maldini: ["maldini"],
  Zidane: ["zidane"],
  "R.Carlos": ["rcarlos", "r.carlos", "carlos nr6"],
  Palmer: ["palmer"],
  Szoboszlai: ["szoboszlai"],
  "Güler": ["guler", "güler"],
  Ramos: ["ramos"]
};

const clubThemes: Record<
  string,
  {
    from: string;
    via: string;
    to: string;
    accent: string;
  }
> = {
  Francuska: { from: "#102553", via: "#1d4ed8", to: "#f5f5f5", accent: "#e8ff3c" },
  Brazil: { from: "#063d1e", via: "#eab308", to: "#163a8a", accent: "#e8ff3c" },
  "Bayern München": { from: "#6b1020", via: "#dc2626", to: "#f5f5f5", accent: "#e8ff3c" },
  "FC Barcelona": { from: "#5b0f16", via: "#1d4ed8", to: "#7c3aed", accent: "#e8ff3c" },
  Liverpool: { from: "#4a0d19", via: "#b91c1c", to: "#f5f5f5", accent: "#e8ff3c" },
  Njemačka: { from: "#111111", via: "#3f3f46", to: "#d4af37", accent: "#e8ff3c" },
  Santos: { from: "#111111", via: "#e5e7eb", to: "#8b8b8b", accent: "#e8ff3c" },
  Portugal: { from: "#052e16", via: "#166534", to: "#ef4444", accent: "#e8ff3c" },
  Argentina: { from: "#0f172a", via: "#38bdf8", to: "#f8fafc", accent: "#e8ff3c" },
  Italija: { from: "#07130f", via: "#14532d", to: "#34d399", accent: "#e8ff3c" },
  "Manchester City": { from: "#0f172a", via: "#38bdf8", to: "#f5f5f5", accent: "#e8ff3c" },
  "AC Milan": { from: "#09090b", via: "#b91c1c", to: "#991b1b", accent: "#e8ff3c" },
  PSG: { from: "#0f172a", via: "#1d4ed8", to: "#ef4444", accent: "#e8ff3c" },
  Hrvatska: { from: "#7f1d1d", via: "#f5f5f5", to: "#991b1b", accent: "#e8ff3c" },
  Juventus: { from: "#111111", via: "#525252", to: "#f5f5f5", accent: "#e8ff3c" },
  Chelsea: { from: "#1e3a8a", via: "#2563eb", to: "#f5f5f5", accent: "#e8ff3c" },
  "Borussia Dortmund": { from: "#111111", via: "#facc15", to: "#f5f5f5", accent: "#e8ff3c" },
  "Atletico Madrid": { from: "#1e3a8a", via: "#ef4444", to: "#f8fafc", accent: "#e8ff3c" },
  "Real Madrid": { from: "#e5e7eb", via: "#a855f7", to: "#111827", accent: "#e8ff3c" },
  "Manchester United": { from: "#450a0a", via: "#dc2626", to: "#f59e0b", accent: "#e8ff3c" },
  "Al-Nassr": { from: "#312e81", via: "#facc15", to: "#1d4ed8", accent: "#e8ff3c" },
  "Inter Miami": { from: "#111111", via: "#f472b6", to: "#f8fafc", accent: "#e8ff3c" }
};

export function normalizeText(value: string) {
  return value
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
}

// Traži po PUNOM katalogu (i preusmjerene), da stare narudžbe i admin i dalje
// razriješe ime/cijenu. Sam /dres/<slug> URL preusmjerava prije renderiranja.
export function getJerseyBySlug(slug: string) {
  return allJerseys.find((jersey) => jersey.slug === slug);
}

// Broj za crtu "Ostalo samo N komada" (stranica proizvoda i kartice).
// Prikazuje se SAMO kad je N STVARAN (upisan u adminu) i nizak: 1–5. Inače 0 =
// bez crte. Ranije se, kad zaliha nije upisana, izmišljalo 2–6 komada — to je
// lažna oskudica, pa je izbačeno. Za dostupnost (in/out of stock) koristi isPurchasable().
export function getJerseyStock(product: Jersey): number {
  const known = getKnownStock(product);
  return known != null && known >= 1 && known <= 5 ? known : 0;
}

// Stvarna zaliha u komadima, ili null kad nije poznata.
// - Broji samo veličine koje se STVARNO mogu kupiti (iste kao izbornik veličina).
// - Po veličinama (sizeStock) samo ako je SVAKA kupiva veličina upisana; inače bi
//   zbroj podcijenio zalihu (nepraćena veličina se i dalje prodaje).
// - Inače ručno upisana ukupna količina (stock) iz admina.
function getKnownStock(product: Jersey): number | null {
  if (isSizelessPaket(product)) {
    if (product.outOfStock === "all") return 0;
    return typeof product.stock === "number" && Number.isFinite(product.stock) ? Math.max(0, product.stock) : null;
  }
  const sizes = getPurchasableSizes(product);
  if (!sizes.length) return 0;
  const bySize = product.sizeStock;
  if (bySize && sizes.every((s) => Number.isFinite(bySize[s]))) {
    return sizes.reduce((sum, s) => sum + Math.max(0, bySize[s]), 0);
  }
  if (typeof product.stock === "number" && Number.isFinite(product.stock)) return Math.max(0, product.stock);
  return null;
}

export function getStockTone(stock: number) {
  if (stock <= 2) {
    return "text-red-400";
  }

  if (stock <= 4) {
    return "text-orange-300";
  }

  return "text-accent";
}

export function getJerseyTheme(club: string) {
  return (
    clubThemes[club] ?? {
      from: "#111111",
      via: "#2b2b2b",
      to: "#e8ff3c",
      accent: "#e8ff3c"
    }
  );
}

export function getJerseyImagePath(slug: string) {
  return `/dresovi/${slug}.jpg`;
}

export function isNationalTeam(product: Jersey) {
  return product.liga === "Reprezentacija" || NATIONAL_TEAMS.has(product.klub);
}

export function getJerseySizeOptions(product: Jersey) {
  // Poklon paket: bez dresa = bez veličina; s dresom = samo dječje veličine dresa.
  if (product.category === "paket") {
    const kids = isPaketWithKit(product)
      ? (product.customSizes?.length ? product.customSizes.filter((s) => /\d/.test(s)) : [...kidSizes])
      : [];
    return {
      hasKids: kids.length > 0,
      hasAdults: false,
      adults: [] as string[],
      kids,
      adultsOutOfStock: product.outOfStock === "adults" || product.outOfStock === "all",
      kidsOutOfStock: product.outOfStock === "kids" || product.outOfStock === "all",
      soldOutSizes: Array.from(new Set([
        ...(product.soldOutSizes ?? []),
        ...(product.sizeStock ? Object.entries(product.sizeStock).filter(([, n]) => (n ?? 0) <= 0).map(([s]) => s) : [])
      ]))
    };
  }
  // Streetwear: fiksni raspon XS–L, bez dječjih.
  const isStreetwear = product.category === "streetwear";
  // Dugi rukav: fiksni raspon 152–L (youth 152-176 + odrasli S-L), neovisno o `vel`.
  const isLongSleeve = product.category === "dugi-rukav";
  // Trenirka: jedan ravni popis (bez odrasli/djeca), veličine SAMO one s upisanom
  // zalihom (ili puni popis ako zaliha nije upisana). Zadržava kanonski redoslijed.
  const isTrenirka = product.category === "trenirka";
  const trenirkaEntered = product.sizeStock ? Object.keys(product.sizeStock) : [];
  const trenirkaList = trenirkaEntered.length
    ? trenirkaSizes.filter((s) => trenirkaEntered.includes(s))
    : [...trenirkaSizes];

  // Ručno postavljene veličine (admin) zamjenjuju zadani raspon. Brojčane (npr. "140")
  // idu pod "djeca", slovne (S, XL) pod "odrasli"; trenirka/streetwear ostaju ravan popis.
  if (product.customSizes && product.customSizes.length) {
    const cs = product.customSizes;
    const flat = isTrenirka || isStreetwear;
    const kids = flat ? [] : cs.filter((s) => /\d/.test(s));
    const adults = flat ? cs : cs.filter((s) => !/\d/.test(s));
    return {
      hasKids: kids.length > 0,
      hasAdults: adults.length > 0,
      adults,
      kids,
      adultsOutOfStock: product.outOfStock === "adults" || product.outOfStock === "all",
      kidsOutOfStock: product.outOfStock === "kids" || product.outOfStock === "all",
      soldOutSizes: Array.from(new Set([
        ...(product.soldOutSizes ?? []),
        ...(product.sizeStock ? Object.entries(product.sizeStock).filter(([, n]) => (n ?? 0) <= 0).map(([s]) => s) : [])
      ]))
    };
  }

  const hasKids = isTrenirka ? false : isLongSleeve ? true : !isStreetwear && product.vel.includes("Djeca");
  const hasAdults = isTrenirka ? true : isLongSleeve ? true : isStreetwear || product.vel.includes("Odrasli");
  // Clubs don't carry XXL — only national teams do.
  const adultRange = isStreetwear
    ? streetwearSizes
    : isTrenirka
      ? trenirkaList
      : isLongSleeve
        ? longSleeveAdultSizes
        : isNationalTeam(product)
          ? adultSizes
          : adultSizesNoXXL;
  const kidRange = isLongSleeve ? longSleeveKidSizes : kidSizes;

  return {
    hasKids,
    hasAdults,
    adults: hasAdults ? [...adultRange] : [],
    kids: hasKids ? [...kidRange] : [],
    adultsOutOfStock: product.outOfStock === "adults" || product.outOfStock === "all",
    kidsOutOfStock: product.outOfStock === "kids" || product.outOfStock === "all",
    // Rasprodane veličine = ručno označene + one koje imaju 0 kom po veličini.
    soldOutSizes: Array.from(new Set([
      ...(product.soldOutSizes ?? []),
      ...(product.sizeStock ? Object.entries(product.sizeStock).filter(([, n]) => (n ?? 0) <= 0).map(([s]) => s) : [])
    ])),
  };
}

// Može li se proizvod kupiti u barem jednoj veličini? Isti izvor kao izbornik
// veličina na stranici (getJerseySizeOptions; soldOutSizes već uključuje
// sizeStock <= 0). Koristi se za schema.org availability i feedove, da Google
// vidi isto što i kupac.
export function isPurchasable(product: Jersey): boolean {
  // Poklon paket bez dresa nema veličine — kupiv je dok nije ručno rasprodan.
  if (isSizelessPaket(product)) return product.outOfStock !== "all" && product.stock !== 0;
  return getPurchasableSizes(product).length > 0;
}

// Veličine koje kupac stvarno može odabrati (nisu rasprodane ni u rasprodanom segmentu).
function getPurchasableSizes(product: Jersey): string[] {
  if (product.outOfStock === "all") return [];
  const o = getJerseySizeOptions(product);
  const soldOut = new Set(o.soldOutSizes);
  return [...(o.adultsOutOfStock ? [] : o.adults), ...(o.kidsOutOfStock ? [] : o.kids)].filter((s) => !soldOut.has(s));
}

export function productSupportsSize(product: Jersey, size: string) {
  const options = getJerseySizeOptions(product);
  // Filter po veličini pokazuje samo ono što STVARNO imamo na stanju u toj
  // veličini — pa izbaci rasprodane veličine i rasprodane segmente (djeca/odrasli).
  if (options.soldOutSizes.includes(size)) return false;

  if ((adultSizes as readonly string[]).includes(size)) {
    return !options.adultsOutOfStock && options.adults.includes(size as (typeof adultSizes)[number]);
  }

  if ((kidSizes as readonly string[]).includes(size)) {
    return !options.kidsOutOfStock && options.kids.includes(size as (typeof kidSizes)[number]);
  }

  return false;
}

export function matchesPlayerFilter(product: Jersey, playerLabel: string) {
  const aliases =
    playerFilterAliases[playerLabel as (typeof PLAYER_FILTER_OPTIONS)[number]] ?? [playerLabel];
  const haystack = normalizeText(`${product.igrac} ${product.slug}`);

  return aliases.some((alias) => haystack.includes(normalizeText(alias)));
}

export function getLeagueOptions() {
  return [...new Set(jerseys.map((item) => item.liga))].sort((a, b) =>
    a.localeCompare(b, "hr")
  );
}

export function getClubOptions() {
  return [...new Set(jerseys.map((item) => item.klub))].sort((a, b) =>
    a.localeCompare(b, "hr")
  );
}

export function getRelatedJerseys(product: Jersey) {
  const isKomplet = product.liga === "Komplet";

  // Best upsell: the full komplet of the same club (unless already viewing one)
  const kompletUpsell = isKomplet
    ? []
    : jerseys.filter(
        (item) => item.slug !== product.slug && item.liga === "Komplet" && item.klub === product.klub
      );

  const sameClub = jerseys.filter(
    (item) => item.slug !== product.slug && item.klub === product.klub && item.liga !== "Komplet"
  );

  const sameLeague = jerseys.filter(
    (item) => item.slug !== product.slug && item.liga === product.liga && item.klub !== product.klub
  );

  const seen = new Set<string>();
  return [...kompletUpsell, ...sameClub, ...sameLeague]
    .filter((item) => (seen.has(item.slug) ? false : (seen.add(item.slug), true)))
    .slice(0, 4);
}

const LEAGUE_PHRASE: Record<string, string> = {
  "La Liga": "španjolske La Lige",
  "Premier Liga": "engleske Premier lige",
  "Bundesliga": "njemačke Bundeslige",
  "Serie A": "talijanske Serie A",
  "Ligue 1": "francuske Ligue 1",
  Reprezentacija: "reprezentativnog nogometa",
  "Saudi Pro": "Saudijske Pro lige",
  Brazil: "brazilskog nogometa",
  MLS: "američke MLS lige"
};

// Builds a unique, per-product description (helps users + search indexing).
export function getJerseyDescription(product: Jersey, locale: "hr" | "en" = "hr"): string[] {
  const klub = repairText(product.klub);
  const igrac = repairText(product.igrac);
  const isKomplet = product.liga === "Komplet";
  // Dugi rukav = samo gornji dio (bez hlačica), veličine 152–176 + S–L.
  const isLongSleeve = product.category === "dugi-rukav";
  // Trenirka = kompletni set jakna + hlače.
  const isTrenirka = product.category === "trenirka";
  const adultRangeEN = isNationalTeam(product) ? "S–XXL" : "S–XL";

  // Poklon paket: set igračaka (PAKET_CONTENTS); "s dresom" još i dječji dres + hlačice.
  // Igrač = dio naziva prije " — " ("Messi — poklon paket" → "Messi").
  if (product.category === "paket") {
    const player = igrac.split(/\s+[—–-]\s+/)[0].trim() || klub;
    const kit = isPaketWithKit(product);
    if (locale === "en") {
      return [
        `${player} gift set (${klub}) — a complete football set for young fans: a ball with the player, a boxed player figure, 2 keyrings, 4 packs of football cards, a surprise football capsule and a surprise bag.`,
        kit
          ? `This version also includes the ${player} kids' jersey and shorts, in kids' sizes 104–176 — pick the size on the product page.`
          : `This version comes without a jersey, so there is no size to choose — just add it to the cart.`,
        "A ready-made gift for birthdays and holidays. Delivery across Croatia in 2–5 business days, cash on delivery."
      ];
    }
    return [
      `${player} poklon paket (${klub}) — zaokružen nogometni set za male navijače: ${PAKET_CONTENTS}.`,
      kit
        ? `Ova verzija uključuje i dječji dres i hlačice igrača ${player}, u dječjim veličinama 104–176 — veličinu odabereš na stranici.`
        : `Ova verzija je bez dresa, pa ne biraš veličinu — samo ga dodaj u košaricu.`,
      "Gotov poklon za rođendan, blagdane ili bez povoda. Dostava po cijeloj Hrvatskoj uz plaćanje pouzećem, isporuka 2–5 radnih dana."
    ];
  }

  if (locale === "en") {
    const introEN = isKomplet
      ? `The ${klub} kit featuring ${igrac} comes as a complete set — jersey, shorts, ball and cap. A perfect gift for young fans: everything needed to play, straight out of the box.`
      : isTrenirka
      ? `${klub} tracksuit — a complete set: jacket (top) and pants (bottom) in matching design. Warm and comfortable, perfect for training and everyday wear.`
      : isLongSleeve
      ? `${klub} long-sleeve jersey with the stitched name and number of ${igrac}, in a heavier premium fabric for colder days. Top only — no shorts.`
      : `${klub} jersey with the stitched name and number of ${igrac}, faithful to the original look. The fabric is light and breathable, comfortable both on the pitch and in the city.`;
    const contextEN = product.retro
      ? `A retro model that brings back an iconic look — a piece that carries history and a recognisable silhouette.`
      : `This model follows the current look and is one of the most sought-after in our range.`;
    const sizesEN = isKomplet
      ? `Available in kids' sizes 104–176 and adult sizes ${adultRangeEN}; each kit includes jersey, shorts, ball and cap.`
      : isTrenirka
      ? `Complete tracksuit — jacket + pants. Pick your size on the product page; not sure? Send us the height on WhatsApp and we'll help.`
      : isLongSleeve
      ? `Available in sizes 152, 164, 176 (youth) and S, M, L (adults). Long-sleeve jersey only — no shorts.`
      : `Available in kids' sizes 104–176 (jersey + shorts) and adult sizes ${adultRangeEN} (jersey only).`;
    const deliveryEN =
      "Dispatched within 2–5 business days. Not sure about the size? Send us your height on WhatsApp and we'll suggest the right one.";
    return [introEN, contextEN, sizesEN, deliveryEN];
  }

  const leaguePhrase = LEAGUE_PHRASE[product.liga] ?? "svjetskog nogometa";

  const intro = isKomplet
    ? `${klub} komplet s motivom igrača ${igrac} dolazi kao zaokružen paket — dres, hlačice, lopta i kapa. Idealan poklon za male navijače jer dijete dobije sve potrebno za igru odmah iz kutije.`
    : isTrenirka
    ? `${klub} trenirka — kompletni set: jakna (gornji dio) i hlače (donji dio) u istom dizajnu. Topla i udobna, savršena za trening i svaki dan.`
    : isLongSleeve
    ? `${klub} dres dugih rukava s ušivenim imenom i brojem igrača ${igrac}, u boljem i debljem materijalu za hladnije dane. Samo gornji dio — bez hlačica.`
    : `${klub} dres s ušivenim imenom i brojem igrača ${igrac}, vjeran originalnom izgledu. Materijal je lagan i prozračan, ugodan za nošenje i na terenu i u gradu.`;

  const context = product.retro
    ? `Riječ je o retro modelu koji vraća kultni izgled iz ${leaguePhrase} — komad koji nosi priču i prepoznatljivu siluetu.`
    : `Model prati aktualni izgled iz ${leaguePhrase} i jedan je od traženijih u našoj ponudi.`;

  const adultRange = isNationalTeam(product) ? "S–XXL" : "S–XL";
  const sizes = isKomplet
    ? `Dostupno u dječjim (104–176) i odraslim (${adultRange}) veličinama; svaki komplet uključuje dres, hlačice, loptu i kapu.`
    : isTrenirka
    ? `Kompletna trenirka — jakna + hlače. Dostupne veličine odaberi na stranici; nisi siguran/na za veličinu? Pošalji nam visinu na WhatsApp i pomoći ćemo.`
    : isLongSleeve
    ? `Dostupno u veličinama 152, 164, 176 (djeca) te S, M, L (odrasli). Samo dres dugih rukava, bez hlačica.`
    : `Dostupno u dječjim veličinama 104–176 (dres + hlačice) te odraslim veličinama ${adultRange} (dres).`;

  const delivery =
    "Dostava po cijeloj Hrvatskoj uz plaćanje pouzećem, isporuka 2–5 radnih dana. Nisi siguran/na za veličinu? Pošalji nam visinu na WhatsApp i predložit ćemo pravu.";

  return [intro, context, sizes, delivery];
}
