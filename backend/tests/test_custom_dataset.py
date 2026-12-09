"""Kendi veri setiyle eğitim uçları: /api/custom/inspect, /train, /models/{id}/predict."""
import numpy as np
import pandas as pd
import pytest
from fastapi.testclient import TestClient

from backend.app import custom
from backend.app.main import app

client = TestClient(app)


def _dataset(n: int = 400, seed: int = 0) -> pd.DataFrame:
    """Kayıp olasılığı 'sikayet' ve 'plan' ile belirgin şekilde artan sentetik veri."""
    rng = np.random.default_rng(seed)
    sikayet = rng.integers(0, 8, n)
    plan = rng.choice(["temel", "standart", "premium"], n)
    sure = rng.integers(1, 60, n)
    logit = -2.5 + 0.7 * sikayet + np.where(plan == "temel", 1.0, 0.0) - 0.03 * sure
    churn = rng.random(n) < 1 / (1 + np.exp(-logit))
    return pd.DataFrame({
        "musteri_id": [f"C{i:04d}" for i in range(n)],
        "sikayet": sikayet,
        "plan": plan,
        "sure": sure,
        "not": [f"serbest metin {i}" for i in range(n)],
        "ayrildi": np.where(churn, "Evet", "Hayır"),
    })


def _csv(df: pd.DataFrame) -> bytes:
    return df.to_csv(index=False).encode()


def _inspect(df: pd.DataFrame) -> dict:
    r = client.post("/api/custom/inspect", content=_csv(df))
    assert r.status_code == 200, r.text
    return r.json()


@pytest.fixture(scope="module")
def trained() -> dict:
    info = _inspect(_dataset())
    r = client.post("/api/custom/train", json={"token": info["token"], "target": "ayrildi", "id_column": "musteri_id"})
    assert r.status_code == 200, r.text
    return r.json()


def test_inspect_suggests_target_and_id():
    info = _inspect(_dataset())
    assert info["rows"] == 400
    assert info["suggested_target"] == "ayrildi"
    assert info["suggested_id"] == "musteri_id"
    kinds = {c["name"]: c["kind"] for c in info["columns"]}
    assert kinds == {"musteri_id": "text", "sikayet": "numeric", "plan": "categorical", "sure": "numeric",
                     "not": "text", "ayrildi": "categorical"}


def test_train_reports_three_models_and_learns_signal(trained):
    assert trained["positive"] == "Evet" and trained["negative"] == "Hayır"
    assert {m["key"] for m in trained["models"]} == {"logistic_regression", "random_forest", "xgboost"}
    best = next(m for m in trained["models"] if m["key"] == trained["best"])
    assert best["roc_auc"] == max(m["roc_auc"] for m in trained["models"])
    assert best["roc_auc"] > 0.7
    assert trained["importance"][0]["column"] == "sikayet"
    assert sum(i["share"] for i in trained["importance"]) == pytest.approx(1, abs=1e-3)
    assert "not" in trained["features"]["skipped"]
    assert "musteri_id" not in trained["features"]["numeric"] + trained["features"]["categorical"]


def test_train_test_predictions_have_ids_and_actuals(trained):
    rows = trained["test_predictions"]
    assert len(rows) == trained["test_rows"] == 80
    assert all(r["customer_id"].startswith("C") and isinstance(r["actual"], bool) for r in rows)
    probs = [r["probability"] for r in rows]
    assert probs == sorted(probs, reverse=True)
    assert all(r["risk"] in ("high", "mid", "low") for r in rows)


def test_predict_new_file_without_target(trained):
    new = _dataset(30, seed=7).drop(columns="ayrildi")
    r = client.post(f"/api/custom/models/{trained['model_id']}/predict", content=_csv(new))
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["summary"]["total"] == 30
    assert "actual" not in body["customers"][0]
    assert body["customers"][0]["reason"].split(" = ")[0] in {"sikayet", "plan", "sure"}


def test_predict_missing_feature_column_is_422(trained):
    new = _dataset(10).drop(columns=["ayrildi", "sikayet"])
    r = client.post(f"/api/custom/models/{trained['model_id']}/predict", content=_csv(new))
    assert r.status_code == 422
    assert "sikayet" in r.json()["detail"]


def test_unknown_model_and_token_are_404():
    assert client.post("/api/custom/models/yok/predict", content=b"a,b\n1,2\n").status_code == 404
    assert client.post("/api/custom/train", json={"token": "yok", "target": "x"}).status_code == 404


@pytest.mark.parametrize("payload, fragment", [
    ({"target": "plan"}, "tam 2 farklı değer"),
    ({"target": "yok"}, "Hedef sütun bulunamadı"),
    ({"target": "ayrildi", "positive": "Belki"}, "hedef sütununda yok"),
    ({"target": "ayrildi", "exclude": ["yok"]}, "Bilinmeyen sütun"),
    ({"target": "ayrildi", "exclude": ["sikayet", "plan", "sure"]}, "kullanılabilecek sütun kalmadı"),
])
def test_train_validation_errors(payload, fragment):
    info = _inspect(_dataset())
    r = client.post("/api/custom/train", json={"token": info["token"], "id_column": "musteri_id", **payload})
    assert r.status_code == 422
    assert fragment in r.json()["detail"]


def test_too_few_minority_rows_rejected():
    df = _dataset()
    df["ayrildi"] = "Hayır"
    df.loc[:4, "ayrildi"] = "Evet"
    info = _inspect(df)
    r = client.post("/api/custom/train", json={"token": info["token"], "target": "ayrildi"})
    assert r.status_code == 422


@pytest.mark.parametrize("content, fragment", [
    (b"", "okunamad"),
    (b"a" * (custom.MAX_BYTES + 1), "MB"),
])
def test_inspect_rejects_bad_files(content, fragment):
    r = client.post("/api/custom/inspect", content=content)
    assert r.status_code == 422
    assert fragment in r.json()["detail"]


def test_store_evicts_oldest_beyond_limit():
    store = custom._Store(2)
    a, b, c = store.put(1), store.put(2), store.put(3)
    assert store.get(b) == 2 and store.get(c) == 3
    with pytest.raises(custom.NotFound):
        store.get(a)
