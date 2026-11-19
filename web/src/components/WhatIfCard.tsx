import { useEffect, useState } from "react";
import { RotateCcw } from "lucide-react";
import Card from "./Card";
import Button from "./Button";
import RiskBadge from "./RiskBadge";
import { PAYMENTS, Row, Segment } from "../pages/ChurnPrediction";
import { whatIf } from "../lib/api";
import { dec, pct } from "../lib/format";
import type { ContractType, InternetService, PredictRequest, WhatIfResponse } from "../lib/types";

const CONTRACTS: { value: ContractType; label: string }[] = [
  { value: "Month-to-month", label: "Aylık" },
  { value: "One year", label: "1 yıl" },
  { value: "Two year", label: "2 yıl" },
];
const INTERNET: { value: InternetService; label: string }[] = [
  { value: "DSL", label: "DSL" },
  { value: "Fiber optic", label: "Fiber" },
  { value: "No", label: "Yok" },
];
const YES_NO = [
  { value: true, label: "Var" },
  { value: false, label: "Yok" },
];

/** Müşterinin gerçek verisi üzerinde alanları değiştirip kayıp olasılığının nasıl değiştiğini gösterir. */
export default function WhatIfCard({ customerId, initial }: { customerId: string; initial: PredictRequest }) {
  const [form, setForm] = useState<PredictRequest>(initial);
  const [result, setResult] = useState<WhatIfResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const noNet = form.internet_service === "No";
  const changed = JSON.stringify(form) !== JSON.stringify(initial);

  const set = <K extends keyof PredictRequest>(k: K, v: PredictRequest[K]) => setForm((f) => ({ ...f, [k]: v }));

  useEffect(() => {
    const ctrl = new AbortController();
    setLoading(true);
    const timer = setTimeout(() => {
      const body = noNet ? { ...form, tech_support: false, online_security: false } : form;
      whatIf(customerId, body, ctrl.signal)
        .then((r) => {
          setResult(r);
          setError(null);
          setLoading(false);
        })
        .catch((e: Error) => {
          if (e.name === "AbortError") return;
          setError(e.message);
          setLoading(false);
        });
    }, 250);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [customerId, form, noNet]);

  const delta = result?.delta ?? 0;
  const deltaColor = Math.abs(delta) < 0.005 ? "text-ink-2" : delta < 0 ? "text-sage" : "text-brick";

  return (
    <Card
      title="Ne olursa? Simülasyonu"
      subtitle="Bu müşterinin değerlerini değiştirin; model kayıp olasılığını yeniden hesaplasın"
      action={<Button variant="secondary" icon={RotateCcw} onClick={() => setForm(initial)} disabled={!changed}>Sıfırla</Button>}
    >
      <div className="grid grid-cols-1 gap-8 lg:grid-cols-2">
        <div>
          <Row title="Sözleşme">
            <Segment label="Sözleşme" options={CONTRACTS} value={form.contract} onChange={(v) => set("contract", v)} />
          </Row>
          <Row title="Müşteri olma süresi" hint={`${form.tenure} ay`} htmlFor="wi-tenure">
            <input id="wi-tenure" type="range" min={0} max={72} value={form.tenure}
              onChange={(e) => set("tenure", Number(e.target.value))} className="w-40 accent-forest" />
          </Row>
          <Row title="Aylık ücret" hint={`₺${dec(form.monthly_charges, 2)}`} htmlFor="wi-charges">
            <input id="wi-charges" type="range" min={18} max={120} step={0.5} value={form.monthly_charges}
              onChange={(e) => set("monthly_charges", Number(e.target.value))} className="w-40 accent-forest" />
          </Row>
          <Row title="İnternet hizmeti">
            <Segment label="İnternet hizmeti" options={INTERNET} value={form.internet_service} onChange={(v) => set("internet_service", v)} />
          </Row>
          <Row title="Teknik destek">
            <Segment label="Teknik destek" options={YES_NO} value={noNet ? false : form.tech_support} disabled={noNet} onChange={(v) => set("tech_support", v)} />
          </Row>
          <Row title="Çevrimiçi güvenlik">
            <Segment label="Çevrimiçi güvenlik" options={YES_NO} value={noNet ? false : form.online_security} disabled={noNet} onChange={(v) => set("online_security", v)} />
          </Row>
          <Row title="Ödeme yöntemi">
            <select aria-label="Ödeme yöntemi" value={form.payment_method}
              onChange={(e) => set("payment_method", e.target.value as PredictRequest["payment_method"])}
              className="focus-ring rounded border border-line bg-surface px-2 py-1 text-xs">
              {PAYMENTS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
            </select>
          </Row>
        </div>

        <div aria-live="polite" className={loading ? "opacity-60 transition-opacity" : "transition-opacity"}>
          {error && <p className="text-sm text-brick">Simülasyon hesaplanamadı: {error}</p>}
          {!error && !result && <p className="text-sm text-ink-2">Hesaplanıyor…</p>}
          {!error && result && (
            <>
              <div className="flex items-end gap-6">
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-ink-3">Şu an</p>
                  <p className="num mt-1 text-xl font-semibold text-ink-2">{pct(result.baseline_probability)}</p>
                </div>
                <span className="pb-1 text-ink-3">→</span>
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-ink-3">Senaryo</p>
                  <p className="num mt-1 text-3xl font-bold text-forest">{pct(result.probability)}</p>
                </div>
                <p className={`num pb-1 text-sm font-bold ${deltaColor}`}>
                  {delta > 0 ? "+" : delta < 0 ? "−" : "±"}{dec(Math.abs(delta) * 100, 1)} puan
                </p>
              </div>
              <div className="mt-3"><RiskBadge level={result.risk} probability={result.probability} /></div>

              <p className="mt-6 text-[11px] font-semibold uppercase tracking-wider text-ink-3">Senaryodaki başlıca etkenler</p>
              <ul className="mt-2 flex flex-col gap-1.5 text-xs">
                {result.drivers.map((d) => (
                  <li key={d.feature} className="flex justify-between gap-4">
                    <span>{d.label}</span>
                    <span className={`num font-semibold ${d.contribution > 0 ? "text-brick" : "text-sage"}`}>
                      {d.contribution > 0 ? "↑ riski artırıyor" : "↓ riski azaltıyor"}
                    </span>
                  </li>
                ))}
              </ul>

              <p className="mt-6 text-[11px] font-semibold uppercase tracking-wider text-ink-3">Bu senaryo için öneri</p>
              <p className="mt-1 text-sm text-ink">{result.action}</p>
            </>
          )}
        </div>
      </div>
    </Card>
  );
}
