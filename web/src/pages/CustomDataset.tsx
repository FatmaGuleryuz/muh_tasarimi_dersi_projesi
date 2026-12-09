import { useRef, useState } from "react";
import { Download, FileUp, Play, RotateCcw } from "lucide-react";
import Button from "../components/Button";
import Card from "../components/Card";
import KpiCard from "../components/KpiCard";
import PageHeader from "../components/PageHeader";
import RiskBadge from "../components/RiskBadge";
import { customInspect, customPredict, customTrain } from "../lib/api";
import { dec, num, pct } from "../lib/format";
import type { CustomInspect, CustomPredictResult, CustomRow, CustomTrainResult } from "../lib/types";

const KIND_LABEL = { numeric: "Sayısal", categorical: "Kategorik", text: "Metin (kullanılmaz)" } as const;
const PAGE = 50;

function FilePick({ label, busy, onFile }: { label: string; busy: boolean; onFile: (f: File) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <>
      <Button icon={FileUp} onClick={() => ref.current?.click()} disabled={busy}>{busy ? "İşleniyor…" : label}</Button>
      <input
        ref={ref} type="file" accept=".csv,text/csv" className="hidden"
        onChange={(e) => { const f = e.target.files?.[0]; if (f) onFile(f); e.target.value = ""; }}
      />
    </>
  );
}

function ErrorBox({ msg }: { msg: string | null }) {
  return msg ? <p role="alert" className="rounded border border-brick/30 bg-brick/10 px-4 py-3 text-sm text-brick">{msg}</p> : null;
}

function download(rows: CustomRow[], name: string) {
  const esc = (s: string) => `"${s.replace(/"/g, '""')}"`;
  const lines = rows.map((r) => [
    esc(r.customer_id), (r.probability * 100).toFixed(1), r.risk, esc(r.reason),
    r.actual === undefined ? "" : r.actual ? "Ayrıldı" : "Kaldı",
  ].join(","));
  const csv = "﻿" + ["Müşteri,Kayıp Olasılığı (%),Risk,Ana Neden,Gerçek", ...lines].join("\n");
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  Object.assign(document.createElement("a"), { href: url, download: name }).click();
  URL.revokeObjectURL(url);
}

