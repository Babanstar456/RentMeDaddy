"""
Natural-language search parser.

Turns queries like
    "2bhk near metro under 35k in south kolkata, semi furnished"
    "buy 3 bhk salt lake budget 1.2 cr with parking"
    "cheap 1bhk close to sector v for a single techie"
into structured filters + lifestyle priorities.

Rule-based on purpose: fast, deterministic, works offline, and handles the
spellings Kolkatans actually type (Jadavpore, Bhowanipur, Saltlake...).
"""
import difflib
import re
from typing import Dict, List, Optional

from market import load_localities

ALIASES = {
    "salt-lake": ["salt lake", "saltlake", "bidhannagar", "bidhan nagar", "sector v", "sector 5", "sec v"],
    "new-town": ["new town", "newtown", "action area", "eco park"],
    "park-street": ["park street", "park st", "parkstreet", "camac street", "camac st"],
    "chowringhee": ["chowringhee", "esplanade", "dharmatala", "maidan"],
    "bhawanipore": ["bhawanipore", "bhawanipur", "bhowanipore", "bhowanipur", "jatin das park"],
    "jadavpur": ["jadavpur", "jadavpore", "jodhpur park", "8b"],
    "tollygunge": ["tollygunge", "tolly", "tollyganj", "tollygunj"],
    "rabindra-sarobar": ["rabindra sarobar", "southern avenue", "lake area", "lake gardens", "dhakuria lake", "sarobar"],
    "south-city": ["south city", "prince anwar shah", "anwar shah"],
    "em-bypass": ["em bypass", "bypass", "kasba", "anandapur", "ruby", "mukundapur"],
    "ballygunge": ["ballygunge", "gariahat", "ballygunj"],
    "alipore": ["alipore", "alipur", "new alipore"],
    "behala": ["behala", "sakherbazar", "sakher bazar"],
    "garia": ["garia", "kavi nazrul", "boral", "narendrapur"],
    "joka": ["joka", "thakurpukur"],
    "barasat": ["barasat"],
    "madhyamgram": ["madhyamgram", "madhyamgaon"],
    "dum-dum": ["dum dum", "dumdum", "nagerbazar", "nager bazar"],
    "rajarhat": ["rajarhat", "kestopur", "baguiati"],
    "howrah": ["howrah", "shibpur", "santragachi"],
}

ZONES = {
    "South": ["south kolkata", "south calcutta", "south side"],
    "North": ["north kolkata", "north calcutta"],
    "East": ["east kolkata", "eastern side"],
    "Central": ["central kolkata", "central calcutta", "heart of the city", "city centre", "city center"],
    "South-West": ["south west", "southwest"],
    "West": ["west bank", "across the river"],
}

PRIORITY_WORDS = {
    "metro": ["metro", "subway", "station", "commute", "transport", "connectivity"],
    "schools": ["school", "schools", "kids", "children", "family", "families"],
    "nightlife": ["nightlife", "pub", "pubs", "bar", "bars", "cafe", "cafes", "restaurants", "party", "food"],
    "greenery": ["green", "park", "parks", "lake", "quiet", "peaceful", "calm", "trees", "nature"],
    "it_hub": ["it hub", "sector v", "sector 5", "techie", "tech", "office", "it park", "software", "wfo"],
    "safety": ["safe", "safety", "secure", "women", "single girl", "girls"],
    "hospitals": ["hospital", "hospitals", "parents", "elderly", "senior", "medical"],
}

AMENITY_WORDS = {
    "parking": ["parking", "car park", "garage"],
    "lift": ["lift", "elevator"],
    "gym": ["gym", "fitness"],
    "pool": ["pool", "swimming"],
    "power_backup": ["power backup", "backup", "generator", "dg"],
    "security": ["security", "gated", "guard"],
}

UNIT = {"k": 1e3, "thousand": 1e3, "l": 1e5, "lakh": 1e5, "lakhs": 1e5, "lac": 1e5, "lacs": 1e5,
        "cr": 1e7, "crore": 1e7, "crores": 1e7}
