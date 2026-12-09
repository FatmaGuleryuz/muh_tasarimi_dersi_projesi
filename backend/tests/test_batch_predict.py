"""POST /api/batch-predict ve örnek CSV ucu testleri."""
import pandas as pd
import pytest
from fastapi.testclient import TestClient

from backend.app import main
from backend.app.main import app

client = TestClient(app)
URL = "/api/batch-predict"


@pytest.fixture(autouse=True)
def _telco(monkeypatch):
    monkeypatch.setattr(main, "ACTIVE", main.DATASETS["telco"])


def test_sample_roundtrip_matches_stored_test_predictions():
    sample = client.get(f"{URL}/sample.csv")
    assert sample.status_code == 200
    body = client.post(URL, content=sample.content).json()
    stored = pd.read_csv(main.ROOT / "test_customers.csv").set_index("customerID")["churn_probability"]
    assert body["summary"]["total"] == 300
    assert "accuracy" in body["summary"]
    for c in body["customers"]:
        assert c["probability"] == pytest.approx(stored[c["customer_id"]], abs=1e-5)
        assert isinstance(c["actual_churn"], bool)
    probs = [c["probability"] for c in body["customers"]]
    assert probs == sorted(probs, reverse=True)


def test_minimal_columns_without_id_or_churn():
    body = client.post(URL, content="Contract,tenure,MonthlyCharges\nTwo year,60,30\n".encode()).json()
    row = body["customers"][0]
    assert row["customer_id"] == "Satır 2"
    assert row["risk"] == "low"
    assert row["action"].startswith("Şimdilik")
    assert "accuracy" not in body["summary"]


@pytest.mark.parametrize("csv, fragment", [
    ("Contract,tenure\nOne year,5\n", "Zorunlu sütun eksik"),
    ("Contract,tenure,MonthlyCharges\nWeekly,5,50\n", "tanınmayan değer"),
    ("Contract,tenure,MonthlyCharges\nOne year,abc,50\n", "tenure"),
    ("Contract,tenure,MonthlyCharges\n", "satırı yok"),
])
def test_invalid_csv_returns_422(csv, fragment):
    r = client.post(URL, content=csv.encode())
    assert r.status_code == 422
    assert fragment in r.json()["detail"]


def test_too_large_body_rejected():
    r = client.post(URL, content=b"a" * 2_000_001)
    assert r.status_code == 422


def test_openml_returns_409(monkeypatch):
    monkeypatch.setattr(main, "ACTIVE", main.DATASETS["openml_churn"])
    r = client.post(URL, content=b"Contract,tenure,MonthlyCharges\nOne year,5,50\n")
    assert r.status_code == 409
