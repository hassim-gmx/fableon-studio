"""StoryForge identity scorer on Modal.

Phase 0 ships the authenticated web endpoint and health check so smoke tests and the gateway
contract are real. The OWLv2 crop + DINOv2 similarity model is added in Phase 3, where it is
tuned on the approved library (IDENTITY_SIMILARITY_MIN).

Deploy:  modal deploy modal/scorer/app.py
Secret:  modal secret create storyforge-scorer SCORER_SECRET=<openssl rand -hex 32>
"""

import hmac
import os

import modal
from fastapi import FastAPI, Header, HTTPException

image = modal.Image.debian_slim(python_version="3.12").pip_install("fastapi[standard]==0.115.6")
app = modal.App("storyforge-scorer", image=image)
web = FastAPI(title="storyforge-scorer")


def _authorise(authorization: str | None) -> None:
    expected = os.environ.get("SCORER_SECRET", "")
    supplied = (authorization or "").removeprefix("Bearer ").strip()
    if not expected or not hmac.compare_digest(expected, supplied):
        raise HTTPException(status_code=401, detail="unauthorised")


@web.get("/health")
def health(authorization: str | None = Header(default=None)) -> dict:
    _authorise(authorization)
    return {"ok": True, "scorer": "stub", "phase": 0}


@web.post("/score")
def score(authorization: str | None = Header(default=None)) -> dict:
    _authorise(authorization)
    # 501 is a fatal error for the gateway: no silent fake scores.
    raise HTTPException(status_code=501, detail="identity scoring arrives in Phase 3")


@app.function(secrets=[modal.Secret.from_name("storyforge-scorer")], min_containers=0)
@modal.asgi_app(label="storyforge-scorer")
def serve() -> FastAPI:
    return web
