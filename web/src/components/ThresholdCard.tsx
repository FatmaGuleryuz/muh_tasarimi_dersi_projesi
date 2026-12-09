import { useEffect, useState } from "react";
import Card from "./Card";
import { fetchThresholdAnalysis } from "../lib/api";
import type { CostInputs } from "../lib/api";
import { num, pct } from "../lib/format";
import type { ThresholdAnalysis, ThresholdRow } from "../lib/types";

const DEFAULTS: CostInputs = { churn_cost: 1000, intervention_cost: 100, success_rate: 0.3 };
const W = 640;
const H = 200;
const PAD = { l: 8, r: 8, t: 12, b: 24 };

const money = (n: number) => `₺${num(Math.round(n))}`;

function Chart({ rows, best, current }: { rows: ThresholdRow[]; best: number; current: number }) {
  const vals = rows.map((r) => r.net_benefit);
  const lo = Math.min(0, ...vals);
  const hi = Math.max(0, ...vals);
  const x = (t: number) => PAD.l + ((t - rows[0].threshold) / (rows[rows.length - 1].threshold - rows[0].threshold)) * (W - PAD.l - PAD.r);
  const y = (v: number) => PAD.t + (1 - (v - lo) / (hi - lo || 1)) * (H - PAD.t - PAD.b);
  const line = rows.map((r, i) => `${i ? "L" : "M"}${x(r.threshold).toFixed(1)},${y(r.net_benefit).toFixed(1)}`).join(" ");
  const marker = (t: number, cls: string, label: string) => {
    const r = rows.find((row) => row.threshold === t);
    if (!r) return null;
    return (
      <g>
        <line x1={x(t)} x2={x(t)} y1={PAD.t} y2={H - PAD.b} className={cls} strokeDasharray="3 3" />
        <circle cx={x(t)} cy={y(r.net_benefit)} r={4} className={cls.replace("stroke-", "fill-")} />
        <text x={x(t)} y={H - 6} textAnchor="middle" className={`text-[10px] font-semibold ${cls.replace("stroke-", "fill-")}`}>{label}</text>
      </g>
    );
  };
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label="Eşiğe göre net kazanç grafiği">
      <line x1={PAD.l} x2={W - PAD.r} y1={y(0)} y2={y(0)} className="stroke-line" />
      <path d={line} fill="none" className="stroke-forest" strokeWidth={2} />
      {marker(current, "stroke-ink-3", `Mevcut ${pct(current, 0)}`)}
      {best !== current && marker(best, "stroke-sage", `En kârlı ${pct(best, 0)}`)}
    </svg>
  );
}

function NumberField({ label, value, onChange, min, max, step, suffix }: {
  label: string; value: number; onChange: (v: number) => void; min: number; max: number; step: number; suffix?: string;
}) {
  return (
    <label className="flex flex-col gap-1 text-xs">
      <span className="font-semibold text-ink-2">{label}</span>
      <span className="flex items-center gap-1.5">
        <input
          type="number" min={min} max={max} step={step} value={value}
          onChange={(e) => {
            const n = Number(e.target.value);
            if (e.target.value !== "" && Number.isFinite(n) && n >= min && n <= max) onChange(n);
          }}
          className="focus-ring num w-28 rounded border border-line bg-surface px-2 py-1.5"
        />
        {suffix && <span className="text-ink-3">{suffix}</span>}
      </span>
    </label>
  );
}

/** Maliyet varsayımlarına göre müdahale için en kârlı risk eşiğini bulur ve mevcut eşikle karşılaştırır. */
export default function ThresholdCard() {
  const [inputs, setInputs] = useState<CostInputs>(DEFAULTS);
  const [data, setData] = useState<ThresholdAnalysis | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => {
      fetchThresholdAnalysis(inputs, ctrl.signal)
        .then((r) => {
          setData(r);
          setError(null);
        })
        .catch((e: Error) => {
          if (e.name !== "AbortError") setError(e.message);
        });
    }, 250);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [inputs]);

  const set = (k: keyof CostInputs) => (v: number) => setInputs((s) => ({ ...s, [k]: v }));
  const gain = data ? data.best.net_benefit - data.current.net_benefit : 0;

  return (
    <Card
      title="Maliyet bazlı eşik analizi"
      subtitle="Hangi risk eşiğinin üstündeki müşterilere müdahale etmek en kârlı? Test setindeki gerçek sonuçlarla hesaplanır."
    >
      <div className="flex flex-wrap gap-6">
        <NumberField label="Bir müşteriyi kaybetmenin maliyeti" value={inputs.churn_cost} onChange={set("churn_cost")} min={1} max={1_000_000} step={100} suffix="₺" />
        <NumberField label="Müşteri başına müdahale maliyeti" value={inputs.intervention_cost} onChange={set("intervention_cost")} min={0} max={1_000_000} step={10} suffix="₺" />
        <NumberField label="Müdahalenin başarı oranı" value={Math.round(inputs.success_rate * 100)} onChange={(v) => set("success_rate")(v / 100)} min={1} max={100} step={5} suffix="%" />
      </div>

      {error && <p className="mt-6 text-sm text-brick">Analiz hesaplanamadı: {error}</p>}
      {!error && !data && <p className="mt-6 text-sm text-ink-2">Hesaplanıyor…</p>}
      {!error && data && (
        <div aria-live="polite">
          <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Stat title={`Mevcut eşik (${pct(data.current_threshold, 0)})`} row={data.current} />
            <Stat title={`En kârlı eşik (${pct(data.best.threshold, 0)})`} row={data.best} highlight />
            <div className="rounded border border-line p-4">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-ink-3">Fark</p>
              <p className={`num mt-1 text-xl font-bold ${gain > 0 ? "text-sage" : "text-ink-2"}`}>{gain > 0 ? "+" : ""}{money(gain)}</p>
              <p className="mt-1 text-xs text-ink-2">
                {gain > 0
                  ? `Eşiği ${pct(data.best.threshold, 0)} yapmak ${num(data.customers)} müşterilik test setinde bu kadar daha fazla kazanç sağlar.`
                  : "Mevcut eşik bu varsayımlarla zaten en kârlı seçenek."}
              </p>
            </div>
          </div>
          <div className="mt-6">
            <Chart rows={data.rows} best={data.best.threshold} current={data.current_threshold} />
          </div>
          <p className="mt-2 text-[11px] text-ink-3">
            Net kazanç = yakalanan gerçek kayıp × başarı oranı × kayıp maliyeti − müdahale edilen müşteri × müdahale maliyeti.
          </p>
        </div>
      )}
    </Card>
  );
}

function Stat({ title, row, highlight = false }: { title: string; row: ThresholdRow; highlight?: boolean }) {
  return (
    <div className={`rounded border p-4 ${highlight ? "border-sage/40 bg-sage/5" : "border-line"}`}>
      <p className="text-[11px] font-semibold uppercase tracking-wider text-ink-3">{title}</p>
      <p className="num mt-1 text-xl font-bold text-forest">{money(row.net_benefit)}</p>
      <p className="mt-1 text-xs text-ink-2">
        {num(row.targeted)} müşteriye müdahale · {num(row.caught)} gerçek kayıp yakalanır (kayıpların {pct(row.recall, 0)}'i)
      </p>
    </div>
  );
}
