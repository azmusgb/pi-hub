"""The claims routes (A43 §4, ADVISORY): writes with the `claude` source's key (a mistake guard between sources, A35
§7.4), reads with that key or the owner's session. A read that can't be done is a 503 that says what is unknown
(`owner: unknown`, never `free`); nothing here refuses or allows an operation for any other system.

`POST /api/missions/claims`, `/claims/{id}/release|checkpoint|takeover`, and the reads `GET /api/missions/claims`,
`/claims/conflicts` and `/ownership`. Registered before the missions router so these paths aren't read as an
initiative's."""
import json
import sqlite3
import sys

from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import JSONResponse

from .. import auth, db
from . import claims, claims_ledger as ledger, keys, log, store
from .routes import NO_CACHE, key_refusal

router = APIRouter(prefix="/api/missions")
SOURCE = "claude"
BODY_MAX = 8192
PREFIX = "/api/missions/claims"


def write_key_refusal(request):
    """None when `request` carries the claude source's key, else the refusal (the front-door guard asks too)."""
    return key_refusal(request, SOURCE)


def _reader(request):
    if not keys.key_ok(request, SOURCE):
        auth.need(request, "owner")


def _down(e, **more):
    print(f"missions: the claims ledger can't be read: {e}", file=sys.stderr, flush=True)
    return JSONResponse({"error": "unavailable", "detail": "The claims ledger can't be read. Treat ownership as "
                         "unknown, not free.", "mode": claims.MODE, **more}, status_code=503,
                        headers={"Cache-Control": "no-store"})


def _read(fn, **unknown):
    try:
        return JSONResponse(fn(db.conn()), headers=NO_CACHE)
    except (sqlite3.Error, ValueError) as e:  # ValueError: a stored JSON column that doesn't parse
        return _down(e, **unknown)


async def _write(request, fn, *args):
    refused = write_key_refusal(request)
    if refused:
        return refused
    raw = await request.body()
    try:
        body = json.loads(raw) if len(raw) <= BODY_MAX else None
    except (ValueError, RecursionError):
        body = None
    if not isinstance(body, dict):
        return JSONResponse({"error": "bad_json", "detail": "Send a JSON object up to 8 KB."}, status_code=400)
    try:
        store.ready()
        with db.transaction() as c:
            status, answer = fn(c, *args, body, log.clock())
    except (sqlite3.Error, ValueError) as e:  # ValueError: a stored body that doesn't parse (the retry check)
        print(f"missions: the claims ledger can't be written: {e}", file=sys.stderr, flush=True)
        return JSONResponse({"error": "unavailable", "detail": "Not recorded: the claims ledger can't be written.",
                             "mode": claims.MODE}, status_code=503, headers={"Cache-Control": "no-store"})
    return JSONResponse(answer, status_code=status, headers={"Cache-Control": "no-store"})


@router.post("/claims")
async def post_claim(request: Request):
    return await _write(request, ledger.grant)


@router.post("/claims/{claim_id}/release")
async def post_release(claim_id: str, request: Request):
    return await _write(request, ledger.release, claim_id)


@router.post("/claims/{claim_id}/checkpoint")
async def post_checkpoint(claim_id: str, request: Request):
    return await _write(request, ledger.checkpoint, claim_id)


@router.post("/claims/{claim_id}/takeover")
async def post_takeover(claim_id: str, request: Request):
    return await _write(request, ledger.takeover, claim_id)


def _repo(value):
    repo = claims.normal_repo(value)
    if repo is None:
        raise HTTPException(400, "repo is owner/name.")
    return repo


@router.get("/claims")
def list_claims(request: Request, repo: str | None = None, atom: str | None = None, state: str | None = None):
    _reader(request)
    norm = _repo(repo) if repo else None
    return _read(lambda c: ledger.listing(c, log.clock(), norm, atom, state), claims="unknown")


@router.get("/claims/conflicts")
def claim_conflicts(request: Request, repo: str = Query(...), atoms: str = Query(...)):
    _reader(request)
    found, why = claims.normal_atoms([a for a in atoms.split(",") if a])
    if found is None:
        raise HTTPException(400, why)
    return _read(lambda c: ledger.conflicts_read(c, log.clock(), _repo(repo), found), conflicts="unknown")


@router.get("/ownership")
def get_ownership(request: Request, repo: str = Query(...), kind: str = Query(...), name: str = Query(..., max_length=120)):
    _reader(request)
    if kind not in ledger.KIND_ATOM:
        raise HTTPException(400, f"kind is one of {', '.join(ledger.KIND_ATOM)}.")
    norm = _repo(repo)

    def read(c):
        answer = ledger.ownership(c, log.clock(), norm, kind, name)
        if answer is None:
            raise HTTPException(400, "name isn't a valid name for that kind.")
        return answer

    return _read(read, owner="unknown")
