"""
AI listing assistant for owners: suggested price range (from the trained
models), a listing-quality score with fixes, and a generated title and
description written from the locality's character and the home's features.
"""
import random
from typing import Dict, List

from market import TYPICAL_SQFT, haversine_km

PG_AMEN_LABEL = {"wifi": "high-speed Wi-Fi", "laundry": "laundry", "housekeeping": "daily housekeeping",
                 "power_backup": "power backup", "cctv": "24×7 CCTV", "gym": "a gym", "fridge": "a fridge", "tv": "a TV lounge"}
RES_AMEN_LABEL = {"lift": "lift", "parking": "covered parking", "security": "24×7 security",
                  "power_backup": "power backup", "gym": "gym", "pool": "swimming pool"}
CTYPE_LABEL = {"office": "office space", "coworking": "co-working space", "shop": "shop", "showroom": "showroom",
               "warehouse": "warehouse / godown"}


def _join(items: List[str]) -> str:
    items = [i for i in items if i]
    if len(items) <= 1:
        return "".join(items)
    return ", ".join(items[:-1]) + " and " + items[-1]


def generate(p: Dict, loc: Dict, colleges: List[Dict]) -> Dict:
    rng = random.Random(str(p.get("title", "")) + loc["id"])
    cat = p.get("category", "residential")
    near = ", ".join(loc["landmarks"][:2])
    if cat == "pg":
        gender = {"boys": "boys", "girls": "girls", "coed": "students and professionals"}.get(p.get("gender"), "residents")
        rooms = p.get("rooms") or []
        kinds = _join(sorted({r.get("type", "double") for r in rooms})) or "double"
        cl = None
        if p.get("lat") and p.get("lng"):
            cl = min(colleges, key=lambda c: haversine_km((p["lat"], p["lng"]), (c["lat"], c["lng"])))
        food = {"veg": "home-style veg meals", "nonveg": "veg and non-veg meals", "none": "a shared kitchen"}.get(p.get("food"), "meals")
        amen = _join([PG_AMEN_LABEL[a] for a in p.get("amenities", []) if a in PG_AMEN_LABEL][:4])
        title = "{} PG for {} in {}".format(rng.choice(["Comfortable", "Safe & clean", "Well-kept", "Homely"]), gender.split(" ")[0], loc["name"])
        desc = ("A {} PG for {} in {}, near {}. {} sharing rooms with {}{}. "
                "{}. Everything you need, without the hassle of renting a full flat{}.").format(
            rng.choice(["well-managed", "homely", "secure"]), gender, loc["name"], near, kinds.capitalize(), food,
            (", plus " + amen) if amen else "",
            ("About {:.1f} km from {}".format(haversine_km((p["lat"], p["lng"]), (cl["lat"], cl["lng"])), cl["name"])) if cl else loc["tagline"],
            "" if not cl else " near campus")
    elif cat == "commercial":
        ct = CTYPE_LABEL.get(p.get("ctype"), "commercial space")
        title = "{} sq.ft {} in {}".format(int(p.get("sqft") or 0), ct, loc["name"])
        extras = []
        if p.get("furnishing") in ("semi", "full"):
            extras.append("{}-furnished".format("fully" if p["furnishing"] == "full" else "semi"))
        if p.get("parking"):
            extras.append("dedicated parking")
        if p.get("ctype") in ("shop", "showroom") and int(p.get("floor", 1)) == 0:
            extras.append("ground-floor street frontage")
        desc = ("{} {} in {}, close to {}. {}. Connectivity score {}/10, with metro access rated {}/10. "
                "Suits {}.").format(
            "A" if not extras else "A " + _join(extras), ct, loc["name"], near, loc["tagline"],
            loc["scores"]["metro"], loc["scores"]["metro"],
            {"office": "a growing team or a branch office", "coworking": "startups and freelancers",
             "shop": "retail, a pharmacy or a café", "showroom": "brands that need visibility",
             "warehouse": "distribution and storage"}.get(p.get("ctype"), "businesses"))
    else:
        bhk = int(p.get("bhk") or 2)
        furn = {"full": "fully furnished", "semi": "semi-furnished", "unfurnished": "unfurnished"}.get(p.get("furnishing"), "")
        amen = _join([RES_AMEN_LABEL[a] for a in p.get("amenities", []) if a in RES_AMEN_LABEL][:4])
        title = "{} BHK {} flat in {}".format(bhk, furn, loc["name"]).replace("  ", " ")
        desc = ("A {} {} BHK of {} sq.ft on floor {} in {}, near {}. {}{}. {}").format(
            rng.choice(["bright", "airy", "well-maintained", "spacious"]), bhk, int(p.get("sqft") or TYPICAL_SQFT.get(bhk, 950)),
            p.get("floor", 1), loc["name"], near, "Comes with " + amen if amen else "Practical layout",
            "" if not furn else " and is " + furn, loc["tagline"])
    return {"title": title, "description": desc}


def quality(p: Dict) -> Dict:
    pts, tips = 0, []
    photos = len(p.get("photos") or [])
    pts += min(photos, 6) * 7
    if photos < 4:
        tips.append("Add at least 4 photos. Listings with photos get far more enquiries.")
    desc = p.get("description") or ""
    pts += 20 if len(desc) > 160 else 10 if len(desc) > 60 else 0
    if len(desc) <= 160:
        tips.append("Write a fuller description, or use the AI description.")
    amen = len(p.get("amenities") or [])
    pts += min(amen, 5) * 3
    if amen < 3:
        tips.append("List your amenities (Wi-Fi, power backup, security…).")
    if p.get("price"):
        pts += 8
    if p.get("phone"):
        pts += 5
    else:
        tips.append("Add a contact number so serious tenants can call.")
    if p.get("category") == "pg" and not p.get("rules"):
        tips.append("Add house rules (gate timing, guests, smoking) to set expectations.")
    else:
        pts += 3
    return {"score": min(pts, 100), "tips": tips[:4]}
