"""
RentMeDaddy AI service (FastAPI).

Endpoints
  GET  /health      model status + validation metrics
  POST /estimate    price a specific home (P10/P50/P90 range, EMI or income guidance)
  POST /recommend   "I have ₹X — where in Kolkata should I live?"
  POST /fairness    batch verdicts for listings: great deal / fair / high / overpriced
  POST /parse       natural-language query -> structured filters
  GET  /insights    model-derived medians + rental yield for every locality

Run:  uvicorn app:app --port 8000   (from the ai/ folder)
"""
from typing import Dict, List, Optional

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field

import assist
import leads as lead_ai
import nlp
import reviews as review_ai
from market import PRIORITY_KEYS, TYPICAL_SQFT, haversine_km, nearest_college_km
from model import PriceModel

app = FastAPI(title="RentMeDaddy AI", version="1.0.0")
MODEL = PriceModel()

HOME_LOAN_RATE = 0.085   # annual
HOME_LOAN_YEARS = 20
LOAN_TO_VALUE = 0.80
RENT_TO_INCOME = 0.30


# --------------------------------------------------------------------- schemas
class Property(BaseModel):
    locality: str
    category: str = Field("residential", pattern="^(residential|pg|commercial)$")
    # PG
    occupancy: str = "double"
    gender: str = "coed"
    food: str = "veg"
    ac: bool = False
    attached_bath: bool = False
    lat: Optional[float] = None
    lng: Optional[float] = None
    # commercial
    ctype: str = "office"
    parking: bool = False
    mode: str = Field("rent", pattern="^(rent|buy)$")
    bhk: int = Field(2, ge=1, le=4)
    sqft: Optional[float] = Field(None, gt=50, lt=300000)
    furnishing: str = "semi"
    floor: int = Field(2, ge=0, le=60)
    total_floors: int = Field(5, ge=1, le=60)
    age: float = Field(5, ge=0, le=80)
    amenities: List[str] = []


class Listing(Property):
    id: str
    price: float = Field(..., gt=0)


class FairnessRequest(BaseModel):
    listings: List[Listing]


class RecommendRequest(BaseModel):
    mode: str = Field("rent", pattern="^(rent|buy)$")
    budget: float = Field(..., gt=0)
    bhk: int = Field(2, ge=1, le=4)
    sqft: Optional[float] = None
    furnishing: str = "semi"
    priorities: Dict[str, float] = {}
    limit: int = Field(20, ge=1, le=50)


class LeadItem(BaseModel):
    lead: Dict
    listing: Optional[Dict] = None
    history: int = 0


class LeadScoreRequest(BaseModel):
    items: List[LeadItem]


class AssistRequest(BaseModel):
    property: Dict


class ReviewsRequest(BaseModel):
    reviews: List[Dict]


class ParseRequest(BaseModel):
    query: str = Field(..., min_length=1, max_length=400)


# --------------------------------------------------------------------- helpers
def _loc(lid: str) -> Dict:
    loc = MODEL.localities.get(lid)
    if not loc:
        raise HTTPException(404, "Unknown locality '{}'".format(lid))
    return loc


def _prop_dict(p: Property) -> Dict:
    d = p.model_dump() if hasattr(p, "model_dump") else p.dict()
    d["sqft"] = d["sqft"] or TYPICAL_SQFT[p.bhk]
    d["floor"] = min(d["floor"], d["total_floors"])
    if p.category == "pg":
        d["college_km"] = _college_km(d, MODEL.localities[p.locality])
    return d


def _model_mode(p: Property) -> str:
    if p.category == "pg":
        return "pg"
    if p.category == "commercial":
        return "comm_" + p.mode
    return p.mode


def _college_km(d: Dict, loc: Dict) -> float:
    lat, lng = d.get("lat") or loc["lat"], d.get("lng") or loc["lng"]
    return nearest_college_km(lat, lng, MODEL.colleges)


def _emi(principal: float) -> float:
    r = HOME_LOAN_RATE / 12
    n = HOME_LOAN_YEARS * 12
    return principal * r * (1 + r) ** n / ((1 + r) ** n - 1)


