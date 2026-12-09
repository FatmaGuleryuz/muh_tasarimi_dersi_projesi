"""Toplu tahmin: kullanıcının yüklediği Telco biçimli CSV'yi modelden geçirir."""
import io

import numpy as np
import pandas as pd

from .scenario import (
    DEFAULT_SOLUTION, NET_COLS, REASON_SOLUTIONS, _defaults, _driver_label, _encoder, _explainer, engineer_features,
    load_model,
)

MONITOR = "Şimdilik müdahale gerekmiyor; izlemeye devam edin."
MAX_BYTES = 2_000_000
MAX_ROWS = 5000
REQUIRED = ["Contract", "tenure", "MonthlyCharges"]
ALLOWED = {
    "Contract": {"Month-to-month", "One year", "Two year"},
    "InternetService": {"DSL", "Fiber optic", "No"},
    "PaymentMethod": {"Electronic check", "Mailed check", "Bank transfer (automatic)", "Credit card (automatic)"},
}


class BatchError(ValueError):
    """Kullanıcıya gösterilebilir doğrulama hatası."""


def parse_csv(data: bytes) -> pd.DataFrame:
    if len(data) > MAX_BYTES:
        raise BatchError("Dosya 2 MB sınırını aşıyor")
    try:
        df = pd.read_csv(io.BytesIO(data), encoding="utf-8-sig", dtype=str)
    except Exception:
        raise BatchError("Dosya CSV olarak okunamadı")
    df.columns = [c.strip() for c in df.columns]
    if df.empty:
        raise BatchError("Dosyada müşteri satırı yok")
    if len(df) > MAX_ROWS:
        raise BatchError(f"En fazla {MAX_ROWS} satır yüklenebilir (dosyada {len(df)} var)")
    missing = [c for c in REQUIRED if c not in df.columns]
    if missing:
        raise BatchError(f"Zorunlu sütun eksik: {', '.join(missing)}")
    return df


def _prepare(df: pd.DataFrame) -> pd.DataFrame:
    df = df.copy()
    for c in df.columns:
        df[c] = df[c].str.strip()
    for col in ("tenure", "MonthlyCharges", "TotalCharges", "SeniorCitizen"):
        if col in df.columns:
            df[col] = pd.to_numeric(df[col], errors="coerce")
    for col in ("tenure", "MonthlyCharges"):
        bad = df.index[df[col].isna() | (df[col] < 0)]
        if len(bad):
            raise BatchError(f"{col} sütununda geçersiz değer (satır {bad[0] + 2})")
    for col, allowed in ALLOWED.items():
        if col in df.columns:
            bad = df.index[~df[col].isin(allowed)]
            if len(bad):
                raise BatchError(f"{col} sütununda tanınmayan değer: '{df.at[bad[0], col]}' (satır {bad[0] + 2})")
    defaults = _defaults()
    if "TotalCharges" not in df.columns:
        df["TotalCharges"] = np.nan
    est = df["MonthlyCharges"] * df["tenure"]
    df["TotalCharges"] = df["TotalCharges"].fillna(est.where(df["tenure"] > 0, defaults["TotalCharges"]))
    for col, val in defaults.items():
        if col not in df.columns:
            df[col] = val
        else:
            df[col] = df[col].fillna(val)
    no_net = df["InternetService"] == "No"
    for c in NET_COLS:
        df.loc[no_net, c] = "No internet service"
    return df


def _actual(df: pd.DataFrame) -> pd.Series | None:
    if "Churn" not in df.columns:
        return None
    m = df["Churn"].str.strip().str.lower().map({"yes": 1, "1": 1, "evet": 1, "no": 0, "0": 0, "hayır": 0})
    return None if m.isna().any() else m.astype(int)


def predict_batch(raw: pd.DataFrame, risk_level) -> dict:
    df = _prepare(raw)
    ids = df["customerID"] if "customerID" in raw.columns else pd.Series([f"Satır {i + 2}" for i in range(len(df))])
    feats = engineer_features(df[list(_defaults())].copy())
    feats = pd.get_dummies(feats, columns=feats.select_dtypes(exclude="number").columns.tolist())
    X = feats.reindex(columns=_encoder()["feature_names"], fill_value=0).astype(float)

    probs = load_model().predict_proba(X)[:, 1]
    sv = _explainer().shap_values(X)
    sv = np.asarray(sv[1] if isinstance(sv, list) else sv)
    if sv.ndim == 3:
        sv = sv[:, :, 1]
    # ayrılmaya en çok iten (pozitif katkılı) özellik; hiç yoksa mutlak katkısı en büyük olan
    has_pos = (sv > 0).any(axis=1)
    top_idx = np.where(has_pos, np.argmax(sv, axis=1), np.argmax(np.abs(sv), axis=1))

    rows = []
    for i, (cid, p) in enumerate(zip(ids, probs)):
        feat = X.columns[top_idx[i]]
        risk = risk_level(float(p))
        rows.append({
            "customer_id": str(cid),
            "probability": round(float(p), 6),
            "risk": risk,
            "reason": _driver_label(X.iloc[[i]], feat),
            "action": MONITOR if risk == "low" else REASON_SOLUTIONS.get(feat, DEFAULT_SOLUTION),
        })

    actual = _actual(raw)
    if actual is not None:
        for r, a in zip(rows, actual):
            r["actual_churn"] = bool(a)
    counts = {k: sum(r["risk"] == k for r in rows) for k in ("high", "mid", "low")}
    summary = {"total": len(rows), **counts, "avg_probability": round(float(probs.mean()), 6)}
    if actual is not None:
        pred = (probs >= 0.5).astype(int)
        summary["accuracy"] = round(float((pred == actual.values).mean()), 6)
        summary["actual_churn_rate"] = round(float(actual.mean()), 6)
    rows.sort(key=lambda r: r["probability"], reverse=True)
    return {"summary": summary, "customers": rows}
