import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { Camera, ImageUp } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Shell } from "@/components/shell";
import { Button } from "@/components/ui/button";
import { RedirectToSignIn } from "@/lib/auth/gates";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { getPlan, scanCard } from "@/lib/rawvault/api";
import { errText } from "@/lib/rawvault/format";
import { fileToJpeg } from "@/lib/rawvault/image";
import type { PlanInfo } from "@/lib/rawvault/types";
import { useClientReady } from "@/lib/rawvault/use-ready";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/scan")({
  component: ScanPage,
});

function ScanPage() {
  const ready = useClientReady();
  const { user, isPending } = useCurrentUserState();
  const navigate = useNavigate();
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [side, setSide] = useState<"front" | "back">("front");
  const [front, setFront] = useState<string | null>(null);
  const [back, setBack] = useState<string | null>(null);
  const [camera, setCamera] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [plan, setPlan] = useState<PlanInfo | null>(null);

  useEffect(() => {
    if (!user) return;
    let cancel = false;
    getPlan()
      .then((p) => {
        if (!cancel) setPlan(p);
      })
      .catch(() => undefined);
    return () => {
      cancel = true;
    };
  }, [user?.id]);

  useEffect(() => {
    return () => stopCamera();
  }, []);

  function stopCamera() {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setCamera(false);
  }

  async function startCamera() {
    setError(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setError("This browser has no camera. Upload a photo instead.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: "environment" }, width: { ideal: 1600 }, height: { ideal: 1200 } },
      });
      streamRef.current = stream;
      setCamera(true);
      requestAnimationFrame(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play();
        }
      });
    } catch {
      setError("Camera permission was blocked. Upload a photo instead.");
    }
  }

  function shutter() {
    const video = videoRef.current;
    if (!video) return;
    const canvas = document.createElement("canvas");
    const srcW = video.videoWidth || 1200;
    const srcH = video.videoHeight || 1600;
    const scale = Math.min(1, 1280 / Math.max(srcW, srcH));
    canvas.width = Math.max(1, Math.round(srcW * scale));
    canvas.height = Math.max(1, Math.round(srcH * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(video, 0, 0);
    const data = canvas.toDataURL("image/jpeg", 0.72);
    if (side === "front") setFront(data);
    else setBack(data);
    stopCamera();
  }

  async function onFile(file: File | undefined) {
    if (!file) return;
    setError(null);
    try {
      const data = await fileToJpeg(file);
      if (side === "front") setFront(data);
      else setBack(data);
      stopCamera();
    } catch (e) {
      setError(errText(e));
    }
  }

  async function read() {
    if (!front) return;
    setBusy(true);
    setError(null);
    try {
      const res = await scanCard({ data: { front, back } });
      if (!res.ok) {
        setError(res.error);
        if (res.code === "quota") {
          const next = await getPlan().catch(() => null);
          if (next) setPlan(next);
        }
        setBusy(false);
        return;
      }
      await navigate({ to: "/read/$id", params: { id: res.id } });
    } catch (e) {
      setError(errText(e));
      setBusy(false);
    }
  }

  if (!ready || isPending) {
    return (
      <Shell>
        <p className="text-sm text-muted">Opening the scanner…</p>
      </Shell>
    );
  }
  if (!user) return <RedirectToSignIn />;

  const preview = side === "front" ? front : back;
  const left = plan ? Math.max(0, plan.scanCap - plan.scansUsed) : null;

  return (
    <Shell>
      <div className="mx-auto flex max-w-lg flex-col gap-4">
        <header>
          <h1 className="font-display text-4xl">Scan</h1>
          <p className="mt-2 text-sm text-muted">
            Fill the frame. Kill the glare. The back helps when the number is small.
            {left != null ? ` ${left} scans left today.` : ""}
          </p>
        </header>
        <div className="flex gap-2">
          {(["front", "back"] as const).map((key) => (
            <button
              key={key}
              type="button"
              onClick={() => setSide(key)}
              className={cn(
                "h-11 flex-1 rounded-sm text-sm",
                side === key ? "bg-steel text-ink" : "border border-line text-muted",
              )}
            >
              {key === "front" ? "Front" : "Back"}
              {key === "front" && front ? " · set" : ""}
              {key === "back" && back ? " · set" : ""}
            </button>
          ))}
        </div>
        <div className="panel overflow-hidden p-3">
          <div className="relative overflow-hidden rounded-md bg-bg">
            {camera ? (
              <video ref={videoRef} playsInline muted className="aspect-[3/4] w-full bg-bg object-contain" />
            ) : preview ? (
              <img src={preview} alt="" className="card-photo aspect-[3/4] w-full object-contain" />
            ) : (
              <div className="flex aspect-[3/4] items-center justify-center px-6 text-center text-sm text-muted">
                {side === "front" ? "Front of the card" : "Back, optional"}
              </div>
            )}
          </div>
        </div>
        {error ? <p className="text-sm text-down">{error}</p> : null}
        <div className="grid grid-cols-2 gap-2">
          {camera ? (
            <Button onClick={shutter}>Take photo</Button>
          ) : (
            <Button variant="line" onClick={startCamera}>
              <Camera className="size-4" strokeWidth={1.75} />
              Use camera
            </Button>
          )}
          <label className="press inline-flex h-11 cursor-pointer items-center justify-center gap-2 rounded-sm border border-line bg-elevated text-sm font-medium">
            <ImageUp className="size-4" strokeWidth={1.75} />
            Upload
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
        </div>
        {camera ? (
          <Button variant="ghost" onClick={stopCamera}>
            Close camera
          </Button>
        ) : null}
        <Button full disabled={!front || busy || left === 0} onClick={() => void read()}>
          {busy ? "Reading the card…" : "Read this card"}
        </Button>
        {left === 0 ? (
          <p className="text-sm text-muted">No scans left today. Pro raises the fair-use cap.</p>
        ) : null}
      </div>
    </Shell>
  );
}
