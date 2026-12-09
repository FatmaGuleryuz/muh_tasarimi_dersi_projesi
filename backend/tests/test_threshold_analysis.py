"""GET /api/threshold-analysis (maliyet bazlı eşik analizi) testleri."""
import pytest
from fastapi.testclient import TestClient

from backend.app import main
from backend.app.main import app

client = TestClient(app)
URL = "/api/threshold-analysis"


@pytest.fixture(autouse=True)
def _telco(monkeypatch):
    monkeypatch.setattr(main, "ACTIVE", main.DATASETS["telco"])
    main.load_customers.cache_clear()
    yield
    main.load_customers.cache_clear()


def test_net_benefit_matches_formula_on_real_data():
    out = client.get(URL, params={"churn_cost": 1000, "intervention_cost": 100, "success_rate": 0.3}).json()
    df = main.load_customers()
    r = next(r for r in out["rows"] if r["threshold"] == 0.5)
    sel = df[df["churn_probability"] >= 0.5]
    caught = int(sel["actual_churn"].sum())
    assert r["targeted"] == len(sel)
    assert r["caught"] == caught
    assert r["net_benefit"] == pytest.approx(caught * 0.3 * 1000 - len(sel) * 100, abs=0.01)
    assert out["actual_churners"] == int(df["actual_churn"].sum())


def test_best_is_maximum_and_current_is_high_threshold():
    out = client.get(URL).json()
    assert out["best"]["net_benefit"] == max(r["net_benefit"] for r in out["rows"])
    assert out["current"]["threshold"] == main.HIGH_THRESHOLD


def test_targeted_decreases_as_threshold_rises():
    rows = client.get(URL).json()["rows"]
    counts = [r["targeted"] for r in rows]
    assert counts == sorted(counts, reverse=True)


def test_expensive_intervention_pushes_best_threshold_up():
    cheap = client.get(URL, params={"intervention_cost": 10}).json()["best"]["threshold"]
    pricey = client.get(URL, params={"intervention_cost": 250}).json()["best"]["threshold"]
    assert pricey >= cheap


@pytest.mark.parametrize("params", [
    {"churn_cost": 0}, {"success_rate": 1.5}, {"intervention_cost": -1}, {"churn_cost": "abc"},
])
def test_invalid_params_422(params):
    assert client.get(URL, params=params).status_code == 422
