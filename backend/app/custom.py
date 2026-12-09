"""Kendi veri setiyle eğitim: kullanıcının yüklediği herhangi bir churn CSV'si.

Akış: inspect (sütunları tanı) -> train (hedef seç, 3 model eğit, en iyisini sakla) -> predict (yeni dosyayı skorla).
Veri ve modeller yalnızca bellekte tutulur; sunucu yeniden başlayınca silinir.
"""
import io
import threading
import uuid
from collections import OrderedDict

import numpy as np
import pandas as pd
import shap
from sklearn.compose import ColumnTransformer
from sklearn.ensemble import RandomForestClassifier
from sklearn.impute import SimpleImputer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import f1_score, precision_score, recall_score, roc_auc_score
from sklearn.model_selection import train_test_split
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder, StandardScaler
from xgboost import XGBClassifier

MAX_BYTES = 5_000_000
MAX_ROWS = 20_000
MAX_COLS = 100
MIN_ROWS = 50
MIN_PER_CLASS = 10
MAX_CATEGORIES = 50     # bundan fazla farklı değeri olan metin sütunu (ör. telefon no) özellik olarak kullanılmaz
MAX_STORE = 5           # bellekte en fazla bu kadar veri seti / model
PREVIEW_ROWS = 500      # eğitim sonucu döndürülen test satırı sayısı
TARGET_HINTS = ("churn", "exited", "attrition", "class", "left", "target", "label", "kayip", "kayıp")
POSITIVE_HINTS = ("yes", "true", "1", "1.0", "evet", "churn", "churned", "exited", "left")
MODEL_LABELS = {"logistic_regression": "Lojistik Regresyon", "random_forest": "Random Forest", "xgboost": "XGBoost"}


class CustomError(ValueError):
    """Kullanıcıya gösterilebilir doğrulama hatası (422)."""


class NotFound(LookupError):
    """Süresi dolmuş veya bilinmeyen veri seti / model (404)."""


class _Store:
    """Boyutu sınırlı, iş parçacığı güvenli LRU sözlük."""

    def __init__(self, size: int):
        self._d: OrderedDict = OrderedDict()
        self._size = size
        self._lock = threading.Lock()

    def put(self, value) -> str:
        key = uuid.uuid4().hex
        with self._lock:
            self._d[key] = value
            while len(self._d) > self._size:
                self._d.popitem(last=False)
        return key

    def get(self, key: str):
        with self._lock:
            if key not in self._d:
                raise NotFound("Veri seti veya model bulunamadı; dosyayı yeniden yükleyin")
            self._d.move_to_end(key)
            return self._d[key]


DATASETS = _Store(MAX_STORE)
MODELS = _Store(MAX_STORE)


def read_csv(data: bytes, max_bytes: int = MAX_BYTES) -> pd.DataFrame:
    if len(data) > max_bytes:
        raise CustomError(f"Dosya {max_bytes // 1_000_000} MB sınırını aşıyor")
    try:
        df = pd.read_csv(io.BytesIO(data), encoding="utf-8-sig", sep=None, engine="python")
    except Exception:
        raise CustomError("Dosya CSV olarak okunamadı")
    df.columns = [str(c).strip() for c in df.columns]
    if df.columns.duplicated().any():
        raise CustomError("Aynı adlı birden fazla sütun var")
    if len(df) > MAX_ROWS:
        raise CustomError(f"En fazla {MAX_ROWS} satır yüklenebilir (dosyada {len(df)} var)")
    if df.shape[1] > MAX_COLS:
        raise CustomError(f"En fazla {MAX_COLS} sütun desteklenir")
    if df.empty:
        raise CustomError("Dosyada satır yok")
    for c in df.select_dtypes(include="object").columns:
        df[c] = df[c].astype(str).str.strip().replace({"": np.nan, "nan": np.nan})
    return df


def _kind(s: pd.Series) -> str:
    if pd.api.types.is_numeric_dtype(s):
        return "numeric"
    return "categorical" if s.nunique() <= MAX_CATEGORIES else "text"


def _looks_like_id(name: str, s: pd.Series) -> bool:
    n = name.lower()
    return (n == "id" or n.endswith("id") or n.endswith("_id") or "phone" in n) and s.nunique() >= 0.9 * len(s)


def inspect(data: bytes) -> dict:
    df = read_csv(data)
    cols = []
    for c in df.columns:
        s = df[c]
        cols.append({
            "name": c,
            "kind": _kind(s),
            "unique": int(s.nunique()),
            "missing": int(s.isna().sum()),
            "examples": [str(v) for v in s.dropna().unique()[:3]],
            "binary": int(s.nunique()) == 2,
            "id_like": _looks_like_id(c, s),
        })
    binary = [c["name"] for c in cols if c["binary"]]
    target = next((b for b in binary if any(h in b.lower() for h in TARGET_HINTS)), binary[-1] if binary else None)
    token = DATASETS.put(df)
    return {
        "token": token, "rows": len(df), "columns": cols, "suggested_target": target,
        "suggested_id": next((c["name"] for c in cols if c["id_like"]), None),
    }


