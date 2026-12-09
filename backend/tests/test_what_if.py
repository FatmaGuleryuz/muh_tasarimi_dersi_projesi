"""POST /api/customers/{id}/what-if (müşteri bazlı ne-olursa simülasyonu) testleri.

Gerçek model ve gerçek ham Telco satırı kullanılır.
"""
import pandas as pd
import pytest
from fastapi.testclient import TestClient

from backend.app import main, scenario
from backend.app.main import app

client = TestClient(app)


@pytest.fixture(autouse=True)
def _telco(monkeypatch):
    monkeypatch.setattr(main, "ACTIVE", main.DATASETS["telco"])
    main.load_customers.cache_clear()
    yield
    main.load_customers.cache_clear()


def _customer(month_to_month: bool = True) -> pd.Series:
    df = main.load_customers()
    df = df[(df["Contract"] == "Month-to-month") == month_to_month]
    return df.sort_values("churn_probability", ascending=False).iloc[0]


def _url(cid: str) -> str:
    return f"/api/customers/{cid}/what-if"


def test_detail_includes_scenario_matching_raw_row():
    c = _customer()
    body = client.get(f"/api/customers/{c.customerID}").json()
    s = body["scenario"]
    assert s["contract"] == "Month-to-month"
    assert s["tenure"] == int(c.tenure)
    assert set(s) == set(main.ScenarioIn.model_fields)


def test_unchanged_scenario_reproduces_stored_probability():
    c = _customer()
    s = client.get(f"/api/customers/{c.customerID}").json()["scenario"]
    r = client.post(_url(c.customerID), json=s)
    assert r.status_code == 200
    out = r.json()
    assert out["baseline_probability"] == pytest.approx(c.churn_probability, abs=1e-4)
    assert out["delta"] == pytest.approx(0, abs=1e-6)


def test_two_year_contract_lowers_risk():
    c = _customer()
    s = client.get(f"/api/customers/{c.customerID}").json()["scenario"]
    out = client.post(_url(c.customerID), json={**s, "contract": "Two year"}).json()
    assert out["delta"] < 0
    assert out["probability"] == pytest.approx(out["baseline_probability"] + out["delta"], abs=1e-5)


def test_unknown_customer_404():
    s = scenario.scenario_from_base(scenario.customer_base(_customer().customerID))
    r = client.post(_url("0000-YOKBU"), json=s)
    assert r.status_code == 404


def test_invalid_body_422():
    r = client.post(_url(_customer().customerID), json={"contract": "Forever"})
    assert r.status_code == 422


def test_openml_409(monkeypatch):
    s = scenario.scenario_from_base(scenario.customer_base(_customer().customerID))
    monkeypatch.setattr(main, "ACTIVE", main.DATASETS["openml_churn"])
    assert client.post(_url("x"), json=s).status_code == 409
