import { useCallback, useEffect, useRef, useState } from "react";
import { Download, Eye, FileUp, Shuffle } from "lucide-react";
import Button from "../components/Button";
import Card from "../components/Card";
import KpiCard from "../components/KpiCard";
import PageHeader from "../components/PageHeader";
import RiskBadge from "../components/RiskBadge";
import { BATCH_SAMPLE_URL, batchPredict, fetchCustomer, fetchCustomers } from "../lib/api";
import { num, pct } from "../lib/format";
import { PAYMENTS } from "./ChurnPrediction";
import type { BatchResult, CustomerDetail, RiskLevel } from "../lib/types";

const PAGE = 50;
const INTERNET: Record<string, string> = { DSL: "DSL", "Fiber optic": "Fiber", No: "Yok" };
const payLabel = (v: string) => PAYMENTS.find((p) => p.value === v)?.label ?? v;
const FILTERS: { value: RiskLevel | ""; label: string }[] = [
  { value: "", label: "Tümü" },
  { value: "high", label: "Yüksek" },
  { value: "mid", label: "Orta" },
  { value: "low", label: "Düşük" },
];

/* ---------- Tahmin oyunu: kullanıcı vs model vs gerçek ---------- */

interface Score { you: number; model: number; rounds: number }

function GuessGame() {
  const [ids, setIds] = useState<string[]>([]);
  const [c, setC] = useState<CustomerDetail | null>(null);
  const [guess, setGuess] = useState(50);
  const [revealed, setRevealed] = useState(false);
  const [score, setScore] = useState<Score>({ you: 0, model: 0, rounds: 0 });
  const [error, setError] = useState<string | null>(null);

  const next = useCallback((pool: string[]) => {
    if (!pool.length) return;
    setRevealed(false);
    setGuess(50);
    fetchCustomer(pool[Math.floor(Math.random() * pool.length)]).then(setC).catch((e: Error) => setError(e.message));
  }, []);

  useEffect(() => {
    fetchCustomers({ limit: 1000 })
      .then((d) => {
        const pool = d.customers.map((x) => x.customer_id);
        setIds(pool);
        next(pool);
      })
      .catch((e: Error) => setError(e.message));
  }, [next]);

  const reveal = () => {
    if (!c) return;
    const actual = c.actual_churn ? 1 : 0;
    const youErr = Math.abs(guess / 100 - actual);
    const modelErr = Math.abs(c.probability - actual);
    setScore((s) => ({
      rounds: s.rounds + 1,
      you: s.you + (youErr <= modelErr ? 1 : 0),
      model: s.model + (modelErr <= youErr ? 1 : 0),
    }));
    setRevealed(true);
  };

  if (error) return <Card title="Tahmin oyunu"><p className="text-sm text-brick">Müşteri alınamadı: {error}</p></Card>;

  const youWin = c && revealed && Math.abs(guess / 100 - (c.actual_churn ? 1 : 0)) < Math.abs(c.probability - (c.actual_churn ? 1 : 0));

  return (
    <Card
      title="Sen mi, model mi? Tahmin oyunu"
      subtitle="Modelin eğitimde görmediği gerçek bir müşteri. Ayrılma olasılığını tahmin et, sonra model ve gerçek sonuçla karşılaştır."
      action={
        <span className="num whitespace-nowrap text-xs font-semibold text-ink-2">
          Skor — Sen {score.you} · Model {score.model} ({score.rounds} tur)
        </span>
      }
    >
      {!c ? (
        <p className="text-sm text-ink-2">Yükleniyor…</p>
      ) : (
        <div className="grid gap-6 lg:grid-cols-2">
          <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm">
            <dt className="text-ink-2">Müşteri</dt><dd className="num font-semibold">{c.customer_id}</dd>
            <dt className="text-ink-2">Sözleşme</dt><dd className="font-semibold">{c.contract ?? "—"}</dd>
            <dt className="text-ink-2">Abonelik süresi</dt><dd className="num font-semibold">{c.tenure_months ?? "—"} ay</dd>
            <dt className="text-ink-2">Aylık ücret</dt><dd className="num font-semibold">${c.monthly_charges?.toFixed(2) ?? "—"}</dd>
            <dt className="text-ink-2">İnternet</dt><dd className="font-semibold">{c.scenario ? INTERNET[c.scenario.internet_service] : "—"}</dd>
            <dt className="text-ink-2">Teknik destek</dt><dd className="font-semibold">{c.scenario ? (c.scenario.tech_support ? "Var" : "Yok") : "—"}</dd>
            <dt className="text-ink-2">Ödeme</dt><dd className="font-semibold">{c.scenario ? payLabel(c.scenario.payment_method) : "—"}</dd>
            <dt className="text-ink-2">65 yaş üstü</dt><dd className="font-semibold">{c.scenario ? (c.scenario.senior_citizen ? "Evet" : "Hayır") : "—"}</dd>
          </dl>

          <div className="flex flex-col gap-4">
            <label htmlFor="guess" className="text-sm font-medium">
              Senin tahminin: <span className="num font-bold text-forest">%{guess}</span> ayrılır
            </label>
            <input
              id="guess" type="range" min={0} max={100} step={5} value={guess} disabled={revealed}
              onChange={(e) => setGuess(Number(e.target.value))} className="accent-forest"
            />
            {!revealed ? (
              <Button icon={Eye} onClick={reveal}>Sonucu göster</Button>
            ) : (
              <div className="flex flex-col gap-3 rounded border border-line bg-canvas p-4 text-sm">
                <div className="flex justify-between"><span>Senin tahminin</span><span className="num font-bold">%{guess}</span></div>
                <div className="flex justify-between"><span>Model (XGBoost)</span><RiskBadge level={c.risk} probability={c.probability} /></div>
                <div className="flex justify-between">
                  <span>Gerçekte</span>
                  <span className={`font-bold ${c.actual_churn ? "text-brick" : "text-sage"}`}>{c.actual_churn ? "Ayrıldı" : "Kaldı"}</span>
                </div>
                <p className="text-xs text-ink-2">Modelin gördüğü ana neden: <b>{c.reason}</b></p>
                <p className="font-semibold text-forest">{youWin ? "Bu turu sen kazandın!" : "Bu turda model daha yakındı."}</p>
                <Button variant="secondary" icon={Shuffle} onClick={() => next(ids)}>Yeni müşteri</Button>
              </div>
            )}
          </div>
        </div>
      )}
    </Card>
  );
}

