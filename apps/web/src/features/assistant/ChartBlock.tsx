import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { AssistantBlock } from '@dms/contracts';
import { formatMoney, formatNumber } from '@dms/i18n';
import { useLanguage } from '@/lib/i18n';

type ChartData = Extract<AssistantBlock, { type: 'chart' }>;

const SERIES = 'var(--color-chart1)';
const GRID = 'var(--color-border)';
const AXIS = 'var(--color-text-muted)';

/**
 * A chart in an answer, drawn like the dashboard's: bars for a ranking
 * (products, distributors), a line for a trend over dates.
 */
export function ChartBlock({ block }: { block: ChartData }) {
  const lang = useLanguage();
  const value = (v: number, compact = false) =>
    block.unit === 'money'
      ? formatMoney(String(v), lang, compact ? { compact: true } : undefined)
      : formatNumber(v, lang);
  const data = block.points.map((p) => ({ name: p.label, value: p.value }));
  const narrow = typeof window !== 'undefined' && window.innerWidth < 640;
  const tooltip = (
    <Tooltip
      cursor={
        block.kind === 'line'
          ? { stroke: AXIS, strokeDasharray: '3 3' }
          : { fill: 'var(--color-primary-soft)' }
      }
      content={<Tip format={(v) => value(v)} />}
    />
  );
  return (
    <figure className="rounded-xl bg-surface p-3 shadow-sm ring-1 ring-border">
      <figcaption className="mb-2 text-sm font-semibold text-text">{block.title}</figcaption>
      {block.kind === 'line' ? (
        <div className="h-56" role="img" aria-label={block.title}>
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
              <CartesianGrid stroke={GRID} vertical={false} />
              <XAxis
                dataKey="name"
                tick={{ fill: AXIS, fontSize: 12 }}
                tickLine={false}
                axisLine={{ stroke: GRID }}
                minTickGap={24}
              />
              <YAxis
                tick={{ fill: AXIS, fontSize: 12 }}
                tickLine={false}
                axisLine={false}
                width={64}
                tickFormatter={(v: number) => value(v, true)}
              />
              {tooltip}
              <Line
                type="monotone"
                dataKey="value"
                stroke={SERIES}
                strokeWidth={2}
                dot={data.length <= 12}
                activeDot={{ r: 5, stroke: 'var(--color-surface)', strokeWidth: 2 }}
                isAnimationActive={false}
              />
            </LineChart>
          </ResponsiveContainer>
        </div>
      ) : (
        <div style={{ height: data.length * 32 + 28 }} role="img" aria-label={block.title}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={data}
              layout="vertical"
              margin={{ top: 0, right: 16, bottom: 0, left: 0 }}
              barCategoryGap={6}
            >
              <CartesianGrid stroke={GRID} horizontal={false} />
              <XAxis
                type="number"
                tick={{ fill: AXIS, fontSize: 12 }}
                tickLine={false}
                axisLine={false}
                tickFormatter={(v: number) => value(v, true)}
              />
              <YAxis
                type="category"
                dataKey="name"
                width={narrow ? 112 : 190}
                tick={{ fill: AXIS, fontSize: 12 }}
                tickLine={false}
                axisLine={{ stroke: GRID }}
              />
              {tooltip}
              <Bar
                dataKey="value"
                fill={SERIES}
                radius={[0, 4, 4, 0]}
                maxBarSize={20}
                isAnimationActive={false}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </figure>
  );
}

function Tip({
  active,
  payload,
  label,
  format,
}: {
  active?: boolean;
  payload?: { value?: number | string }[];
  label?: string | number;
  format: (value: number) => string;
}) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-md border border-border bg-surface px-3 py-2 text-label shadow-md">
      <p className="text-text-muted">{String(label)}</p>
      <p className="font-semibold text-text tabular">{format(Number(payload[0]!.value))}</p>
    </div>
  );
}
