import { Outlet, createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/packs")({
  component: PacksLayout,
});

function PacksLayout() {
  return <Outlet />;
}
