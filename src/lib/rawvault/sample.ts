import { bookToMarket, BOOK } from "@/lib/rawvault/comps-book";
import type { ScanView } from "@/lib/rawvault/types";

export function lukaSpecimen(): ScanView {
  const card = BOOK.find((c) => c.id === "luka-18-prizm");
  if (!card) throw new Error("Missing specimen");
  const market = bookToMarket(card);
  return {
    id: "specimen-luka",
    createdAt: "2026-12-08T15:00:00.000Z",
    identified: true,
    title: "2018 Prizm Luka Doncic #280",
    player: card.player,
    setName: card.setName,
    year: card.year,
    cardNumber: card.cardNumber,
    parallel: "Base",
    variant: "",
    category: "sports",
    sport: "basketball",
    rookie: true,
    confidence: 0.74,
    psaEstimate: 8,
    rawScore: 8,
    psa10: 0.05,
    psa9: 0.2,
    psa8: 0.38,
    subgrades: [
      { key: "centering", label: "Centering", score: 8.5, note: "Slight left bias. Still inside a typical 9 window." },
      { key: "corners", label: "Corners", score: 8, note: "Bottom-left is soft under a loupe." },
      { key: "edges", label: "Edges", score: 8.5, note: "No whitening worth a deduction on the front." },
      { key: "surface", label: "Surface", score: 7.5, note: "A print spec sits under the gloss on the jersey." },
    ],
    defectNotes: [
      "Surface spec under the gloss is the grade killer.",
      "One soft corner. The other three are sharp.",
    ],
    summary:
      "Strong raw that stalls on the surface. A 9 is the bull case. A 10 is a story you tell yourself.",
    market,
    identityStatus: "unverified",
    catalog: null,
    candidates: [],
    providerNotes: [],
    aiEstimate: null,
    slab: false,
    frontImage: null,
    backImage: null,
    locked: false,
    inVault: false,
    query: "2018 Prizm Luka Doncic #280 Base",
  };
}
