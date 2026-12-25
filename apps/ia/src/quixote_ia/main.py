import os

from fastapi import FastAPI
from pydantic import BaseModel

app = FastAPI(title="Quixote IA", version=os.environ.get("APP_VERSION", "dev"))


class Salud(BaseModel):
    estado: str
    version: str


@app.get("/salud")
def salud() -> Salud:
    """La consulta la API de Node para /api/salud (y para despertarla en Render)."""
    return Salud(estado="ok", version=app.version)


def run() -> None:
    import uvicorn

    uvicorn.run(app, host="0.0.0.0", port=int(os.environ.get("PORT", "8000")))