AMOUNT = r"(\d+(?:\.\d+)?)\s*(k|thousand|lakhs?|lacs?|l|cr|crores?)?\b"


def _money(num: str, unit: Optional[str]) -> float:
    return float(num) * UNIT.get((unit or "").lower(), 1)


def _has(text: str, phrase: str) -> bool:
    return re.search(r"(?<![a-z])" + re.escape(phrase) + r"(?![a-z])", text) is not None


def parse(query: str) -> Dict:
    text = " " + query.lower().replace(",", " ").replace("₹", " ").replace("rs.", " ").replace("inr", " ") + " "
    text = re.sub(r"\s+", " ", text)
    out: Dict = {"query": query, "mode": None, "bhk": None, "budget_min": None, "budget_max": None,
                 "sqft": None, "localities": [], "zone": None, "furnishing": None,
                 "amenities": [], "priorities": {}, "understood": []}

    # --- mode
    if re.search(r"\b(buy|buying|purchase|own|sale|invest|investment|emi|resale)\b", text):
        out["mode"] = "buy"
    elif re.search(r"\b(rent|renting|lease|rental|pg|tenant|monthly)\b", text):
        out["mode"] = "rent"

    # --- BHK
    m = re.search(r"(\d)\s*-?\s*(bhk|bed|bedroom|bedrooms|b\.h\.k)", text)
    if m:
        out["bhk"] = min(int(m.group(1)), 4)
    elif re.search(r"\b(studio|1rk|1 rk|single room)\b", text):
        out["bhk"] = 1
    else:
        words = {"one": 1, "two": 2, "three": 3, "four": 4}
        m = re.search(r"\b(one|two|three|four)\s*(bhk|bed|bedroom)", text)
        if m:
            out["bhk"] = words[m.group(1)]

    # --- sqft (strip it from the text so it isn't mistaken for budget)
    m = re.search(r"(\d{3,5})\s*(sq\.?\s*ft|sqft|sft|square feet|sq feet)", text)
    if m:
        out["sqft"] = int(m.group(1))
        text = text.replace(m.group(0), " ")
    text_no_bhk = re.sub(r"\d\s*-?\s*(bhk|bed|bedroom|bedrooms)", " ", text)

    # --- budget: ranges first, then "under X", "around X", bare amounts with a unit
    m = re.search(AMOUNT.replace(r"\b", "") + r"\s*(?:-|to)\s*" + AMOUNT, text_no_bhk)
    if m:
        hi_unit = m.group(4)
        lo = _money(m.group(1), m.group(2) or hi_unit)
        hi = _money(m.group(3), hi_unit)
        out["budget_min"], out["budget_max"] = min(lo, hi), max(lo, hi)
    else:
        m = re.search(r"(under|below|upto|up to|within|max|maximum|less than|budget|not more than|around|about|near|~)\s*(?:of\s*)?" + AMOUNT, text_no_bhk)
        if m:
            val = _money(m.group(2), m.group(3))
            if m.group(1) in ("around", "about", "near", "~"):
                out["budget_min"], out["budget_max"] = val * 0.85, val * 1.15
            else:
                out["budget_max"] = val
        else:
            m = re.search(r"(\d+(?:\.\d+)?)\s*(k|thousand|lakhs?|lacs?|l|cr|crores?)\b", text_no_bhk)
            if m:
                out["budget_max"] = _money(m.group(1), m.group(2))
    if re.search(r"\b(cheap|affordable|budget friendly|low budget)\b", text):
        out["understood"].append("price-sensitive")

    # Infer mode from budget magnitude if the user didn't say.
    if out["mode"] is None and out["budget_max"]:
        out["mode"] = "buy" if out["budget_max"] >= 1_500_000 else "rent"

    # --- localities (aliases, then fuzzy match on tokens for typos)
    found: List[str] = []
    for lid, names in ALIASES.items():
        if any(_has(text, n) for n in names):
            found.append(lid)
    if not found:
        vocab = {n: lid for lid, names in ALIASES.items() for n in names}
        tokens = re.findall(r"[a-z]{5,}", text)
        for tok in tokens:
            hit = difflib.get_close_matches(tok, list(vocab), n=1, cutoff=0.84)
            if hit and vocab[hit[0]] not in found:
                found.append(vocab[hit[0]])
    out["localities"] = found

    for zone, names in ZONES.items():
        if any(_has(text, n) for n in names):
            out["zone"] = zone
            break
    if out["zone"] is None:
        m = re.search(r"\b(south|north|east|central|west)\b", text)
        if m and not found:
            out["zone"] = m.group(1).capitalize()

    # --- furnishing
    if re.search(r"semi[\s-]?furnished|semi furnish", text):
        out["furnishing"] = "semi"
    elif re.search(r"\bunfurnished|bare\b", text):
        out["furnishing"] = "unfurnished"
    elif re.search(r"fully[\s-]?furnished|\bfurnished\b", text):
        out["furnishing"] = "full"

    # --- amenities & priorities
    # Remove locality names first so "Salt Lake" doesn't read as "wants a lake",
    # but keep IT-hub intent when someone names Sector V.
    prio_text = text
    for lid in found:
        for n in sorted(ALIASES[lid], key=len, reverse=True):
            if n.startswith("sec") and _has(prio_text, n):
                prio_text += " it hub "
            prio_text = re.sub(r"(?<![a-z])" + re.escape(n) + r"(?![a-z])", " ", prio_text)
    out["amenities"] = [a for a, ws in AMENITY_WORDS.items() if any(_has(text, w) for w in ws)]
    for key, ws in PRIORITY_WORDS.items():
        hits = sum(1 for w in ws if _has(prio_text, w))
        if hits:
            out["priorities"][key] = min(1.0, 0.6 + 0.2 * hits)

    _category(text, out)
    out["understood"] = _summary(out) + out["understood"]
    return out