def target_values(df: pd.DataFrame, target: str) -> list[str]:
    return sorted(df[target].dropna().astype(str).unique().tolist())


def _positive(values: list[str], requested: str | None) -> str:
    if requested is not None:
        if requested not in values:
            raise CustomError(f"'{requested}' hedef sütununda yok")
        return requested
    return next((v for v in values if v.lower() in POSITIVE_HINTS), values[-1])


def _features(df: pd.DataFrame, drop: set[str]) -> tuple[list[str], list[str], list[str]]:
    num, cat, skipped = [], [], []
    for c in df.columns:
        if c in drop:
            continue
        kind = _kind(df[c])
        if df[c].isna().all() or df[c].nunique() <= 1 or kind == "text" or _looks_like_id(c, df[c]):
            skipped.append(c)
        elif kind == "numeric":
            num.append(c)
        else:
            cat.append(c)
    return num, cat, skipped


def _preprocessor(num: list[str], cat: list[str], scale: bool) -> ColumnTransformer:
    num_steps = [("impute", SimpleImputer(strategy="median"))] + ([("scale", StandardScaler())] if scale else [])
    return ColumnTransformer([
        ("num", Pipeline(num_steps), num),
        ("cat", Pipeline([
            ("impute", SimpleImputer(strategy="most_frequent")),
            ("onehot", OneHotEncoder(handle_unknown="ignore", sparse_output=False)),
        ]), cat),
    ])


def _candidates(pos_weight: float) -> dict:
    return {
        "logistic_regression": (LogisticRegression(max_iter=2000, class_weight="balanced"), True),
        "random_forest": (RandomForestClassifier(
            n_estimators=300, min_samples_leaf=3, class_weight="balanced", n_jobs=-1, random_state=42), False),
        "xgboost": (XGBClassifier(
            n_estimators=300, max_depth=4, learning_rate=0.05, subsample=0.9, colsample_bytree=0.9,
            scale_pos_weight=pos_weight, eval_metric="logloss", random_state=42, n_jobs=-1), False),
    }


def _source_column(feature: str, num: list[str], cat: list[str]) -> str:
    """'cat__state_NY' -> 'state'; 'num__tenure' -> 'tenure'."""
    name = feature.split("__", 1)[1]
    if name in num:
        return name
    return max((c for c in cat if name.startswith(c + "_")), key=len, default=name)


class _Explainer:
    """Satır başına özellik katkıları: ağaç modellerde SHAP, lojistikte katsayı x ölçeklenmiş değer."""

    def __init__(self, pipe: Pipeline, key: str, background: np.ndarray):
        self.model = pipe.named_steps["model"]
        self.key = key
        self.tree = None if key == "logistic_regression" else shap.TreeExplainer(self.model)
        self.mean = background.mean(axis=0)

    def contributions(self, X: np.ndarray) -> np.ndarray:
        if self.tree is None:
            return (X - self.mean) * self.model.coef_[0]
        v = self.tree.shap_values(X)
        v = np.asarray(v[1] if isinstance(v, list) else v)
        return v[:, :, 1] if v.ndim == 3 else v