/* ---------- CSV yükleyip toplu tahmin ---------- */

function toCsv(r: BatchResult): string {
  const esc = (s: string) => `"${s.replace(/"/g, '""')}"`;
  const head = ["Müşteri ID", "Kayıp Olasılığı (%)", "Risk", "Ana Neden", "Önerilen Aksiyon", "Gerçek"];
  const lines = r.customers.map((c) => [
    esc(c.customer_id), (c.probability * 100).toFixed(1), c.risk, esc(c.reason), esc(c.action),
    c.actual_churn === undefined ? "" : c.actual_churn ? "Ayrıldı" : "Kaldı",
  ].join(","));
  return "﻿" + [head.join(","), ...lines].join("\n");
}

function BatchUpload() {
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [res, setRes] = useState<BatchResult | null>(null);
  const [filter, setFilter] = useState<RiskLevel | "">("");
  const [shown, setShown] = useState(PAGE);

  const upload = (f: File) => {
    setFile(f.name);
    setBusy(true);
    setError(null);
    setRes(null);
    batchPredict(f)
      .then((r) => { setRes(r); setShown(PAGE); setFilter(""); })
      .catch((e: Error) => setError(e.message))
      .finally(() => setBusy(false));
  };

  const download = () => {
    if (!res) return;
    const url = URL.createObjectURL(new Blob([toCsv(res)], { type: "text/csv;charset=utf-8" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: "tahmin_sonuclari.csv" });
    a.click();
    URL.revokeObjectURL(url);
  };

  const rows = res ? res.customers.filter((c) => !filter || c.risk === filter) : [];
  const hasActual = res?.summary.accuracy !== undefined;

  return (
    <>
      <Card
        title="Kendi müşteri listeni yükle"
        subtitle="Telco biçiminde bir CSV yükle; her müşteri için kayıp olasılığı, ana neden ve önerilen aksiyon hesaplanır."
      >
        <div
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) upload(f); }}
          className="flex flex-col items-center gap-3 rounded border-2 border-dashed border-line bg-canvas px-6 py-10 text-center"
        >
          <FileUp size={28} className="text-forest" />
          <p className="text-sm font-medium">{busy ? `${file} işleniyor…` : file ? `Son dosya: ${file}` : "CSV dosyasını buraya sürükle"}</p>
          <div className="flex flex-wrap justify-center gap-3">
            <Button icon={FileUp} onClick={() => input.current?.click()} disabled={busy}>Dosya seç</Button>
            <a href={BATCH_SAMPLE_URL} className="inline-flex items-center gap-2 rounded border border-line bg-surface px-3 py-2 text-xs font-semibold hover:bg-canvas">
              <Download size={14} /> Örnek dosyayı indir
            </a>
          </div>
          <input
            ref={input} type="file" accept=".csv,text/csv" className="hidden"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) upload(f); e.target.value = ""; }}
          />
          <p className="max-w-xl text-xs text-ink-2">
            Zorunlu sütunlar: <b>Contract</b>, <b>tenure</b>, <b>MonthlyCharges</b>. İsteğe bağlı: customerID, InternetService,
            TechSupport, PaymentMethod ve diğer Telco sütunları (eksikler veri setinin tipik değeriyle doldurulur).
            <b> Churn</b> sütunu varsa modelin bu dosyadaki doğruluğu da gösterilir. En fazla 5.000 satır, 2 MB.
          </p>
        </div>
        {error && <p role="alert" className="mt-4 rounded border border-brick/30 bg-brick/10 px-4 py-3 text-sm text-brick">Dosya işlenemedi: {error}</p>}
      </Card>

      {res && (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <KpiCard label="Müşteri" value={num(res.summary.total)} />
            <KpiCard label="Yüksek risk" value={num(res.summary.high)} tone="danger">
              Orta: {num(res.summary.mid)} · Düşük: {num(res.summary.low)}
            </KpiCard>
            <KpiCard label="Ort. kayıp olasılığı" value={pct(res.summary.avg_probability)} tone="amber" />
            {hasActual ? (
              <KpiCard label="Model doğruluğu" value={pct(res.summary.accuracy!)} tone="sage">
                Gerçek kayıp oranı {pct(res.summary.actual_churn_rate!)} · eşik %50
              </KpiCard>
            ) : (
              <KpiCard label="Model doğruluğu" value="—" tone="sage">Dosyada Churn sütunu yok</KpiCard>
            )}
          </div>

          <Card
            title="Tahmin sonuçları"
            subtitle={`${num(rows.length)} müşteri, olasılığa göre sıralı`}
            flush
            action={<Button variant="secondary" icon={Download} onClick={download}>Sonuçları indir</Button>}
          >
            <div role="radiogroup" aria-label="Risk filtresi" className="flex gap-2 border-b border-line px-6 py-3">
              {FILTERS.map((f) => (
                <button
                  key={f.value} type="button" role="radio" aria-checked={filter === f.value}
                  onClick={() => { setFilter(f.value); setShown(PAGE); }}
                  className={`rounded px-3 py-1.5 text-xs font-semibold ${filter === f.value ? "bg-forest text-white" : "text-ink-2 hover:bg-canvas"}`}
                >
                  {f.label}
                </button>
              ))}
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="text-[11px] uppercase tracking-wider text-ink-3">
                  <tr className="border-b border-line">
                    <th className="px-6 py-3">Müşteri</th><th className="px-6 py-3">Risk</th>
                    <th className="px-6 py-3">Ana neden</th><th className="px-6 py-3">Önerilen aksiyon</th>
                    {hasActual && <th className="px-6 py-3">Gerçek</th>}
                  </tr>
                </thead>
                <tbody>
                  {rows.slice(0, shown).map((c) => (
                    <tr key={c.customer_id} className="border-b border-line last:border-0">
                      <td className="num px-6 py-3 font-semibold">{c.customer_id}</td>
                      <td className="px-6 py-3"><RiskBadge level={c.risk} probability={c.probability} /></td>
                      <td className="px-6 py-3">{c.reason}</td>
                      <td className="px-6 py-3 text-ink-2">{c.action}</td>
                      {hasActual && (
                        <td className={`px-6 py-3 font-semibold ${c.actual_churn ? "text-brick" : "text-sage"}`}>
                          {c.actual_churn ? "Ayrıldı" : "Kaldı"}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {rows.length > shown && (
              <div className="border-t border-line px-6 py-3 text-center">
                <Button variant="ghost" onClick={() => setShown((s) => s + PAGE)}>Daha fazla göster ({num(rows.length - shown)} kaldı)</Button>
              </div>
            )}
          </Card>
        </>
      )}
    </>
  );
}

export default function UploadPredict() {
  return (
    <>
      <PageHeader title="Yükle ve Tahmin Et" badge="Telco modeli · XGBoost" />
      <main className="mx-auto flex max-w-7xl flex-col gap-6 p-8">
        <GuessGame />
        <BatchUpload />
      </main>
    </>
  );
}
