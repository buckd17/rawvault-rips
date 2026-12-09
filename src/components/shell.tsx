import { Link, useRouterState } from "@tanstack/react-router";
import {
  Archive,
  Bell,
  FolderOpen,
  LayoutDashboard,
  Layers,
  Lock,
  Package,
  ScanLine,
  Store,
  Tag,
  type LucideIcon,
} from "lucide-react";
import { buttonClasses } from "@/components/ui/button";
import { UserButton } from "@/lib/auth/gates";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { useClientReady } from "@/lib/rawvault/use-ready";
import { cn } from "@/lib/utils";

type Folder = {
  to: "/" | "/scan" | "/vault" | "/alerts" | "/packs" | "/packs/new" | "/listings" | "/sample" | "/pricing";
  label: string;
  hint: string;
  group: "Collect" | "Packs" | "More";
  icon: LucideIcon;
};

const FOLDERS: Folder[] = [
  { to: "/", label: "Home", hint: "Your collection", group: "Collect", icon: LayoutDashboard },
  { to: "/scan", label: "Add", hint: "Scan into the vault", group: "Collect", icon: ScanLine },
  { to: "/vault", label: "Vault", hint: "The collection", group: "Collect", icon: Archive },
  { to: "/alerts", label: "Alerts", hint: "Price trips", group: "Collect", icon: Bell },
  { to: "/packs", label: "Packs", hint: "Buy or sell a stack", group: "Packs", icon: Package },
  { to: "/packs/new", label: "Build", hint: "From your vault", group: "Packs", icon: Lock },
  { to: "/listings", label: "Singles", hint: "One card at a time", group: "Packs", icon: Store },
  { to: "/sample", label: "Example", hint: "One worked card", group: "More", icon: Layers },
  { to: "/pricing", label: "Pro", hint: "Upgrade", group: "More", icon: Tag },
];

const TOOLS = FOLDERS.filter((folder) => folder.to !== "/");

const DOCK: Folder["to"][] = ["/vault", "/packs", "/scan", "/"];

const GROUPS = ["Collect", "Packs", "More"] as const;

export type FolderMeta = Partial<Record<Folder["to"], string>>;

function navOn(path: string, to: string) {
  if (to === "/") return path === "/";
  if (to === "/packs/new") return path === "/packs/new";
  if (to === "/listings") return path.startsWith("/listings") || path.startsWith("/sales");
  if (to === "/packs") {
    return (
      path === "/packs" ||
      (path.startsWith("/packs/") && path !== "/packs/new") ||
      path.startsWith("/orders")
    );
  }
  return path === to || path.startsWith(`${to}/`);
}

function here(path: string) {
  if (path.startsWith("/orders")) return "Deal";
  if (path.startsWith("/holding")) return "Card";
  if (path.startsWith("/read")) return "Read";
  if (path.startsWith("/login")) return "Sign in";
  const hit = [...FOLDERS].sort((a, b) => b.to.length - a.to.length).find((folder) => navOn(path, folder.to));
  return hit?.label ?? "RawVault";
}

export function Mark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden>
      <rect x="6" y="3" width="20" height="26" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.6" />
      <path d="M6 10h20" stroke="currentColor" strokeWidth="1.6" />
      <path d="M11 16.5h10M11 20.5h7" stroke="currentColor" strokeWidth="1.4" />
    </svg>
  );
}

function AuthSlot() {
  const ready = useClientReady();
  const { user, isPending } = useCurrentUserState();
  if (!ready || isPending) {
    return <div className="h-8 w-8 rounded-full bg-subtle" aria-hidden />;
  }
  if (user) {
    return (
      <div className="auth-slot min-w-0">
        <UserButton />
      </div>
    );
  }
  return (
    <Link to="/login" className="text-sm font-medium text-fg">
      Sign in
    </Link>
  );
}

function RailLink({ folder, path }: { folder: Folder; path: string }) {
  const active = navOn(path, folder.to);
  const Icon = folder.icon;
  return (
    <Link
      to={folder.to}
      className={cn("rail-link", active ? "bg-subtle text-steel" : "text-muted hover:bg-subtle hover:text-fg")}
      aria-current={active ? "page" : undefined}
    >
      <Icon className="size-4 shrink-0" strokeWidth={1.75} />
      <span className="truncate text-sm font-medium">{folder.label}</span>
    </Link>
  );
}

export function CaseGrid({ meta }: { meta?: FolderMeta }) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
      {TOOLS.map((folder) => {
        const Icon = folder.icon;
        const detail = meta?.[folder.to] ?? folder.hint;
        return (
          <Link key={folder.to} to={folder.to} className="tile press min-w-0">
            <Icon className="size-5" strokeWidth={1.75} />
            <span className="min-w-0">
              <span className="block text-sm font-medium">{folder.label}</span>
              <span className="mt-1 line-clamp-2 text-xs leading-snug text-muted">{detail}</span>
            </span>
          </Link>
        );
      })}
    </div>
  );
}