COLLEGE_ALIASES = {
    "ju": ["jadavpur university", "ju campus", "ju"], "presidency": ["presidency"], "cu": ["calcutta university", "college street"],
    "xaviers": ["xavier", "xaviers", "sxc"], "loreto": ["loreto"], "asutosh": ["asutosh"], "sskm": ["sskm", "pg hospital", "ipgmer"],
    "iim": ["iim", "iimc"], "iem": ["iem"], "techno": ["techno india", "techno main"], "heritage": ["heritage"],
    "amity": ["amity"], "snu": ["sister nivedita", "snu"], "nsec": ["nsec", "netaji subhash engineering"],
    "behala-college": ["behala college"], "motijheel": ["motijheel"], "iiest": ["iiest", "besu", "shibpur"],
    "wbsu": ["wbsu", "state university"], "adamas": ["adamas"], "brainware": ["brainware"],
}
CTYPE_WORDS = {"coworking": ["coworking", "co-working", "cowork", "shared office", "seats", "seat"],
               "office": ["office", "it park", "commercial space"], "showroom": ["showroom"],
               "shop": ["shop", "retail", "store", "outlet"], "warehouse": ["warehouse", "godown", "storage"]}


def _category(text: str, out: Dict) -> None:
    """Detect PG/hostel and commercial intent and their specific filters."""
    out.update({"category": "residential", "gender": None, "occupancy": None, "food": None, "for": None,
                "ctype": None, "college": None, "seats": None, "ac": None, "attached_bath": None})
    if re.search(r"\b(pg|p\.g\.|paying guest|hostel|co-?living|mess|bed|sharing)\b", text):
        out["category"] = "pg"
        out["mode"] = "rent"
        if re.search(r"\b(girls?|ladies|women|female)\b", text):
            out["gender"] = "girls"
        elif re.search(r"\b(boys?|gents|men|male)\b", text):
            out["gender"] = "boys"
        elif re.search(r"\b(co-?ed|unisex|co-?living|mixed)\b", text):
            out["gender"] = "coed"
        for occ, pat in (("single", r"single|private room|1 sharing"), ("double", r"double|twin|2 sharing"),
                         ("triple", r"triple|3 sharing"), ("four", r"four|4 sharing|dorm")):
            if re.search(r"\b(" + pat + r")\b", text):
                out["occupancy"] = occ
                break
        if re.search(r"non[- ]?veg", text):
            out["food"] = "nonveg"
        elif re.search(r"\b(veg|food|meals?|mess|tiffin)\b", text):
            out["food"] = "veg"
        elif re.search(r"without food|no food|self cook", text):
            out["food"] = "none"
        if re.search(r"\b(students?|college|university)\b", text):
            out["for"] = "students"
        elif re.search(r"\b(working|professionals?|office goers?|employees?)\b", text):
            out["for"] = "professionals"
        if re.search(r"\b(ac|a\.c\.|air ?condition(ed|er)?)\b", text):
            out["ac"] = True
        if re.search(r"attached (bath|washroom|toilet)", text):
            out["attached_bath"] = True
        for cid, names in COLLEGE_ALIASES.items():
            if any(_has(text, n) for n in names):
                out["college"] = cid
                break
        if not re.search(r"\b(nightlife|pubs?|bars?|party|cafes?)\b", text):
            out["priorities"].pop("nightlife", None)  # "with food" is about meals, not nightlife
        # BHK / sqft don't apply to beds.
        out["bhk"], out["sqft"] = None, None
        return
    for ct, words in CTYPE_WORDS.items():
        if any(_has(text, w) for w in words):
            out["category"] = "commercial"
            out["ctype"] = ct
            m = re.search(r"(\d{1,4})\s*(seats?|seater|desks?)", text)
            if m:
                out["seats"] = int(m.group(1))
                out["ctype"] = "coworking"
            if out["mode"] is None:
                out["mode"] = "rent"
            out["bhk"] = None
            return