def train(token: str, target: str, positive: str | None, exclude: list[str], id_column: str | None = None) -> dict:
    df = DATASETS.get(token)
    if target not in df.columns:
        raise CustomError(f"Hedef sütun bulunamadı: {target}")
    if id_column == target:
        raise CustomError("ID sütunu hedef sütunla aynı olamaz")
    unknown = [c for c in [*exclude, *([id_column] if id_column else [])] if c not in df.columns]
    if unknown:
        raise CustomError(f"Bilinmeyen sütun: {', '.join(unknown)}")
    df = df[df[target].notna()]
    values = target_values(df, target)
    if len(values) != 2:
        raise CustomError(f"Hedef sütun tam 2 farklı değer içermeli (bulunan: {len(values)})")
    pos = _positive(values, positive)
    y = (df[target].astype(str) == pos).astype(int).to_numpy()
    if len(df) < MIN_ROWS or min(y.sum(), len(y) - y.sum()) < MIN_PER_CLASS:
        raise CustomError(f"En az {MIN_ROWS} satır ve her sınıftan en az {MIN_PER_CLASS} örnek gerekli")

    num, cat, skipped = _features(df, {target, *exclude, *([id_column] if id_column else [])})
    if not num and not cat:
        raise CustomError("Modelde kullanılabilecek sütun kalmadı")
    X = df[num + cat]
    X_tr, X_te, y_tr, y_te = train_test_split(X, y, test_size=0.2, stratify=y, random_state=42)

    results, pipes = {}, {}
    for key, (est, scale) in _candidates((len(y_tr) - y_tr.sum()) / max(y_tr.sum(), 1)).items():
        pipe = Pipeline([("prep", _preprocessor(num, cat, scale)), ("model", est)]).fit(X_tr, y_tr)
        p = pipe.predict_proba(X_te)[:, 1]
        pred = (p >= 0.5).astype(int)
        results[key] = {
            "key": key, "label": MODEL_LABELS[key],
            "roc_auc": round(float(roc_auc_score(y_te, p)), 6),
            "precision": round(float(precision_score(y_te, pred, zero_division=0)), 6),
            "recall": round(float(recall_score(y_te, pred, zero_division=0)), 6),
            "f1": round(float(f1_score(y_te, pred, zero_division=0)), 6),
        }
        pipes[key] = pipe
    best = max(results, key=lambda k: results[k]["roc_auc"])
    pipe = pipes[best]
    prep = pipe.named_steps["prep"]
    names = list(prep.get_feature_names_out())
    explainer = _Explainer(pipe, best, prep.transform(X_tr))

    Xt_te = prep.transform(X_te)
    contrib = explainer.contributions(Xt_te)
    importance: dict[str, float] = {}
    for f, v in zip(names, np.abs(contrib).mean(axis=0)):
        col = _source_column(f, num, cat)
        importance[col] = importance.get(col, 0.0) + float(v)
    total = sum(importance.values()) or 1.0
    top = sorted(importance.items(), key=lambda t: t[1], reverse=True)[:10]

    model = {
        "pipe": pipe, "explainer": explainer, "names": names, "num": num, "cat": cat,
        "target": target, "positive": pos, "id_column": id_column,
        "best": best,
    }
    model_id = MODELS.put(model)
    probs = pipe.predict_proba(X_te)[:, 1]
    ids = _ids(df.loc[X_te.index], model["id_column"], X_te.index)
    rows = _rows(model, df.loc[X_te.index], probs, contrib, ids)
    for r, a in zip(rows, y_te):
        r["actual"] = bool(a)
    rows.sort(key=lambda r: r["probability"], reverse=True)
    return {
        "model_id": model_id,
        "target": target, "positive": pos, "negative": next(v for v in values if v != pos),
        "rows": len(df), "train_rows": len(X_tr), "test_rows": len(X_te), "churn_rate": round(float(y.mean()), 6),
        "features": {"numeric": num, "categorical": cat, "skipped": skipped},
        "models": list(results.values()), "best": best, "best_label": MODEL_LABELS[best],
        "importance": [{"column": c, "share": round(v / total, 6)} for c, v in top],
        "test_predictions": rows[:PREVIEW_ROWS],
    }


def _ids(df: pd.DataFrame, id_column: str | None, index) -> list[str]:
    if id_column and id_column in df.columns:
        return df[id_column].astype(str).tolist()
    return [f"Satır {i + 2}" for i in index]


def _rows(model: dict, raw: pd.DataFrame, probs: np.ndarray, contrib: np.ndarray, ids: list[str]) -> list[dict]:
    from .main import risk_level  # döngüsel içe aktarmayı önlemek için geç yüklenir

    num, cat = model["num"], model["cat"]
    rows = []
    for i, (cid, p) in enumerate(zip(ids, probs)):
        c = contrib[i]
        j = int(np.argmax(c)) if (c > 0).any() else int(np.argmax(np.abs(c)))
        col = _source_column(model["names"][j], num, cat)
        val = raw.iloc[i][col]
        rows.append({
            "customer_id": cid,
            "probability": round(float(p), 6),
            "risk": risk_level(float(p)),
            "reason": f"{col} = {val}" if pd.notna(val) else f"{col} (boş)",
        })
    return rows


def predict(model_id: str, data: bytes) -> dict:
    model = MODELS.get(model_id)
    df = read_csv(data)
    missing = [c for c in model["num"] + model["cat"] if c not in df.columns]
    if missing:
        raise CustomError(f"Eğitimde kullanılan sütunlar eksik: {', '.join(missing[:8])}")
    X = df[model["num"] + model["cat"]].copy()
    for c in model["num"]:
        X[c] = pd.to_numeric(X[c], errors="coerce")
    for c in model["cat"]:
        X[c] = X[c].where(X[c].isna(), X[c].astype(str))
    pipe = model["pipe"]
    probs = pipe.predict_proba(X)[:, 1]
    contrib = model["explainer"].contributions(pipe.named_steps["prep"].transform(X))
    rows = _rows(model, df, probs, contrib, _ids(df, model["id_column"], df.index))
    if model["target"] in df.columns:
        actual = df[model["target"]].astype(str) == model["positive"]
        for r, a, present in zip(rows, actual, df[model["target"]].notna()):
            if present:
                r["actual"] = bool(a)
    rows.sort(key=lambda r: r["probability"], reverse=True)
    counts = {k: sum(r["risk"] == k for r in rows) for k in ("high", "mid", "low")}
    return {"summary": {"total": len(rows), **counts, "avg_probability": round(float(probs.mean()), 6)}, "customers": rows}