function RowsTable({ rows }: { rows: CustomRow[] }) {
  const [shown, setShown] = useState(PAGE);
  const hasActual = rows.some((r) => r.actual !== undefined);
  return (
    <>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="text-[11px] uppercase tracking-wider text-ink-3">
            <tr className="border-b border-line">
              <th className="px-6 py-3">Müşteri</th><th className="px-6 py-3">Risk</th><th className="px-6 py-3">Ana neden</th>
              {hasActual && <th className="px-6 py-3">Gerçek</th>}
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, shown).map((r, i) => (
              <tr key={`${r.customer_id}-${i}`} className="border-b border-line last:border-0">
                <td className="num px-6 py-3 font-semibold">{r.customer_id}</td>
                <td className="px-6 py-3"><RiskBadge level={r.risk} probability={r.probability} /></td>
                <td className="px-6 py-3">{r.reason}</td>
                {hasActual && (
                  <td className={`px-6 py-3 font-semibold ${r.actual ? "text-brick" : "text-sage"}`}>
                    {r.actual === undefined ? "—" : r.actual ? "Ayrıldı" : "Kaldı"}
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
    </>
  );
}

export default function CustomDataset() {
  const [fileName, setFileName] = useState<string | null>(null);
  const [info, setInfo] = useState<CustomInspect | null>(null);
  const [target, setTarget] = useState("");
  const [positive, setPositive] = useState("");
  const [idCol, setIdCol] = useState("");
  const [exclude, setExclude] = useState<string[]>([]);
  const [model, setModel] = useState<CustomTrainResult | null>(null);
  const [pred, setPred] = useState<CustomPredictResult | null>(null);
  const [busy, setBusy] = useState<"inspect" | "train" | "predict" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const run = <T,>(kind: typeof busy, p: Promise<T>, ok: (v: T) => void) => {
    setBusy(kind);
    setError(null);
    p.then(ok).catch((e: Error) => setError(e.message)).finally(() => setBusy(null));
  };

  const onUpload = (f: File) => run("inspect", customInspect(f), (r) => {
    setFileName(f.name);
    setInfo(r);
    setTarget(r.suggested_target ?? "");
    setPositive("");
    setIdCol(r.suggested_id ?? "");
    setExclude([]);
    setModel(null);
    setPred(null);
  });

  const targetCol = info?.columns.find((c) => c.name === target);
  const onTrain = () => {
    if (!info || !target) return;
    run("train", customTrain({ token: info.token, target, positive: positive || null, id_column: idCol || null, exclude }), (r) => {
      setModel(r);
      setPred(null);
    });
  };

  const reset = () => { setInfo(null); setModel(null); setPred(null); setFileName(null); setError(null); };

  return (
    <>
      <PageHeader title="Kendi Verinle Eğit" badge={model ? `${model.best_label} · ROC-AUC ${dec(model.models.find((m) => m.key === model.best)!.roc_auc)}` : undefined}>
        {info && <Button variant="secondary" icon={RotateCcw} onClick={reset}>Baştan başla</Button>}
      </PageHeader>

      <main className="mx-auto flex max-w-7xl flex-col gap-6 p-8">
        <ErrorBox msg={error} />

        {/* 1. Yükle */}
        <Card
          title="1. Veri setini yükle"
          subtitle="Herhangi bir müşteri kaybı CSV'si: her satır bir müşteri, bir sütun ayrılıp ayrılmadığını (2 farklı değer) göstersin."
        >
          <div className="flex flex-wrap items-center gap-4">
            <FilePick label={info ? "Başka dosya seç" : "CSV dosyası seç"} busy={busy === "inspect"} onFile={onUpload} />
            <p className="text-xs text-ink-2">
              {info ? <>Yüklendi: <b>{fileName}</b> · {num(info.rows)} satır, {info.columns.length} sütun</>
                : "En fazla 20.000 satır, 100 sütun, 5 MB. Veri yalnızca sunucu belleğinde tutulur."}
            </p>
          </div>
        </Card>

        {/* 2. Sütunları ayarla */}
        {info && (
          <Card title="2. Hedefi ve sütunları seç" subtitle="Model, hedef sütundaki 'ayrıldı' değerini tahmin etmeyi öğrenir." flush>
            <div className="grid gap-4 border-b border-line px-6 py-4 sm:grid-cols-3">
              <label className="flex flex-col gap-1 text-xs font-semibold text-ink-2">
                Hedef sütun (ayrıldı mı?)
                <select value={target} onChange={(e) => { setTarget(e.target.value); setPositive(""); }} className="rounded border border-line bg-surface px-2 py-2 text-sm text-ink">
                  <option value="">Seçin…</option>
                  {info.columns.filter((c) => c.binary).map((c) => <option key={c.name} value={c.name}>{c.name}</option>)}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-xs font-semibold text-ink-2">
                "Ayrıldı" anlamına gelen değer
                <select value={positive} onChange={(e) => setPositive(e.target.value)} disabled={!targetCol} className="rounded border border-line bg-surface px-2 py-2 text-sm text-ink">
                  <option value="">Otomatik</option>
                  {targetCol?.examples.map((v) => <option key={v} value={v}>{v}</option>)}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-xs font-semibold text-ink-2">
                Müşteri ID sütunu (isteğe bağlı)
                <select value={idCol} onChange={(e) => setIdCol(e.target.value)} className="rounded border border-line bg-surface px-2 py-2 text-sm text-ink">
                  <option value="">Yok (satır numarası)</option>
                  {info.columns.filter((c) => c.name !== target).map((c) => <option key={c.name} value={c.name}>{c.name}</option>)}
                </select>
              </label>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="text-[11px] uppercase tracking-wider text-ink-3">
                  <tr className="border-b border-line">
                    <th className="px-6 py-3">Kullan</th><th className="px-6 py-3">Sütun</th><th className="px-6 py-3">Tür</th>
                    <th className="px-6 py-3">Farklı değer</th><th className="px-6 py-3">Boş</th><th className="px-6 py-3">Örnekler</th>
                  </tr>
                </thead>
                <tbody>
                  {info.columns.map((c) => {
                    const role = c.name === target ? "Hedef" : c.name === idCol ? "ID" : null;
                    const usable = !role && c.kind !== "text" && !c.id_like;
                    return (
                      <tr key={c.name} className={`border-b border-line last:border-0 ${role ? "bg-canvas" : ""}`}>
                        <td className="px-6 py-2.5">
                          {role ? <span className="text-xs font-bold text-forest">{role}</span> : (
                            <input
                              type="checkbox" aria-label={`${c.name} sütununu kullan`} disabled={!usable}
                              checked={usable && !exclude.includes(c.name)}
                              onChange={(e) => setExclude((x) => e.target.checked ? x.filter((n) => n !== c.name) : [...x, c.name])}
                              className="accent-forest"
                            />
                          )}
                        </td>
                        <td className="px-6 py-2.5 font-semibold">{c.name}</td>
                        <td className="px-6 py-2.5 text-ink-2">{c.id_like && !role ? "Kimlik benzeri (kullanılmaz)" : KIND_LABEL[c.kind]}</td>
                        <td className="num px-6 py-2.5">{num(c.unique)}</td>
                        <td className="num px-6 py-2.5">{num(c.missing)}</td>
                        <td className="max-w-xs truncate px-6 py-2.5 text-ink-2">{c.examples.join(", ")}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="flex items-center gap-4 border-t border-line px-6 py-4">
              <Button icon={Play} onClick={onTrain} disabled={!target || busy !== null}>{busy === "train" ? "Eğitiliyor…" : "Modeli eğit"}</Button>
              <p className="text-xs text-ink-2">Lojistik Regresyon, Random Forest ve XGBoost denenir; verinin %20'si test için ayrılır, ROC-AUC'si en yüksek model seçilir.</p>
            </div>
          </Card>
        )}

        {/* 3. Sonuçlar */}
        {model && (
          <>
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <KpiCard label="En iyi model" value={model.best_label} />
              <KpiCard label="ROC-AUC (test)" value={dec(model.models.find((m) => m.key === model.best)!.roc_auc)} tone="sage" />
              <KpiCard label="Kayıp oranı" value={pct(model.churn_rate)} tone="danger">"{model.positive}" değeri ayrıldı sayıldı</KpiCard>
              <KpiCard label="Eğitim / test" value={`${num(model.train_rows)} / ${num(model.test_rows)}`} tone="amber">
                {model.features.numeric.length + model.features.categorical.length} özellik
                {model.features.skipped.length > 0 && ` · atlanan: ${model.features.skipped.join(", ")}`}
              </KpiCard>
            </div>

            <div className="grid gap-6 lg:grid-cols-2">
              <Card title="Model karşılaştırması" subtitle="Test kümesinde, eşik %50" flush>
                <table className="w-full text-left text-sm">
                  <thead className="text-[11px] uppercase tracking-wider text-ink-3">
                    <tr className="border-b border-line">
                      <th className="px-6 py-3">Model</th><th className="px-4 py-3">ROC-AUC</th><th className="px-4 py-3">Kesinlik</th>
                      <th className="px-4 py-3">Duyarlılık</th><th className="px-4 py-3">F1</th>
                    </tr>
                  </thead>
                  <tbody>
                    {model.models.map((m) => (
                      <tr key={m.key} className={`border-b border-line last:border-0 ${m.key === model.best ? "font-bold text-forest" : ""}`}>
                        <td className="px-6 py-3">{m.label}</td>
                        <td className="num px-4 py-3">{dec(m.roc_auc)}</td><td className="num px-4 py-3">{dec(m.precision)}</td>
                        <td className="num px-4 py-3">{dec(m.recall)}</td><td className="num px-4 py-3">{dec(m.f1)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Card>

              <Card title="Kaybı en çok etkileyen sütunlar" subtitle={`${model.best_label} modelinin test kümesindeki ortalama katkı payı`}>
                <ul className="flex flex-col gap-3">
                  {model.importance.map((f) => (
                    <li key={f.column} className="flex items-center gap-3 text-sm">
                      <span className="w-40 shrink-0 truncate font-medium" title={f.column}>{f.column}</span>
                      <span className="h-2 flex-1 rounded bg-canvas">
                        <span className="block h-2 rounded bg-forest" style={{ width: `${Math.max(f.share / model.importance[0].share, 0.02) * 100}%` }} />
                      </span>
                      <span className="num w-12 text-right text-ink-2">{pct(f.share, 0)}</span>
                    </li>
                  ))}
                </ul>
              </Card>
            </div>

            <Card
              title="Test kümesi tahminleri"
              subtitle="Modelin eğitimde görmediği müşteriler; tahmin gerçek sonuçla yan yana."
              flush
              action={<Button variant="secondary" icon={Download} onClick={() => download(model.test_predictions, "test_tahminleri.csv")}>İndir</Button>}
            >
              <RowsTable rows={model.test_predictions} />
            </Card>

            {/* 4. Yeni müşterileri skorla */}
            <Card
              title="4. Yeni müşterileri tahmin et"
              subtitle={`Aynı sütunlara sahip yeni bir CSV yükle (hedef sütun gerekmez). Gerekli sütunlar: ${[...model.features.numeric, ...model.features.categorical].join(", ")}`}
              flush={pred !== null}
              action={pred && <Button variant="secondary" icon={Download} onClick={() => download(pred.customers, "yeni_tahminler.csv")}>İndir</Button>}
            >
              {pred ? (
                <>
                  <div className="flex flex-wrap items-center gap-6 border-b border-line px-6 py-4 text-sm">
                    <span><b className="num">{num(pred.summary.total)}</b> müşteri</span>
                    <span className="text-brick"><b className="num">{num(pred.summary.high)}</b> yüksek</span>
                    <span className="text-amber"><b className="num">{num(pred.summary.mid)}</b> orta</span>
                    <span className="text-sage"><b className="num">{num(pred.summary.low)}</b> düşük risk</span>
                    <span>Ortalama {pct(pred.summary.avg_probability)}</span>
                    <span className="ml-auto"><FilePick label="Başka dosya" busy={busy === "predict"} onFile={(f) => run("predict", customPredict(model.model_id, f), setPred)} /></span>
                  </div>
                  <RowsTable rows={pred.customers} />
                </>
              ) : (
                <FilePick label="Tahmin için CSV seç" busy={busy === "predict"} onFile={(f) => run("predict", customPredict(model.model_id, f), setPred)} />
              )}
            </Card>
          </>
        )}
      </main>
    </>
  );
}
