import { Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { money } from "@/lib/rawvault/format";

export function PriceChart({ data }: { data: { label: string; value: number }[] }) {
  if (data.length < 2) {
    return <p className="text-sm text-muted">Not enough of a path to chart.</p>;
  }
  return (
    <div className="h-48 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <XAxis
            dataKey="label"
            tick={{ fill: "var(--color-muted)", fontSize: 12 }}
            axisLine={false}
            tickLine={false}
          />
          <YAxis hide domain={["dataMin", "dataMax"]} />
          <Tooltip
            formatter={(value) => money(typeof value === "number" ? value : Number(value))}
            labelStyle={{ color: "var(--color-muted)" }}
            contentStyle={{
              background: "var(--color-bg)",
              border: "none",
              boxShadow: "var(--shadow-border)",
              borderRadius: 8,
              color: "var(--color-fg)",
            }}
          />
          <Line
            type="monotone"
            dataKey="value"
            stroke="var(--color-steel)"
            strokeWidth={2}
            dot={false}
            isAnimationActive={false}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
