import { money, signedMoney } from "@/lib/rawvault/format";

export async function downloadShareCard(input: {
  valueCents: number;
  cards: number;
  plCents: number | null;
  lines: string[];
}) {
  await document.fonts.ready.catch(() => undefined);
  const canvas = document.createElement("canvas");
  canvas.width = 1080;
  canvas.height = 1350;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.fillStyle = "#090a0b";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.strokeStyle = "#b7c3cc";
  ctx.lineWidth = 2;
  ctx.strokeRect(64, 64, 952, 1222);
  ctx.fillStyle = "#6e767e";
  ctx.font = "500 28px 'IBM Plex Sans', sans-serif";
  ctx.fillText("RAWVAULT", 112, 160);
  ctx.fillStyle = "#f2f3f4";
  ctx.font = "600 72px Newsreader, Georgia, serif";
  ctx.fillText("Vault", 112, 280);
  ctx.font = "600 96px Newsreader, Georgia, serif";
  ctx.fillText(money(input.valueCents), 112, 420);
  ctx.fillStyle = "#9aa1a8";
  ctx.font = "400 32px 'IBM Plex Sans', sans-serif";
  const meta = [
    `${input.cards} ${input.cards === 1 ? "entry" : "entries"}`,
    input.plCents == null ? "No cost basis" : `P/L ${signedMoney(input.plCents)}`,
  ].join("   ·   ");
  ctx.fillText(meta, 112, 490);
  ctx.fillStyle = "#2c3136";
  ctx.fillRect(112, 540, 856, 1);
  ctx.fillStyle = "#f2f3f4";
  ctx.font = "500 36px 'IBM Plex Sans', sans-serif";
  input.lines.slice(0, 5).forEach((line, i) => {
    ctx.fillText(trim(line, 42), 112, 640 + i * 72);
  });
  ctx.fillStyle = "#6e767e";
  ctx.font = "400 24px 'IBM Plex Sans', sans-serif";
  wrap(ctx, "Stored values. Check eBay and Whatnot before you sell.", 112, 1120, 820, 34);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) return;
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "rawvault-vault.png";
  a.click();
  URL.revokeObjectURL(url);
}

function trim(s: string, n: number) {
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}

function wrap(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, max: number, lh: number) {
  const words = text.split(" ");
  let line = "";
  let yy = y;
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (ctx.measureText(next).width > max) {
      ctx.fillText(line, x, yy);
      line = word;
      yy += lh;
    } else {
      line = next;
    }
  }
  if (line) ctx.fillText(line, x, yy);
}
