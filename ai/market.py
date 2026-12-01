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
