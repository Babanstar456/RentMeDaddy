"""
Kolkata market knowledge: locality data + a pricing simulator used to
generate training data for the ML models.

All price bands live in ../data/localities.json so the Node API and this
service always agree.
"""
import hashlib
import json
import math
import os
import random
from typing import Dict, List, Optional

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_PATH = os.path.join(ROOT, "data", "localities.json")

# Esplanade / Dharmatala: the traditional centre of Kolkata.
CITY_CENTRE = (22.5646, 88.3510)

FURNISHING = {"unfurnished": 0, "semi": 1, "full": 2}
AMENITIES = ["lift", "parking", "security", "power_backup", "gym", "pool"]
PRIORITY_KEYS = ["metro", "schools", "nightlife", "greenery", "it_hub", "safety", "hospitals"]
TYPICAL_SQFT = {1: 550, 2: 950, 3: 1350, 4: 1900}


def load_localities() -> List[Dict]:
    with open(DATA_PATH, "r", encoding="utf-8") as fh:
        return json.load(fh)["localities"]


def data_fingerprint() -> str:
    with open(DATA_PATH, "rb") as fh:
        return hashlib.sha1(fh.read()).hexdigest()[:12]


def haversine_km(a, b) -> float:
    lat1, lon1 = map(math.radians, a)
    lat2, lon2 = map(math.radians, b)
    d = math.sin((lat2 - lat1) / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin((lon2 - lon1) / 2) ** 2
    return 6371 * 2 * math.asin(math.sqrt(d))


def locality_features(loc: Dict, mode: str) -> List[float]:
    lo, hi = loc[mode]
    s = loc["scores"]
    return [
        math.log((lo + hi) / 2),
        math.log(hi / lo),
        float(loc["tier"]),
        haversine_km((loc["lat"], loc["lng"]), CITY_CENTRE),
        float(s["metro"]),
        float(s["it_hub"]),
        float(s["greenery"]),
    ]


def property_features(p: Dict) -> List[float]:
    amen = p.get("amenities") or []
    floor = float(p.get("floor", 2))
    total = max(float(p.get("total_floors", 5)), floor, 1.0)
    return [
        float(p.get("bhk", 2)),
        math.log(max(float(p.get("sqft", 900)), 150)),
        float(FURNISHING.get(p.get("furnishing", "semi"), 1)),
        floor,
        floor / total,
        float(p.get("age", 5)),
        float(sum(1 for a in AMENITIES if a in amen)),
        1.0 if "pool" in amen else 0.0,
    ]


def true_rate(loc: Dict, p: Dict, mode: str, rng: Optional[random.Random] = None) -> float:
    """Ground-truth price per sq.ft used by the simulator (with optional noise)."""
    lo, hi = loc[mode]
    # Position inside the locality band: most homes sit mid-band.
    pos = rng.betavariate(2.2, 2.2) if rng else 0.5
    rate = lo * (hi / lo) ** pos

    furn = FURNISHING.get(p.get("furnishing", "semi"), 1)
    bhk = int(p.get("bhk", 2))
    sqft = float(p.get("sqft", TYPICAL_SQFT.get(bhk, 950)))
    floor = int(p.get("floor", 2))
    total = max(int(p.get("total_floors", 5)), floor, 1)
    age = float(p.get("age", 5))
    amen = p.get("amenities") or []
    n_amen = sum(1 for a in AMENITIES if a in amen)

    if mode == "rent":
        rate *= (1.0, 1.09, 1.22)[furn]
        rate *= {1: 1.08, 2: 1.0, 3: 0.97, 4: 1.0}.get(bhk, 1.0)
        rate *= (sqft / 1000.0) ** -0.08
        rate *= 1 - min(age * 0.006, 0.15)
        rate *= 1 + 0.025 * n_amen
    else:
        rate *= (1.0, 1.03, 1.06)[furn]
        rate *= (sqft / 1000.0) ** 0.03
        rate *= 1 - min(age * 0.011, 0.28)
        rate *= 1 + 0.02 * n_amen + (0.03 if "pool" in amen else 0)

    if floor == 0:
        rate *= 0.96
    else:
        rate *= 1 + min(floor / total, 1.0) * (0.06 if total >= 8 else 0.02)

    if rng:
        rate *= math.exp(rng.gauss(0, 0.07))
    return rate


def random_property(rng: random.Random, mode: str) -> Dict:
    bhk = rng.choices([1, 2, 3, 4], weights=[22, 42, 28, 8])[0]
    base = TYPICAL_SQFT[bhk]
    sqft = int(base * rng.uniform(0.75, 1.35))
    total = rng.choice([3, 4, 4, 5, 8, 12, 15, 20, 28])
    floor = rng.randint(0, total)
    age = round(rng.uniform(0, 30) if total < 8 else rng.uniform(0, 12), 1)
    amen = ["security"]
    if total >= 5:
        amen.append("lift")
    for a, prob in (("parking", 0.6), ("power_backup", 0.55), ("gym", 0.25 if total >= 8 else 0.05),
                    ("pool", 0.18 if total >= 12 else 0.0)):
        if rng.random() < prob:
            amen.append(a)
    furnishing = rng.choices(list(FURNISHING), weights=[45, 38, 17] if mode == "buy" else [35, 40, 25])[0]
    return {"bhk": bhk, "sqft": sqft, "floor": floor, "total_floors": total, "age": age,
            "amenities": amen, "furnishing": furnishing}


# =====================================================================
# PG / hostel and commercial simulators
# =====================================================================
COLLEGES_PATH = os.path.join(ROOT, "data", "colleges.json")
PG_AMENITIES = ["wifi", "laundry", "housekeeping", "power_backup", "cctv", "gym", "fridge", "tv"]
OCCUPANCY = {"single": 1, "double": 2, "triple": 3, "four": 4}
GENDER = {"boys": 0, "girls": 1, "coed": 2}
FOOD = {"none": 0, "veg": 1, "nonveg": 2}
CTYPES = ["office", "coworking", "shop", "showroom", "warehouse"]


def load_colleges() -> List[Dict]:
    with open(COLLEGES_PATH, "r", encoding="utf-8") as fh:
        return json.load(fh)["colleges"]


def nearest_college_km(lat: float, lng: float, colleges: List[Dict]) -> float:
    return min(haversine_km((lat, lng), (c["lat"], c["lng"])) for c in colleges)


def pg_features(p: Dict) -> List[float]:
    amen = p.get("amenities") or []
    return [
        float(OCCUPANCY.get(p.get("occupancy", "double"), 2)),
        1.0 if p.get("ac") else 0.0,
        1.0 if p.get("attached_bath") else 0.0,
        float(FOOD.get(p.get("food", "veg"), 1)),
        float(GENDER.get(p.get("gender", "coed"), 2)),
        float(sum(1 for a in PG_AMENITIES if a in amen)),
        min(float(p.get("college_km", 3.0)), 15.0),
    ]


def true_pg_rate(loc: Dict, p: Dict, rng: Optional[random.Random] = None) -> float:
    """Monthly rent per bed. Anchored to the locality's residential rent band."""
    lo, hi = loc["rent"]
    pos = rng.betavariate(2.2, 2.2) if rng else 0.5
    rent_sqft = lo * (hi / lo) ** pos
    bed = 1800 + 120 * rent_sqft  # double sharing, no food, no AC
    bed *= {1: 1.45, 2: 1.0, 3: 0.82, 4: 0.72}[OCCUPANCY.get(p.get("occupancy", "double"), 2)]
    if p.get("ac"):
        bed *= 1.18
    if p.get("attached_bath"):
        bed *= 1.10
    bed *= (1.0, 1.22, 1.28)[FOOD.get(p.get("food", "veg"), 1)]
    if p.get("gender") == "girls":
        bed *= 1.05
    amen = p.get("amenities") or []
    bed *= 1 + 0.02 * sum(1 for a in PG_AMENITIES if a in amen)
    if float(p.get("college_km", 3.0)) < 1.5:
        bed *= 1.08
    if rng:
        bed *= math.exp(rng.gauss(0, 0.08))
    return bed


def random_pg(rng: random.Random, loc: Dict, colleges: List[Dict]) -> Dict:
    amen = [a for a, pr in zip(PG_AMENITIES, [0.9, 0.6, 0.55, 0.6, 0.7, 0.15, 0.4, 0.35]) if rng.random() < pr]
    lat, lng = loc["lat"] + rng.uniform(-0.01, 0.01), loc["lng"] + rng.uniform(-0.01, 0.01)
    return {"occupancy": rng.choices(list(OCCUPANCY), weights=[25, 45, 22, 8])[0], "ac": rng.random() < 0.4,
            "attached_bath": rng.random() < 0.45, "food": rng.choices(list(FOOD), weights=[20, 45, 35])[0],
            "gender": rng.choices(list(GENDER), weights=[42, 38, 20])[0], "amenities": amen,
            "college_km": round(nearest_college_km(lat, lng, colleges), 2)}


def commercial_features(p: Dict) -> List[float]:
    ct = p.get("ctype", "office")
    return [1.0 if ct == c else 0.0 for c in CTYPES] + [
        math.log(max(float(p.get("sqft", 1000)), 80)),
        float(FURNISHING.get(p.get("furnishing", "unfurnished"), 0)),
        float(p.get("floor", 1)),
        float(p.get("age", 8)),
        1.0 if p.get("parking") else 0.0,
    ]


COMM_MULT = {"rent": {"office": 1.3, "coworking": 2.2, "shop": 2.0, "showroom": 1.7, "warehouse": 0.5},
             "buy": {"office": 1.15, "coworking": 1.2, "shop": 1.7, "showroom": 1.5, "warehouse": 0.45}}


def true_commercial_rate(loc: Dict, p: Dict, mode: str, rng: Optional[random.Random] = None) -> float:
    lo, hi = loc[mode]
    pos = rng.betavariate(2.2, 2.2) if rng else 0.5
    rate = lo * (hi / lo) ** pos
    ct = p.get("ctype", "office")
    rate *= COMM_MULT[mode][ct]
    rate *= (float(p.get("sqft", 1000)) / 1000.0) ** -0.06
    rate *= (1.0, 1.08, 1.16)[FURNISHING.get(p.get("furnishing", "unfurnished"), 0)]
    floor = int(p.get("floor", 1))
    if ct in ("shop", "showroom"):
        rate *= 1.2 if floor == 0 else 0.75
    rate *= 1 - min(float(p.get("age", 8)) * (0.008 if mode == "rent" else 0.012), 0.3)
    if p.get("parking"):
        rate *= 1.04
    if rng:
        rate *= math.exp(rng.gauss(0, 0.09))
    return rate


def random_commercial(rng: random.Random, mode: str) -> Dict:
    ct = rng.choices(CTYPES, weights=[40, 12 if mode == "rent" else 2, 25, 10, 13])[0]
    base = {"office": 1500, "coworking": 1200, "shop": 350, "showroom": 1800, "warehouse": 6000}[ct]
    return {"ctype": ct, "sqft": int(base * rng.uniform(0.4, 2.2)), "floor": 0 if ct in ("shop", "showroom", "warehouse") and rng.random() < 0.7 else rng.randint(1, 15),
            "age": round(rng.uniform(0, 25), 1), "parking": rng.random() < 0.5,
            "furnishing": rng.choices(list(FURNISHING), weights=[45, 35, 20] if ct != "coworking" else [0, 10, 90])[0]}
