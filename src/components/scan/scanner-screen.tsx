import { ResultSheet } from "@/components/scan/result-sheet";
import { MultiReview, type ScanSlot } from "@/components/scan/multi-review";
import { errText, money } from "@/lib/rawvault/format";
import { confirmCatalog, getPlan, getScan, repriceScan, saveScan, scanCard } from "@/lib/rawvault/api";
import { capturesFromFile, captureVideo, mapGuide, sampleGuide } from "@/lib/rawvault/scan-frame";
import {
  SCAN_CATEGORIES,
  SCAN_LANGUAGES,
  type ScanCategoryId,
  type ScanLanguageId,
} from "@/lib/rawvault/scan-categories";
import {
  DUPLICATE_DISTANCE,
  dHash,
  hamming,
  nearestSeen,
  rememberSeen,
  shouldScan,
  type SeenScan,
} from "@/lib/rawvault/scan-dedupe";
import { EMPTY_FRAMES, STEADY_FRAMES, cardPresent, meanAbsDiff, nextSteady, type Rect } from "@/lib/rawvault/scan-detect";
import { scansRoom } from "@/lib/rawvault/scan-limits";
import type { CatalogMatch, PlanInfo, ScanView } from "@/lib/rawvault/types";
import { sourcedRawCents } from "@/lib/rawvault/value-math";
import { cn } from "@/lib/utils";
import { Link } from "@tanstack/react-router";
import { ImageUp, X, Zap } from "lucide-react";
import { useEffect, useRef, useState } from "react";

type Row = { id: string; hash: string; scan: ScanView };
type Opts = {
  auto: boolean;
  page: boolean;
  batch: boolean;
  category: ScanCategoryId;
  language: ScanLanguageId;
  covered: boolean;
  blocked: boolean;
};

function quotaLabel(plan: PlanInfo | null): string {
  if (!plan) return "";
  if (plan.sources.creator || plan.scanCap >= 100_000) return "Unlimited";
  return `${Math.max(0, plan.scanCap - plan.scansUsed)} left today`;
}

