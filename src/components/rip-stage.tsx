import { useEffect, useState } from "react";
import { CardPhoto, SlabFace } from "@/components/shell";
import { Button } from "@/components/ui/button";
import { money } from "@/lib/rawvault/format";
import type { RipCard } from "@/lib/rawvault/packs";

type Phase = "sealed" | "crinkle" | "split" | "wait" | "card" | "done";

function useReducedMotion() {
  const [reduce, setReduce] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const apply = () => setReduce(mq.matches);
    apply();
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, []);
  return reduce;
}

export function RipStage({
  title,
  cards,
  run = 0,
  ripping,
  onOpen,
  onDone,
}: {
  title: string;
  cards: RipCard[] | null;
  run?: number;
  ripping?: boolean;
  onOpen?: () => void;
  onDone?: () => void;
}) {
  const reduce = useReducedMotion();
  const [phase, setPhase] = useState<Phase>("sealed");
  const [index, setIndex] = useState(0);
  const list = cards ?? [];
  const face = phase === "card" || phase === "done" ? list[index] : null;

  useEffect(() => {
    if (run === 0) return;
    setIndex(0);
    setPhase(reduce ? "card" : "crinkle");
  }, [run, reduce]);

  useEffect(() => {
    if (phase !== "crinkle") return;
    const timer = window.setTimeout(() => setPhase("split"), reduce ? 0 : 460);
    return () => window.clearTimeout(timer);
  }, [phase, reduce]);

  useEffect(() => {
    if (phase !== "split") return;
    const timer = window.setTimeout(() => setPhase(list.length > 0 ? "card" : "wait"), reduce ? 0 : 620);
    return () => window.clearTimeout(timer);
  }, [phase, list.length, reduce]);

  useEffect(() => {
    if (phase === "wait" && list.length > 0) setPhase("card");
    if (phase === "wait" && !ripping && list.length === 0) setPhase("sealed");
  }, [phase, ripping, list.length]);

  function open() {
    if (phase !== "sealed" || ripping) return;
    setPhase(reduce ? "wait" : "crinkle");
    onOpen?.();
  }

  function next() {
    if (index + 1 >= list.length) {
      setPhase("done");
      return;
    }
    setIndex((n) => n + 1);
  }

  const showPack = phase === "sealed" || phase === "crinkle" || phase === "split" || phase === "wait";

  return (
    <section className="mx-auto flex w-full max-w-sm flex-col items-center gap-4">
      {showPack ? (
        <div className="pack-stage relative aspect-[3/4] w-full max-w-64">
          <div className="absolute inset-x-8 bottom-2 top-8 rounded-lg bg-subtle" />
          <div className="absolute inset-x-4 bottom-1 top-4 rounded-lg border border-line bg-elevated" />
          {phase === "split" ? (
            <>
              <PackHalf side="left" title={title} />
              <PackHalf side="right" title={title} />
            </>
          ) : phase === "wait" ? (
            <p className="absolute inset-0 flex items-center justify-center text-sm text-muted">Opening…</p>
          ) : (
            <button
              type="button"
              className={`pack-foil absolute inset-0 overflow-hidden rounded-lg border border-steel text-left ${
                phase === "crinkle" ? "pack-crinkle" : "pack-idle"
              }`}
              onClick={open}
              disabled={phase !== "sealed"}
            >
              <span className="absolute inset-y-0 left-1/2 w-px bg-bg/80" />
              <span className="flex h-full flex-col justify-between p-4">
                <span className="text-xs font-semibold tracking-widest text-ink/70 uppercase">RawVault</span>
                <span>
                  <span className="block font-display text-4xl leading-none text-ink">{title}</span>
                  <span className="mt-2 block text-sm text-ink/70">Tap the pack</span>
                </span>
                <span className="text-xs font-semibold tracking-widest text-ink/70 uppercase">Sealed</span>
              </span>
            </button>
          )}
        </div>
      ) : null}

      {face ? (
        <button type="button" className="w-full text-left" onClick={phase === "card" ? next : undefined}>
          <div key={face.id} className={face.tier === "chase" ? "rip-card-hit rounded-lg" : "rip-card rounded-lg"}>
            <CardPhoto
              src={face.image}
              alt={face.title}
              face={
                <SlabFace
                  year={face.year}
                  setName={face.setName}
                  player={face.player || face.title}
                  cardNumber={face.cardNumber}
                  parallel={face.parallel}
                  caption={face.tier}
                />
              }
            />
          </div>
          <div className="mt-3">
            <p className="font-display text-3xl">{face.player || face.title}</p>
            <p className="text-sm text-muted">
              {face.tier === "chase" ? "Chase" : face.tier === "insert" ? "Insert" : "Base"} · {money(face.valueCents)} book
            </p>
            <p className="mt-1 text-xs tracking-widest text-faint uppercase">
              {index + 1} of {list.length}
              {phase === "card" ? " · tap for the next" : ""}
            </p>
          </div>
        </button>
      ) : null}

      {phase === "sealed" ? (
        <Button onClick={open} disabled={ripping}>
          Rip it
        </Button>
      ) : null}
      {phase === "card" ? (
        <Button variant="line" onClick={next}>
          {index + 1 >= list.length ? "That’s the stack" : "Next card"}
        </Button>
      ) : null}
      {phase === "done" ? (
        <>
          <p className="text-center text-sm text-muted">That’s the stack. The seller ships these. They don’t get to swap them.</p>
          {onDone ? (
            <Button variant="line" onClick={onDone}>
              Done
            </Button>
          ) : null}
        </>
      ) : null}
    </section>
  );
}

function PackHalf({ side, title }: { side: "left" | "right"; title: string }) {
  return (
    <div
      className={`pack-foil absolute inset-y-0 w-1/2 overflow-hidden border border-steel ${
        side === "left" ? "pack-half-left left-0 rounded-l-lg border-r-0" : "pack-half-right right-0 rounded-r-lg border-l-0"
      }`}
    >
      <p className={`p-4 font-display text-2xl leading-none ${side === "right" ? "text-right" : ""}`}>{title}</p>
    </div>
  );
}
