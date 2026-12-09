import { cn } from "@/lib/utils";

type Variant = "primary" | "ghost" | "line";

export function buttonClasses(variant: Variant = "primary", full = false) {
  return cn(
    "press inline-flex h-11 items-center justify-center gap-2 rounded-sm px-4 text-sm font-medium transition-[opacity,background-color,transform] duration-150 ease-out disabled:pointer-events-none disabled:opacity-40",
    variant === "primary" && "foil-fill font-semibold hover:opacity-95",
    variant === "ghost" && "bg-transparent text-fg hover:bg-subtle",
    variant === "line" && "border border-steel/70 bg-elevated/80 text-fg hover:bg-subtle",
    full && "w-full",
  );
}

export function Button({
  variant = "primary",
  full,
  className,
  type = "button",
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; full?: boolean }) {
  return <button type={type} className={cn(buttonClasses(variant, full), className)} {...props} />;
}

export function Field({
  label,
  children,
  hint,
}: {
  label: string;
  children: React.ReactNode;
  hint?: string;
}) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-xs font-medium tracking-wide text-muted">{label}</span>
      {children}
      {hint ? <span className="mt-1 block text-xs text-faint">{hint}</span> : null}
    </label>
  );
}

export const controlClass =
  "h-11 w-full rounded-sm border border-line bg-bg px-3 text-sm text-fg outline-none placeholder:text-faint";