export function ScannerScreen() {
  const stageRef = useRef<HTMLDivElement>(null);
  const guideRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const sampleCanvas = useRef<HTMLCanvasElement | null>(null);
  const prevLuma = useRef<Uint8Array | null>(null);
  const steadyRef = useRef(0);
  const emptyRef = useRef(0);
  const armedRef = useRef(true);
  const recentRef = useRef<SeenScan[]>([]);
  const cacheRef = useRef<{ hash: string; scan: ScanView }[]>([]);
  const lockRef = useRef(false);
  const bypassRef = useRef(false);
  const planRef = useRef<PlanInfo | null>(null);
  const optsRef = useRef<Opts>({
    auto: true,
    page: false,
    batch: false,
    category: "sports",
    language: "en",
    covered: false,
    blocked: false,
  });
  const statusRef = useRef("");
  const hotRef = useRef(false);
  const shootRef = useRef<(region: Rect, pageShot: boolean) => Promise<void>>(async () => undefined);

  const [plan, setPlan] = useState<PlanInfo | null>(null);
  const [category, setCategory] = useState<ScanCategoryId>("sports");
  const [language, setLanguage] = useState<ScanLanguageId>("en");
  const [auto, setAuto] = useState(true);
  const [batch, setBatch] = useState(false);
  const [page, setPage] = useState(false);
  const [cameraOn, setCameraOn] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [torchOk, setTorchOk] = useState(false);
  const [status, setStatus] = useState("Opening the camera…");
  const [guideHot, setGuideHot] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sheet, setSheet] = useState<ScanView | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [slots, setSlots] = useState<ScanSlot[] | null>(null);
  const [focus, setFocus] = useState<{ x: number; y: number } | null>(null);

  const blocked = plan != null && scansRoom({ plan: plan.plan, creator: plan.sources.creator, scansUsed: plan.scansUsed }) <= 0;
  const showLanguage = category !== "sports";
  planRef.current = plan;
  optsRef.current = {
    auto,
    page,
    batch,
    category,
    language,
    covered: sheet != null || slots != null,
    blocked,
  };

  useEffect(() => {
    let cancel = false;
    getPlan()
      .then((next) => {
        if (!cancel) setPlan(next);
      })
      .catch(() => undefined);
    return () => {
      cancel = true;
    };
  }, []);

  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(null), 1600);
    return () => window.clearTimeout(id);
  }, [toast]);

  function setLive(text: string) {
    if (statusRef.current === text) return;
    statusRef.current = text;
    setStatus(text);
  }

  function setHot(next: boolean) {
    if (hotRef.current === next) return;
    hotRef.current = next;
    setGuideHot(next);
  }

  function stopCamera() {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    setCameraOn(false);
    setTorchOn(false);
  }

  async function startCamera() {
    setError(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setLive("No live camera");
      setError("This browser has no live camera. Upload a photo instead.");
      return;
    }
    try {
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } },
        });
      } catch {
        stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: true });
      }
      streamRef.current = stream;
      const video = videoRef.current;
      if (video) {
        video.srcObject = stream;
        video.playsInline = true;
        video.muted = true;
        await video.play().catch(() => undefined);
      }
      setCameraOn(true);
      setLive("Fit a card in the frame");
      const track = stream.getVideoTracks()[0];
      const caps = track?.getCapabilities?.() as { torch?: boolean } | undefined;
      setTorchOk(Boolean(caps?.torch));
    } catch {
      setCameraOn(false);
      setLive("Upload a photo");
      setError("Camera permission was blocked. Upload a photo instead.");
    }
  }

  useEffect(() => {
    void startCamera();
    return () => {
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    };
    // The opener reads refs and only needs to run once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function regionNow(): Rect | null {
    const video = videoRef.current;
    const guide = guideRef.current;
    if (!video || !guide) return null;
    return mapGuide(video, guide.getBoundingClientRect(), video.getBoundingClientRect());
  }

  function bumpUsed() {
    setPlan((current) => {
      if (!current || current.sources.creator) return current;
      return { ...current, scansUsed: current.scansUsed + 1 };
    });
  }

  function cacheHit(hash: string): ScanView | null {
    const near = nearestSeen(
      hash,
      cacheRef.current.map((row) => ({ hash: row.hash, at: 0 })),
    );
    if (!near || near.distance > DUPLICATE_DISTANCE) return null;
    return cacheRef.current.find((row) => row.hash === near.item.hash)?.scan ?? null;
  }

  function showScan(scan: ScanView, hash: string) {
    setRows((current) => [{ id: scan.id, hash, scan }, ...current.filter((row) => row.id !== scan.id)].slice(0, 30));
    const cents = sourcedRawCents(scan.market);
    const name = scan.catalog?.name || scan.player || scan.title;
    if (optsRef.current.batch) {
      setToast(`${name} · ${cents != null ? money(cents) : "No sourced price"}`);
      setLive("Drop the next card");
      armedRef.current = false;
      return;
    }
    setSheet(scan);
  }

  async function readFresh(jpeg: string): Promise<ScanView | null> {
    const res = await scanCard({
      data: {
        front: jpeg,
        back: null,
        category: optsRef.current.category,
        language: optsRef.current.category === "sports" ? "en" : optsRef.current.language,
      },
    });
    if (!res.ok) {
      if (res.code === "quota") {
        const next = await getPlan().catch(() => null);
        if (next) setPlan(next);
      }
      setError(res.error);
      return null;
    }
    bumpUsed();
    return res.scan;
  }

  async function runOne(jpeg: string, hash: string, skipCache: boolean) {
    if (!jpeg) return;
    if (!skipCache && hash) {
      const cached = cacheHit(hash);
      if (cached) {
        recentRef.current = rememberSeen(recentRef.current, hash, Date.now());
        showScan(cached, hash);
        return;
      }
    }
    const scan = await readFresh(jpeg);
    if (!scan) return;
    if (hash) {
      cacheRef.current = [...cacheRef.current.filter((row) => hamming(row.hash, hash) > DUPLICATE_DISTANCE), { hash, scan }].slice(-24);
      recentRef.current = rememberSeen(recentRef.current, hash, Date.now());
    }
    showScan(scan, hash);
  }

  function patchSlot(key: string, patch: Partial<ScanSlot>) {
    setSlots((current) => current?.map((slot) => (slot.key === key ? { ...slot, ...patch } : slot)) ?? current);
  }

  async function runPage(jpegs: string[]) {
    const shots = jpegs.slice(0, 9);
    const current = planRef.current;
    const room = current
      ? scansRoom({ plan: current.plan, creator: current.sources.creator, scansUsed: current.scansUsed })
      : shots.length;
    const allowed = Math.min(shots.length, Number.isFinite(room) ? room : shots.length);
    const seeded: ScanSlot[] = shots.map((image, index) => ({
      key: `${Date.now()}-${index}`,
      image,
      status: index < allowed ? "queued" : "failed",
      error: index < allowed ? null : "Over today's cap",
      scan: null,
      selected: false,
    }));
    setSlots(seeded);
    let cursor = 0;
    async function worker() {
      while (cursor < allowed) {
        const index = cursor;
        cursor += 1;
        const slot = seeded[index];
        if (!slot) return;
        patchSlot(slot.key, { status: "scanning", error: null });
        const scan = await readFresh(slot.image);
        if (!scan) {
          patchSlot(slot.key, { status: "failed", error: "Unreadable", selected: false });
          continue;
        }
        patchSlot(slot.key, { status: "ready", scan, selected: true, error: null });
      }
    }
    await Promise.all([worker(), worker()]);
    setLive("Review the page");
  }

  async function shoot(region: Rect, pageShot: boolean) {
    const video = videoRef.current;
    if (!video || lockRef.current) return;
    if (optsRef.current.blocked) {
      setError("No scans left today. Pro raises the fair-use cap.");
      return;
    }
    lockRef.current = true;
    setBusy(true);
    setError(null);
    setLive("Scanning…");
    const skipCache = bypassRef.current;
    bypassRef.current = false;
    try {
      const shot = captureVideo(video, region, pageShot);
      if (pageShot) await runPage(shot.jpegs);
      else await runOne(shot.jpegs[0] ?? "", shot.hash, skipCache);
    } catch (e) {
      setError(errText(e));
    } finally {
      lockRef.current = false;
      setBusy(false);
    }
  }
  shootRef.current = shoot;

  useEffect(() => {
    let raf = 0;
    let last = 0;
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      const opts = optsRef.current;
      if (!streamRef.current || !opts.auto || opts.page || opts.covered || opts.blocked || lockRef.current) {
        setHot(false);
        return;
      }
      if (now - last < 90) return;
      last = now;
      const video = videoRef.current;
      const guide = guideRef.current;
      if (!video || !guide || !video.videoWidth) return;
      const region = mapGuide(video, guide.getBoundingClientRect(), video.getBoundingClientRect());
      if (!region) return;
      if (!sampleCanvas.current) sampleCanvas.current = document.createElement("canvas");
      const sample = sampleGuide(video, region, sampleCanvas.current);
      if (!sample) return;
      const mad = prevLuma.current && prevLuma.current.length === sample.luma.length ? meanAbsDiff(prevLuma.current, sample.luma) : 0;
      prevLuma.current = sample.luma;
      const present = cardPresent(sample.luma, sample.width, sample.height);
      if (!present) {
        emptyRef.current += 1;
        steadyRef.current = 0;
        setHot(false);
        if (emptyRef.current >= EMPTY_FRAMES) armedRef.current = true;
        setLive(opts.batch ? "Drop the next card" : "Fit a card in the frame");
        return;
      }
      emptyRef.current = 0;
      steadyRef.current = nextSteady(steadyRef.current, mad);
      if (steadyRef.current < STEADY_FRAMES) {
        setHot(true);
        setLive("Hold steady");
        return;
      }
      const hash = dHash(sample.luma, sample.width, sample.height);
      const decision = shouldScan({
        now: Date.now(),
        hash,
        recent: recentRef.current,
        frameWasEmpty: armedRef.current,
        bypass: bypassRef.current,
      });
      if (!decision.scan) {
        setHot(false);
        setLive(decision.reason === "cooldown" ? "Same card. Wait, or slide the next." : "Same card. Slide the next one.");
        return;
      }
      steadyRef.current = 0;
      armedRef.current = false;
      void shootRef.current(region, false);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  async function onShutter() {
    if (!cameraOn) {
      await startCamera();
      return;
    }
    const region = regionNow();
    if (!region) return;
    if (!page) {
      const video = videoRef.current;
      if (video && sampleCanvas.current) {
        const sample = sampleGuide(video, region, sampleCanvas.current);
        if (sample) {
          const hash = dHash(sample.luma, sample.width, sample.height);
          const decision = shouldScan({
            now: Date.now(),
            hash,
            recent: recentRef.current,
            frameWasEmpty: true,
            bypass: bypassRef.current,
          });
          if (!decision.scan) {
            setToast(decision.reason === "cooldown" ? "Same card. Rescan for a new read." : "Same card. Slide the next one.");
            return;
          }
        }
      }
    }
    await shoot(region, page);
  }

  async function onFile(file: File | undefined) {
    if (!file) return;
    if (blocked) {
      setError("No scans left today. Pro raises the fair-use cap.");
      return;
    }
    setBusy(true);
    setError(null);
    setLive("Scanning…");
    const skipCache = bypassRef.current;
    bypassRef.current = false;
    try {
      const shot = await capturesFromFile(file, page);
      if (page) await runPage(shot.jpegs);
      else await runOne(shot.jpegs[0] ?? "", shot.hash, skipCache);
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  }

  async function onFocus(event: React.MouseEvent<HTMLButtonElement>) {
    const video = videoRef.current;
    const track = streamRef.current?.getVideoTracks()[0];
    if (!video || !track) return;
    const rect = video.getBoundingClientRect();
    const x = (event.clientX - rect.left) / rect.width;
    const y = (event.clientY - rect.top) / rect.height;
    setFocus({ x: event.clientX - rect.left, y: event.clientY - rect.top });
    window.setTimeout(() => setFocus(null), 700);
    try {
      await track.applyConstraints({
        advanced: [{ pointsOfInterest: [{ x, y }], focusMode: "single-shot" } as MediaTrackConstraintSet],
      });
    } catch {
      try {
        await track.applyConstraints({ advanced: [{ focusMode: "continuous" } as MediaTrackConstraintSet] });
      } catch {
        /* This browser does not expose focus. */
      }
    }
  }

  async function toggleTorch() {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    const next = !torchOn;
    try {
      await track.applyConstraints({ advanced: [{ torch: next } as MediaTrackConstraintSet] });
      setTorchOn(next);
    } catch {
      setTorchOk(false);
    }
  }

  function replaceScan(scan: ScanView) {
    setSheet(scan);
    setRows((current) => current.map((row) => (row.id === scan.id ? { ...row, scan } : row)));
    setSlots((current) => current?.map((slot) => (slot.scan?.id === scan.id ? { ...slot, scan } : slot)) ?? current);
  }

  async function onVault() {
    if (!sheet) return;
    setBusy(true);
    setError(null);
    const res = await saveScan({ data: { scanId: sheet.id, purchase: "", condition: "raw" } }).catch((e) => {
      setError(errText(e));
      return null;
    });
    setBusy(false);
    if (!res) return;
    if (!res.ok) {
      setError(res.error);
      return;
    }
    replaceScan({ ...sheet, inVault: true });
    setToast("Added to the vault");
    if (!batch) setSheet(null);
  }

  async function onPick(candidate: CatalogMatch) {
    if (!sheet) return;
    setBusy(true);
    setError(null);
    const res = await confirmCatalog({
      data: { scanId: sheet.id, source: candidate.source, catalogId: candidate.id },
    }).catch((e) => {
      setError(errText(e));
      return null;
    });
    if (!res || !res.ok) {
      if (res && !res.ok) setError(res.error);
      setBusy(false);
      return;
    }
    const next = await getScan({ data: sheet.id }).catch((e) => {
      setError(errText(e));
      return null;
    });
    setBusy(false);
    if (next && next.ok) replaceScan(next.scan);
  }

  async function onParallel(parallel: string) {
    if (!sheet) return;
    setBusy(true);
    setError(null);
    const res = await repriceScan({ data: { scanId: sheet.id, parallel } }).catch((e) => {
      setError(errText(e));
      return null;
    });
    setBusy(false);
    if (!res) return;
    if (!res.ok) {
      setError(res.error);
      return;
    }
    replaceScan(res.scan);
  }

  async function addSelected() {
    if (!slots) return;
    const chosen = slots.filter((slot) => slot.selected && slot.scan && !slot.scan.inVault);
    setBusy(true);
    setError(null);
    let added = 0;
    for (const slot of chosen) {
      if (!slot.scan) continue;
      const res = await saveScan({ data: { scanId: slot.scan.id, purchase: "", condition: "raw" } }).catch((e) => {
        setError(errText(e));
        return null;
      });
      if (!res) break;
      if (!res.ok) {
        setError(res.error);
        break;
      }
      added += 1;
      patchSlot(slot.key, { scan: { ...slot.scan, inVault: true }, selected: false });
    }
    setBusy(false);
    if (added) setToast(`Added ${added} to the vault`);
  }

  async function rematch() {
    if (!slots) return;
    setBusy(true);
    setError(null);
    for (const slot of slots) {
      if (slot.status === "skipped") continue;
      patchSlot(slot.key, { status: "scanning" });
      const scan = await readFresh(slot.image);
      if (!scan) {
        patchSlot(slot.key, { status: "failed", error: "Unreadable", selected: false });
        continue;
      }
      patchSlot(slot.key, { status: "ready", scan, selected: true, error: null });
    }
    setBusy(false);
  }

  const sourcedTotal = rows.reduce((sum, row) => sum + (sourcedRawCents(row.scan.market) ?? 0), 0);
  const pricedCount = rows.filter((row) => sourcedRawCents(row.scan.market) != null).length;

  return (
    <div ref={stageRef} className="fixed inset-0 z-40 overflow-hidden bg-bg text-fg">
      <video ref={videoRef} className="absolute inset-0 h-full w-full object-cover" playsInline muted autoPlay />
      {!cameraOn ? <div className="absolute inset-0 bg-bg" /> : null}
      <div className="pointer-events-none absolute inset-x-0 top-28 bottom-48 z-0 flex items-center justify-center px-6">
        <div
          ref={guideRef}
          className={cn(
            "guide-mask relative h-full max-h-full max-w-full border-2",
            page ? "aspect-[4/5] w-full" : "aspect-[3/4]",
            guideHot ? "border-up" : "border-steel",
          )}
        >
          <span className="absolute top-0 left-0 size-6 border-t-2 border-l-2 border-steel" />
          <span className="absolute top-0 right-0 size-6 border-t-2 border-r-2 border-steel" />
          <span className="absolute bottom-0 left-0 size-6 border-b-2 border-l-2 border-steel" />
          <span className="absolute right-0 bottom-0 size-6 border-r-2 border-b-2 border-steel" />
        </div>
      </div>
      {cameraOn ? (
        <button type="button" className="absolute inset-0 z-10" aria-label="Tap to focus" onClick={(e) => void onFocus(e)} />
      ) : null}
      {focus ? (
        <span
          className="pointer-events-none absolute z-10 size-12 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-steel"
          style={{ left: focus.x, top: focus.y }}
        />
      ) : null}
      <div className="scan-stage pointer-events-none relative z-20 flex h-full flex-col">
        <div className="pointer-events-auto flex items-center justify-between gap-2 px-3 pt-2">
          <Link to="/" className="flex h-11 items-center gap-1 text-sm text-fg" onClick={stopCamera}>
            <X className="size-4" strokeWidth={1.75} />
            Close
          </Link>
          <p className="min-w-0 truncate text-sm" role="status" aria-live="polite">
            {busy ? "Scanning…" : status}
          </p>
          <button
            type="button"
            className={cn("flex h-11 items-center gap-1 text-sm", torchOn ? "text-steel" : "text-muted", !torchOk && "opacity-40")}
            onClick={() => void toggleTorch()}
            disabled={!torchOk}
            aria-pressed={torchOn}
          >
            <Zap className="size-4" strokeWidth={1.75} />
            Light
          </button>
        </div>
        <div className="pointer-events-auto flex gap-2 overflow-x-auto px-3 py-2">
          {SCAN_CATEGORIES.map((row) => (
            <button
              key={row.id}
              type="button"
              onClick={() => setCategory(row.id)}
              className={cn(
                "h-11 shrink-0 rounded-sm px-3 text-sm",
                category === row.id ? "bg-steel text-ink" : "border border-line bg-bg/70 text-muted",
              )}
            >
              {row.label}
            </button>
          ))}
        </div>
        {showLanguage ? (
          <div className="pointer-events-auto flex gap-2 px-3">
            {SCAN_LANGUAGES.map((row) => (
              <button
                key={row.id}
                type="button"
                onClick={() => setLanguage(row.id)}
                className={cn(
                  "h-11 flex-1 rounded-sm text-sm",
                  language === row.id ? "bg-steel text-ink" : "border border-line bg-bg/70 text-muted",
                )}
              >
                {row.label}
              </button>
            ))}
          </div>
        ) : null}
        <div className="flex-1" />
        {error ? <p className="pointer-events-none px-4 pb-2 text-center text-sm text-down">{error}</p> : null}
        {toast ? (
          <p className="pointer-events-none mx-auto mb-2 max-w-xs rounded-sm bg-elevated px-3 py-2 text-center text-sm">{toast}</p>
        ) : null}
        {batch && rows.length > 0 ? (
          <div className="pointer-events-auto mx-3 mb-2 flex items-end gap-3 rounded-md border border-line bg-bg/80 p-2">
            <ul className="flex min-w-0 flex-1 gap-2 overflow-x-auto">
              {rows.map((row) => {
                const cents = sourcedRawCents(row.scan.market);
                const name = row.scan.catalog?.name || row.scan.player || row.scan.title;
                return (
                  <li key={row.id}>
                    <button type="button" className="w-16 text-left" onClick={() => setSheet(row.scan)}>
                      <img src={row.scan.frontImage || row.scan.catalog?.image || ""} alt="" className="h-16 w-12 rounded-sm bg-subtle object-cover" />
                      <span className="mt-1 block truncate text-xs">{name}</span>
                      <span className="block text-xs tabular-nums text-muted">{cents != null ? money(cents) : "—"}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
            <div className="shrink-0 text-right">
              <p className="text-xs tracking-widest text-faint uppercase">{pricedCount ? "Sourced" : "No prices"}</p>
              <p className="font-display text-3xl tabular-nums">{pricedCount ? money(sourcedTotal) : "—"}</p>
            </div>
          </div>
        ) : null}
        <div className="pointer-events-auto px-3 pb-3">
          <div className="mb-2 flex items-center justify-between gap-2 text-xs text-muted">
            <span>{quotaLabel(plan)}</span>
            <span>{page ? "Up to 9 cards" : auto ? "Auto scan" : "Manual"}</span>
          </div>
          <div className="mb-3 grid grid-cols-3 gap-2">
            <button
              type="button"
              disabled={page}
              onClick={() => setAuto((on) => !on)}
              className={cn("h-11 rounded-sm text-sm", auto && !page ? "bg-steel text-ink" : "border border-line text-muted")}
            >
              Auto
            </button>
            <button
              type="button"
              onClick={() => setBatch((on) => !on)}
              className={cn("h-11 rounded-sm text-sm", batch ? "bg-steel text-ink" : "border border-line text-muted")}
            >
              Batch
            </button>
            <button
              type="button"
              onClick={() => {
                setPage((on) => !on);
                setAuto(false);
              }}
              className={cn("h-11 rounded-sm text-sm", page ? "bg-steel text-ink" : "border border-line text-muted")}
            >
              Page
            </button>
          </div>
          <div className="flex items-center justify-center gap-4">
            <label className="flex h-14 w-14 cursor-pointer items-center justify-center rounded-full border border-line bg-elevated">
              <ImageUp className="size-5" strokeWidth={1.75} />
              <span className="sr-only">Upload</span>
              <input
                type="file"
                accept="image/*"
                className="sr-only"
                onChange={(e) => {
                  void onFile(e.target.files?.[0]);
                  e.currentTarget.value = "";
                }}
              />
            </label>
            <button
              type="button"
              className="press foil-fill flex h-16 w-16 items-center justify-center rounded-full disabled:opacity-40"
              disabled={blocked || busy}
              onClick={() => void onShutter()}
              aria-label={cameraOn ? "Shutter" : "Start camera"}
            >
              <span className="size-10 rounded-full border-2 border-ink" />
            </button>
            <span className="w-14" />
          </div>
          {blocked ? <p className="mt-2 text-center text-sm text-muted">No scans left today. Pro raises the fair-use cap.</p> : null}
          {!cameraOn ? <p className="mt-2 text-center text-sm text-muted">Tap the shutter to start the camera, or upload a photo.</p> : null}
        </div>
      </div>
      {sheet && !slots ? (
        <ResultSheet
          scan={sheet}
          category={category}
          busy={busy}
          error={error}
          onClose={() => setSheet(null)}
          onVault={() => void onVault()}
          onSkip={() => {
            setRows((current) => current.filter((row) => row.id !== sheet.id));
            setSheet(null);
          }}
          onRescan={() => {
            bypassRef.current = true;
            setRows((current) => current.filter((row) => row.id !== sheet.id));
            setSheet(null);
            setLive("Fit the card again");
          }}
          onPick={(candidate) => void onPick(candidate)}
          onParallel={(parallel) => void onParallel(parallel)}
        />
      ) : null}
      {slots ? (
        <MultiReview
          slots={slots}
          language={language}
          busy={busy}
          onLanguage={setLanguage}
          onToggle={(key) =>
            setSlots((current) => current?.map((slot) => (slot.key === key ? { ...slot, selected: !slot.selected } : slot)) ?? current)
          }
          onOpen={(key) => {
            const slot = slots.find((row) => row.key === key);
            if (slot?.scan) setSheet(slot.scan);
          }}
          onSkip={(key) => patchSlot(key, { status: "skipped", selected: false })}
          onAdd={() => void addSelected()}
          onRematch={() => void rematch()}
          onBack={() => {
            setSlots(null);
            setSheet(null);
          }}
        />
      ) : null}
      {slots && sheet ? (
        <ResultSheet
          scan={sheet}
          category={category}
          busy={busy}
          error={error}
          onClose={() => setSheet(null)}
          onVault={() => void onVault()}
          onSkip={() => {
            const slot = slots.find((row) => row.scan?.id === sheet.id);
            if (slot) patchSlot(slot.key, { status: "skipped", selected: false });
            setSheet(null);
          }}
          onRescan={() => {
            bypassRef.current = true;
            setSheet(null);
            setLive("Fit the card again");
          }}
          onPick={(candidate) => void onPick(candidate)}
          onParallel={(parallel) => void onParallel(parallel)}
        />
      ) : null}
    </div>
  );
}
