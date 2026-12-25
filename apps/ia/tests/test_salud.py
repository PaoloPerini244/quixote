from fastapi.testclient import TestClient

from quixote_ia.main import app

client = TestClient(app)


def test_salud_responde_ok():
    res = client.get("/salud")
    assert res.status_code == 200
    assert res.json() == {"estado": "ok", "version": "dev"}


def test_publica_el_contrato_openapi():
    # Node genera sus tipos desde este contrato (openapi-typescript en el CI).
    res = client.get("/openapi.json")
    assert res.status_code == 200
    assert "/salud" in res.json()["paths"]