def _typical_home(bhk: int, sqft: Optional[float], furnishing: str, mode: str) -> Dict:
    return {"bhk": bhk, "sqft": sqft or TYPICAL_SQFT[bhk], "furnishing": furnishing,
            "floor": 3, "total_floors": 8 if mode == "buy" else 5, "age": 6 if mode == "buy" else 8,
            "amenities": ["lift", "security", "parking", "power_backup"]}


# --------------------------------------------------------------------- routes
@app.get("/health")
def health():
    return {"status": "ok", "localities": len(MODEL.localities), "metrics": MODEL.metrics}


@app.post("/explain")
def explain(p: Property):
    """What drives this home's fair price: re-price it with one feature changed at a time."""
    loc = _loc(p.locality)
    base = _prop_dict(p)
    mm = _model_mode(p)
    unit = 1 if p.category == "pg" else base["sqft"]
    variants = []
    if p.category == "pg":
        if base.get("ac"):
            variants.append(("AC room", dict(base, ac=False)))
        if base.get("attached_bath"):
            variants.append(("Attached bathroom", dict(base, attached_bath=False)))
        if base.get("food") in ("veg", "nonveg"):
            variants.append(("Meals included", dict(base, food="none")))
        if base.get("occupancy") == "single":
            variants.append(("Private (single) room", dict(base, occupancy="double")))
        elif base.get("occupancy") in ("triple", "four"):
            variants.append(("Shared by 3+", dict(base, occupancy="double")))
        if base.get("college_km", 9) < 1.5:
            variants.append(("Walking distance to campus", dict(base, college_km=4.0)))
        if base.get("amenities"):
            variants.append(("Amenities (Wi-Fi, CCTV…)", dict(base, amenities=[])))
    else:
        if base.get("furnishing") in ("semi", "full"):
            variants.append(("{}-furnished".format("Fully" if base["furnishing"] == "full" else "Semi"), dict(base, furnishing="unfurnished")))
        if base.get("floor", 0) >= 3:
            variants.append(("Higher floor ({})".format(base["floor"]), dict(base, floor=1)))
        elif base.get("floor", 1) == 0 and p.category == "commercial" and p.ctype in ("shop", "showroom"):
            variants.append(("Ground-floor frontage", dict(base, floor=2)))
        if base.get("age", 5) <= 3:
            variants.append(("Newer building ({:g} yrs)".format(base["age"]), dict(base, age=12)))
        elif base.get("age", 5) >= 15:
            variants.append(("Older building ({:g} yrs)".format(base["age"]), dict(base, age=5)))
        if base.get("amenities"):
            variants.append(("Amenities ({})".format(", ".join(a.replace("_", " ") for a in base["amenities"][:3])), dict(base, amenities=[])))
    items = [(p.locality, base)] + [(p.locality, v) for _, v in variants]
    rates = MODEL.rates_batch(items, mm)
    fair = rates[0]["p50"] * unit
    factors = []
    for (label, _), r in zip(variants, rates[1:]):
        delta = fair - r["p50"] * unit
        if abs(delta) >= max(fair * 0.01, 50):
            factors.append({"label": label, "delta": round(delta, -2 if p.mode == "rent" else -4), "pct": round(delta / fair * 100, 1)})
    factors.sort(key=lambda f: -abs(f["delta"]))
    # Locality effect: the same home priced at the city's median locality band.
    band = loc["rent" if p.category == "pg" else p.mode]
    mids = sorted((l["rent" if p.category == "pg" else p.mode][0] * l["rent" if p.category == "pg" else p.mode][1]) ** 0.5 for l in MODEL.localities.values())
    city_mid = mids[len(mids) // 2]
    loc_mid = (band[0] * band[1]) ** 0.5
    return {"fair": round(fair, -2 if p.mode == "rent" else -4), "unit": "per bed" if p.category == "pg" else ("per month" if p.mode == "rent" else "total"),
            "factors": factors[:5],
            "locality": {"name": loc["name"], "vs_city_pct": round((loc_mid / city_mid - 1) * 100)}}


@app.post("/estimate")
def estimate(p: Property):
    loc = _loc(p.locality)
    prop = _prop_dict(p)
    if p.category != "residential":
        return _estimate_other(p, loc, prop)
    r = MODEL.rates(p.locality, prop, p.mode)
    sqft = prop["sqft"]
    total = {k: round(v * sqft, -2 if p.mode == "rent" else -4) for k, v in r.items()}

    # Compare the same home in nearby / similar-tier localities.
    others = sorted((l for l in MODEL.localities.values() if l["id"] != loc["id"]),
                    key=lambda l: abs(l["tier"] - loc["tier"]) * 4 +
                    haversine_km((l["lat"], l["lng"]), (loc["lat"], loc["lng"])))[:4]
    comps = MODEL.rates_batch([(o["id"], prop) for o in others], p.mode)
    comparisons = [{"locality": o["id"], "name": o["name"], "rate": round(c["p50"]),
                    "price": round(c["p50"] * sqft, -2 if p.mode == "rent" else -4)}
                   for o, c in zip(others, comps)]

    out = {"locality": loc["id"], "name": loc["name"], "mode": p.mode, "sqft": sqft,
           "rate": {k: round(v) for k, v in r.items()}, "price": total,
           "band": loc[p.mode], "comparisons": comparisons}
    if p.mode == "buy":
        loan = total["p50"] * LOAN_TO_VALUE
        out["finance"] = {"down_payment": round(total["p50"] - loan, -3), "loan": round(loan, -3),
                          "emi": round(_emi(loan), -2), "rate": HOME_LOAN_RATE, "years": HOME_LOAN_YEARS,
                          "stamp_duty_est": round(total["p50"] * 0.07, -3)}
        rent_r = MODEL.rates(p.locality, prop, "rent")["p50"]
        out["rental_yield"] = round(rent_r * 12 / r["p50"] * 100, 2)
    else:
        out["finance"] = {"min_monthly_income": round(total["p50"] / RENT_TO_INCOME, -3),
                          "deposit_est": round(total["p50"] * 3, -3)}
    return out


def _estimate_other(p: Property, loc: Dict, prop: Dict):
    mm = _model_mode(p)
    r = MODEL.rates(p.locality, prop, mm)
    if p.category == "pg":
        price = {k: round(v, -2) for k, v in r.items()}
        others = sorted((l for l in MODEL.localities.values() if l["id"] != loc["id"]),
                        key=lambda l: haversine_km((l["lat"], l["lng"]), (loc["lat"], loc["lng"])))[:4]
        comps = MODEL.rates_batch([(o["id"], {**prop, "college_km": _college_km({}, o)}) for o in others], "pg")
        return {"locality": loc["id"], "name": loc["name"], "category": "pg", "mode": "rent", "unit": "per bed / month",
                "rate": {k: round(v) for k, v in r.items()}, "price": price,
                "college_km": round(prop["college_km"], 1),
                "comparisons": [{"locality": o["id"], "name": o["name"], "price": round(c["p50"], -2)} for o, c in zip(others, comps)],
                "finance": {"min_monthly_income": round(price["p50"] / RENT_TO_INCOME, -3), "deposit_est": round(price["p50"] * 2, -3)}}
    sqft = prop["sqft"]
    rnd = -2 if p.mode == "rent" else -4
    total = {k: round(v * sqft, rnd) for k, v in r.items()}
    others = sorted((l for l in MODEL.localities.values() if l["id"] != loc["id"]),
                    key=lambda l: abs(l["tier"] - loc["tier"]) * 4 + haversine_km((l["lat"], l["lng"]), (loc["lat"], loc["lng"])))[:4]
    comps = MODEL.rates_batch([(o["id"], prop) for o in others], mm)
    out = {"locality": loc["id"], "name": loc["name"], "category": "commercial", "ctype": p.ctype, "mode": p.mode, "sqft": sqft,
           "rate": {k: round(v) for k, v in r.items()}, "price": total,
           "comparisons": [{"locality": o["id"], "name": o["name"], "rate": round(c["p50"]), "price": round(c["p50"] * sqft, rnd)} for o, c in zip(others, comps)]}
    if p.mode == "buy":
        loan = total["p50"] * 0.65  # commercial loans: lower LTV
        out["finance"] = {"down_payment": round(total["p50"] - loan, -3), "loan": round(loan, -3), "emi": round(_emi(loan), -2),
                          "rate": HOME_LOAN_RATE, "years": HOME_LOAN_YEARS, "stamp_duty_est": round(total["p50"] * 0.07, -3)}
    else:
        out["finance"] = {"deposit_est": round(total["p50"] * (6 if p.ctype in ("office", "showroom") else 3), -3),
                          "per_seat": round(total["p50"] / max(sqft / 60, 1), -2) if p.ctype == "coworking" else None}
    return out


@app.post("/recommend")
def recommend(req: RecommendRequest):
    home = _typical_home(req.bhk, req.sqft, req.furnishing, req.mode)
    locs = list(MODEL.localities.values())
    rates = MODEL.rates_batch([(l["id"], home) for l in locs], req.mode)

    weights = {k: float(v) for k, v in req.priorities.items() if k in PRIORITY_KEYS and v > 0}
    results = []
    for loc, r in zip(locs, rates):
        expected = r["p50"] * home["sqft"]
        ratio = req.budget / expected
        affordable_sqft = req.budget / r["p50"]
        # Affordability: steep fall-off when over budget, gentle penalty when far under.
        if ratio >= 1:
            afford = 1.0 - min(0.25, (ratio - 1.6) * 0.08) if ratio > 1.6 else 1.0
        else:
            afford = max(0.0, ratio) ** 3

        if weights:
            lifestyle = sum(loc["scores"][k] * w for k, w in weights.items()) / (10 * sum(weights.values()))
        else:
            lifestyle = sum(loc["scores"].values()) / (10 * len(loc["scores"]))
        score = 100 * (0.6 * afford + 0.4 * lifestyle)

        if ratio >= 1.15:
            status = "comfortable"
        elif ratio >= 0.97:
            status = "within reach"
        elif ratio >= 0.8:
            status = "stretch"
        else:
            status = "out of range"

        reasons = []
        strong = sorted(weights or loc["scores"], key=lambda k: -loc["scores"][k])
        for k in strong[:2]:
            if loc["scores"][k] >= 7:
                reasons.append("{} {}/10".format(k.replace("_", " ").replace("it hub", "IT hub").capitalize(),
                                                 loc["scores"][k]))
        if ratio >= 1:
            reasons.append("Fits {:,} sq.ft at your budget".format(int(affordable_sqft)))
        else:
            reasons.append("Typical {} BHK is {:.0%} over budget".format(req.bhk, 1 / ratio - 1))

        results.append({"locality": loc["id"], "name": loc["name"], "zone": loc["zone"],
                        "tagline": loc["tagline"], "lat": loc["lat"], "lng": loc["lng"],
                        "score": round(score, 1), "status": status,
                        "expected_price": round(expected, -2 if req.mode == "rent" else -4),
                        "range": [round(r["p10"] * home["sqft"], -2), round(r["p90"] * home["sqft"], -2)],
                        "rate": round(r["p50"]), "affordable_sqft": int(affordable_sqft),
                        "lifestyle": round(lifestyle * 10, 1), "reasons": reasons})

    results.sort(key=lambda x: -x["score"])
    fits = [r for r in results if r["status"] != "out of range"]
    tip = None
    if not fits:
        cheapest = min(results, key=lambda x: x["expected_price"])
        tip = ("Nothing in Kolkata fits a typical {} BHK at this budget. The most affordable is {} at about "
               "₹{:,.0f}. Try a smaller home or a higher budget.").format(req.bhk, cheapest["name"],
                                                                    cheapest["expected_price"])
    elif req.bhk > 1 and len(fits) < 4:
        tip = "Only {} localities fit. Dropping to {} BHK opens up more of the city.".format(len(fits), req.bhk - 1)
    return {"mode": req.mode, "budget": req.budget, "bhk": req.bhk, "sqft": home["sqft"],
            "matches": len(fits), "tip": tip, "results": results[:req.limit]}


@app.post("/fairness")
def fairness(req: FairnessRequest):
    out = {}
    groups: Dict[str, List[Listing]] = {}
    for l in req.listings:
        if l.locality in MODEL.localities and not (l.category == "commercial" and l.ctype not in ("office", "coworking", "shop", "showroom", "warehouse")):
            groups.setdefault(_model_mode(l), []).append(l)
    for mm, group in groups.items():
        preds = MODEL.rates_batch([(l.locality, _prop_dict(l)) for l in group], mm)
        for l, r in zip(group, preds):
            unit = 1 if mm == "pg" else (l.sqft or TYPICAL_SQFT[l.bhk])
            fair = r["p50"] * unit
            delta = (l.price - fair) / fair
            if l.price <= r["p10"] * unit:
                verdict = "great deal"
            elif delta <= 0.06:
                verdict = "fair price"
            elif l.price <= r["p90"] * unit:
                verdict = "slightly high"
            else:
                verdict = "overpriced"
            out[l.id] = {"verdict": verdict, "fair_price": round(fair, -2), "delta_pct": round(delta * 100, 1),
                         "range": [round(r["p10"] * unit, -2), round(r["p90"] * unit, -2)]}
    return {"results": out}


@app.post("/leads/score")
def leads_score(req: LeadScoreRequest):
    return {"results": lead_ai.score_batch([i.model_dump() if hasattr(i, "model_dump") else i.dict() for i in req.items])}


@app.post("/assist/listing")
def assist_listing(req: AssistRequest):
    p = dict(req.property)
    loc = _loc(p.get("locality", ""))
    gen = assist.generate(p, loc, MODEL.colleges)
    q = assist.quality({**p, "description": p.get("description") or ""})
    suggestion = None
    try:
        cat = p.get("category", "residential")
        if cat == "pg":
            rooms = p.get("rooms") or [{"type": "double", "ac": False, "attached_bath": False}]
            sugg = []
            for room in rooms:
                prop = Property(locality=loc["id"], category="pg", occupancy=room.get("type", "double"), gender=p.get("gender", "coed"),
                                food=p.get("food", "veg"), ac=bool(room.get("ac")), attached_bath=bool(room.get("attached_bath")),
                                amenities=p.get("amenities", []), lat=p.get("lat"), lng=p.get("lng"))
                d = _prop_dict(prop)
                r = MODEL.rates(loc["id"], d, "pg")
                sugg.append({"type": room.get("type", "double"), "p10": round(r["p10"], -2), "p50": round(r["p50"], -2), "p90": round(r["p90"], -2)})
            suggestion = {"unit": "per bed / month", "rooms": sugg}
        else:
            prop = Property(locality=loc["id"], category=cat, mode=p.get("mode", "rent"), bhk=int(p.get("bhk") or 2),
                            sqft=float(p.get("sqft") or 950), furnishing=p.get("furnishing", "semi"), floor=int(p.get("floor") or 1),
                            total_floors=max(int(p.get("total_floors") or 5), int(p.get("floor") or 1), 1), age=float(p.get("age") or 5),
                            amenities=p.get("amenities", []), ctype=p.get("ctype", "office"), parking=bool(p.get("parking")))
            est = estimate(prop)
            suggestion = {"unit": "per month" if prop.mode == "rent" else "total", "p10": est["price"]["p10"],
                          "p50": est["price"]["p50"], "p90": est["price"]["p90"]}
    except Exception as e:  # keep the assistant useful even if pricing fails
        suggestion = {"error": str(e)}
    return {"generated": gen, "quality": q, "suggested_price": suggestion}


@app.post("/reviews/analyse")
def reviews_analyse(req: ReviewsRequest):
    return review_ai.analyse(req.reviews)


@app.post("/parse")
def parse(req: ParseRequest):
    return nlp.parse(req.query)


@app.get("/insights")
def insights():
    rows = []
    locs = list(MODEL.localities.values())
    for bhk in (2,):
        rent = MODEL.rates_batch([(l["id"], _typical_home(bhk, None, "semi", "rent")) for l in locs], "rent")
        buy = MODEL.rates_batch([(l["id"], _typical_home(bhk, None, "semi", "buy")) for l in locs], "buy")
        for l, r, b in zip(locs, rent, buy):
            rows.append({"locality": l["id"], "name": l["name"], "rent_rate": round(r["p50"]),
                         "buy_rate": round(b["p50"], -1), "yield_pct": round(r["p50"] * 12 / b["p50"] * 100, 2),
                         "typical_2bhk_rent": round(r["p50"] * TYPICAL_SQFT[2], -2),
                         "typical_2bhk_price": round(b["p50"] * TYPICAL_SQFT[2], -4)})
    rows.sort(key=lambda x: -x["buy_rate"])
    return {"rows": rows}
