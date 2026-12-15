import { canvasToJpeg, fileToJpeg } from "@/lib/rawvault/image";
import { binderCells, coverMap, lumaOf, quadFromLuma, warpRgba, type Rect } from "@/lib/rawvault/scan-detect";
import { dHash } from "@/lib/rawvault/scan-dedupe";

const SAMPLE_W = 72;
const CARD_W = 630;
const CARD_H = 880;

export type Capture = { hash: string; jpegs: string[] };

function clampRect(rect: Rect, width: number, height: number): Rect | null {
  const x = Math.max(0, Math.min(width - 1, rect.x));
  const y = Math.max(0, Math.min(height - 1, rect.y));
  const right = Math.max(x + 1, Math.min(width, rect.x + rect.w));
  const bottom = Math.max(y + 1, Math.min(height, rect.y + rect.h));
  if (right - x < 4 || bottom - y < 4) return null;
  return { x, y, w: right - x, h: bottom - y };
}

/** Guide rectangle on an object-cover video, in video pixels. */
export function mapGuide(video: HTMLVideoElement, guide: DOMRect, view: DOMRect): Rect | null {
  if (!video.videoWidth || guide.width < 8 || view.width < 8) return null;
  const mapped = coverMap(video.videoWidth, video.videoHeight, view.width, view.height, {
    x: guide.left - view.left,
    y: guide.top - view.top,
    w: guide.width,
    h: guide.height,
  });
  return clampRect(mapped, video.videoWidth, video.videoHeight);
}

export function sampleGuide(
  video: HTMLVideoElement,
  region: Rect,
  canvas: HTMLCanvasElement,
): { luma: Uint8Array; width: number; height: number } | null {
  const height = Math.max(1, Math.round(SAMPLE_W * (region.h / region.w)));
  canvas.width = SAMPLE_W;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(video, region.x, region.y, region.w, region.h, 0, 0, SAMPLE_W, height);
  const image = ctx.getImageData(0, 0, SAMPLE_W, height);
  return { luma: lumaOf(image.data, SAMPLE_W, height), width: SAMPLE_W, height };
}

function hashCanvas(canvas: HTMLCanvasElement): string {
  const tiny = document.createElement("canvas");
  tiny.width = SAMPLE_W;
  tiny.height = Math.max(1, Math.round(SAMPLE_W * (canvas.height / Math.max(1, canvas.width))));
  const ctx = tiny.getContext("2d", { willReadFrequently: true });
  if (!ctx) return "";
  ctx.drawImage(canvas, 0, 0, tiny.width, tiny.height);
  const image = ctx.getImageData(0, 0, tiny.width, tiny.height);
  return dHash(lumaOf(image.data, tiny.width, tiny.height), tiny.width, tiny.height);
}

function drawRegion(source: CanvasImageSource, region: Rect, maxEdge: number): HTMLCanvasElement {
  const scale = Math.min(1, maxEdge / Math.max(region.w, region.h));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(region.w * scale));
  canvas.height = Math.max(1, Math.round(region.h * scale));
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("Could not prepare that image.");
  ctx.drawImage(source, region.x, region.y, region.w, region.h, 0, 0, canvas.width, canvas.height);
  return canvas;
}

export function cardJpegFromCanvas(canvas: HTMLCanvasElement): string {
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return canvasToJpeg(canvas);
  const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const luma = lumaOf(image.data, canvas.width, canvas.height);
  const quad = quadFromLuma(luma, canvas.width, canvas.height);
  if (!quad) return canvasToJpeg(canvas);
  const warped = warpRgba(image.data, canvas.width, canvas.height, quad, CARD_W, CARD_H);
  if (!warped) return canvasToJpeg(canvas);
  const out = document.createElement("canvas");
  out.width = CARD_W;
  out.height = CARD_H;
  const octx = out.getContext("2d");
  if (!octx) return canvasToJpeg(canvas);
  const card = octx.createImageData(CARD_W, CARD_H);
  card.data.set(warped);
  octx.putImageData(card, 0, 0);
  return canvasToJpeg(out);
}

export function pageJpegsFromCanvas(canvas: HTMLCanvasElement): string[] {
  const maxW = 240;
  const scale = Math.min(1, maxW / Math.max(1, canvas.width));
  const sw = Math.max(1, Math.round(canvas.width * scale));
  const sh = Math.max(1, Math.round(canvas.height * scale));
  const small = document.createElement("canvas");
  small.width = sw;
  small.height = sh;
  const sctx = small.getContext("2d", { willReadFrequently: true });
  if (!sctx) return [canvasToJpeg(canvas)];
  sctx.drawImage(canvas, 0, 0, sw, sh);
  const image = sctx.getImageData(0, 0, sw, sh);
  const cells = binderCells(lumaOf(image.data, sw, sh), sw, sh).slice(0, 9);
  if (cells.length === 0) return [canvasToJpeg(canvas)];
  const sx = canvas.width / sw;
  const sy = canvas.height / sh;
  return cells.map((cell) => {
    const crop = document.createElement("canvas");
    const w = Math.max(1, Math.round(cell.w * sx));
    const h = Math.max(1, Math.round(cell.h * sy));
    crop.width = w;
    crop.height = h;
    const ctx = crop.getContext("2d");
    if (!ctx) return canvasToJpeg(canvas);
    ctx.drawImage(canvas, Math.round(cell.x * sx), Math.round(cell.y * sy), w, h, 0, 0, w, h);
    return canvasToJpeg(crop);
  });
}

export function captureVideo(video: HTMLVideoElement, region: Rect, page: boolean): Capture {
  const canvas = drawRegion(video, region, page ? 1600 : 1280);
  const hash = hashCanvas(canvas);
  return { hash, jpegs: page ? pageJpegsFromCanvas(canvas) : [cardJpegFromCanvas(canvas)] };
}

export async function capturesFromFile(file: Blob, page: boolean): Promise<Capture> {
  const data = await fileToJpeg(file, 1600);
  const img = new Image();
  img.src = data;
  await img.decode();
  const canvas = document.createElement("canvas");
  canvas.width = img.naturalWidth || img.width;
  canvas.height = img.naturalHeight || img.height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx || !canvas.width) throw new Error("Could not prepare that image.");
  ctx.drawImage(img, 0, 0);
  const hash = hashCanvas(canvas);
  return { hash, jpegs: page ? pageJpegsFromCanvas(canvas) : [cardJpegFromCanvas(canvas)] };
}
