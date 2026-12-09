import { createFileRoute } from "@tanstack/react-router";
import { ResultView } from "@/components/result-view";
import { Shell } from "@/components/shell";
import { lukaSpecimen } from "@/lib/rawvault/sample";

export const Route = createFileRoute("/sample")({
  component: SamplePage,
});

function SamplePage() {
  return (
    <Shell>
      <ResultView scan={lukaSpecimen()} sample />
    </Shell>
  );
}