export function Shell({
  children,
  dock = true,
}: {
  children: React.ReactNode;
  dock?: boolean;
}) {
  const path = useRouterState({ select: (s) => s.location.pathname });
  const section = here(path);
  return (
    <div className="ice-app min-h-screen text-fg lg:grid lg:grid-cols-[16.75rem_minmax(0,1fr)]">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:bg-fg focus:px-3 focus:py-2 focus:text-ink"
      >
        Skip to content
      </a>
      <aside className="sticky top-0 hidden h-screen flex-col border-r border-steel/30 bg-[#070814]/75 backdrop-blur-md lg:flex">
        <Link to="/" className="flex items-center gap-2 px-4 py-4">
          <Mark className="size-7 text-steel" />
          <span className="font-display text-xl tracking-tight">RawVault</span>
        </Link>
        <div className="flex flex-col gap-2 px-3 pb-3">
          <Link to="/packs/new" className={buttonClasses("primary", true)}>
            <Lock className="size-4" strokeWidth={1.75} />
            Build a pack
          </Link>
          <Link to="/scan" className={buttonClasses("line", true)}>
            <ScanLine className="size-4" strokeWidth={1.75} />
            Add a card
          </Link>
        </div>
        <nav className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-3 pb-3" aria-label="Main">
          <RailLink folder={FOLDERS[0]} path={path} />
          {GROUPS.map((group) => (
            <div key={group}>
              <p className="px-2 pb-1 text-xs font-medium tracking-widest text-faint uppercase">{group}</p>
              <div className="flex flex-col gap-0.5">
                {FOLDERS.filter((folder) => folder.group === group && folder.to !== "/").map((folder) => (
                  <RailLink key={folder.to} folder={folder} path={path} />
                ))}
              </div>
            </div>
          ))}
        </nav>
        <div className="border-t border-line px-4 py-3">
          <AuthSlot />
          <Link to="/privacy" className="mt-3 block text-xs text-faint">
            Privacy
          </Link>
        </div>
      </aside>
      <div className="min-w-0">
        <header className="sticky top-0 z-30 border-b border-steel/30 bg-[#070814]/80 backdrop-blur-md lg:hidden">
          <div className="flex items-center justify-between gap-3 px-4 py-3">
            <Link to="/" className="flex min-w-0 items-center gap-2">
              <Mark className="size-7 shrink-0 text-steel" />
              <span className="truncate font-display text-xl tracking-tight">RawVault</span>
            </Link>
            <AuthSlot />
          </div>
        </header>
        <div className="hidden h-14 items-center justify-between border-b border-line px-8 lg:flex">
          <p className="flex items-center gap-2 text-sm text-muted">
            <FolderOpen className="size-4" strokeWidth={1.75} />
            <span className="font-display text-lg text-fg">{section}</span>
          </p>
          <p className="font-display text-sm tracking-widest text-faint">RawVault</p>
        </div>
        <main id="main" className={cn("mx-auto max-w-5xl px-4 py-6 lg:px-8", dock && "pb-24 lg:pb-10")}>
          {children}
        </main>
        <footer className={cn("mx-auto max-w-5xl px-4 pb-8 lg:px-8", dock && "pb-24 lg:pb-8")}>
          <Link to="/privacy" className="text-xs text-faint">
            Privacy
          </Link>
        </footer>
        {dock ? (
          <nav className="dock fixed inset-x-0 bottom-0 z-30 border-t border-steel/30 bg-[#070814]/85 backdrop-blur-md lg:hidden" aria-label="Primary">
            <ul className="grid grid-cols-4">
              {DOCK.map((to) => {
                const folder = FOLDERS.find((item) => item.to === to);
                if (!folder) return null;
                const active = navOn(path, to);
                const Icon = folder.icon;
                return (
                  <li key={to}>
                    <Link
                      to={to}
                      className={cn(
                        "flex h-16 w-full flex-col items-center justify-center gap-0.5 text-xs font-medium",
                        active ? "text-fg" : "text-faint",
                      )}
                      aria-current={active ? "page" : undefined}
                    >
                      <span
                        className={cn(
                          "flex size-8 items-center justify-center rounded-full",
                          active && "foil-fill text-ink",
                        )}
                      >
                        <Icon className="size-5" strokeWidth={1.75} />
                      </span>
                      {folder.label}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </nav>
        ) : null}
      </div>
    </div>
  );
}

export function HouseAd() {
  return (
    <aside className="flex flex-wrap items-center justify-between gap-3 border border-line px-4 py-3">
      <div>
        <p className="text-xs font-medium tracking-widest text-faint uppercase">Advertisement</p>
        <p className="mt-1 text-sm text-muted">Sponsor strip on the free case. Pro clears it.</p>
      </div>
      <Link to="/pricing" className="text-sm font-medium text-steel">
        Remove
      </Link>
    </aside>
  );
}

export function SlabFace({
  year,
  setName,
  player,
  cardNumber,
  parallel,
  caption,
  compact = false,
}: {
  year: string;
  setName: string;
  player: string;
  cardNumber: string;
  parallel: string;
  caption?: string;
  compact?: boolean;
}) {
  return (
    <div className={cn("flex aspect-[3/4] flex-col justify-between overflow-hidden bg-subtle", compact ? "p-3" : "p-4")}>
      <p className="truncate text-xs tracking-widest text-faint uppercase">
        {[year, setName].filter(Boolean).join(" · ") || "Uncatalogued"}
      </p>
      <div className="min-w-0">
        <p className={cn("font-display leading-tight", compact ? "text-xl" : "text-3xl")}>{player || "Unread"}</p>
        <p className="mt-2 truncate text-sm text-muted">
          {[cardNumber ? `#${cardNumber}` : "", parallel || "Base"].filter(Boolean).join(" · ")}
        </p>
      </div>
      <p className="truncate text-xs tracking-widest text-faint uppercase">{caption ?? "RawVault"}</p>
    </div>
  );
}

export function CardPhoto({
  src,
  alt,
  face,
}: {
  src: string | null;
  alt: string;
  face: React.ReactNode;
}) {
  return (
    <div className="panel p-3">
      <div className="overflow-hidden rounded-sm bg-bg">
        {src ? (
          <img src={src} alt={alt} className="card-photo aspect-[3/4] w-full bg-bg object-contain" />
        ) : (
          face
        )}
      </div>
    </div>
  );
}