def _fmt_money(v: float) -> str:
    if v >= 1e7:
        return "₹{:.2f} Cr".format(v / 1e7).replace(".00", "")
    if v >= 1e5:
        return "₹{:.1f} L".format(v / 1e5).replace(".0 ", " ")
    return "₹{:,.0f}".format(v)


def _summary(p: Dict) -> List[str]:
    names = {l["id"]: l["name"] for l in load_localities()}
    s = []
    if p["mode"]:
        s.append("to " + p["mode"])
    if p["bhk"]:
        s.append("{} BHK".format(p["bhk"]))
    if p["budget_min"] and p["budget_max"]:
        s.append("{} – {}".format(_fmt_money(p["budget_min"]), _fmt_money(p["budget_max"])))
    elif p["budget_max"]:
        s.append("under " + _fmt_money(p["budget_max"]))
    if p["sqft"]:
        s.append("~{} sq.ft".format(p["sqft"]))
    if p["localities"]:
        s.append("in " + ", ".join(names.get(l, l) for l in p["localities"]))
    elif p["zone"]:
        s.append(p["zone"] + " Kolkata")
    if p["furnishing"]:
        s.append({"semi": "semi-furnished", "full": "fully furnished", "unfurnished": "unfurnished"}[p["furnishing"]])
    if p.get("category") == "pg":
        s.insert(0, "PG / hostel")
        s += [x for x in [p.get("gender") and p["gender"] + " only" if p.get("gender") != "coed" else p.get("gender") and "co-ed",
                          p.get("occupancy") and p["occupancy"] + " sharing",
                          p.get("food") and {"veg": "with food", "nonveg": "non-veg food", "none": "without food"}[p["food"]],
                          p.get("for") and "for " + p["for"], p.get("ac") and "AC",
                          p.get("college") and "near " + p["college"].upper()] if x]
    elif p.get("category") == "commercial":
        s.insert(0, "commercial · " + (p.get("ctype") or "space"))
        if p.get("seats"):
            s.append("{} seats".format(p["seats"]))
    s += ["with " + a.replace("_", " ") for a in p["amenities"]]
    s += ["cares about " + k.replace("_", " ") for k in p["priorities"]]
    return s
