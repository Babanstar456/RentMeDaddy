"""
Locality review sentiment: lexicon-based aspect sentiment and an AI summary
("Residents love the metro access; common complaints are waterlogging").
"""
import re
from collections import Counter
from typing import Dict, List

ASPECTS = {
    "connectivity": ["metro", "bus", "auto", "commute", "connectivity", "transport", "station", "traffic", "cab"],
    "safety": ["safe", "safety", "secure", "police", "night", "women", "theft", "crime"],
    "amenities": ["market", "mall", "shops", "hospital", "school", "restaurants", "food", "cafe", "gym", "park"],
    "environment": ["green", "clean", "quiet", "noise", "pollution", "waterlogging", "flood", "lake", "trees", "garbage", "dust"],
    "value": ["price", "rent", "expensive", "cheap", "affordable", "value", "costly", "budget"],
}
POS = set("good great excellent love lovely safe clean quiet green peaceful convenient affordable cheap friendly best nice "
          "easy close nearby well-connected vibrant helpful spacious beautiful".split())
NEG = set("bad poor dirty noisy unsafe expensive costly crowded congested waterlogging flood flooded garbage far "
          "worst terrible traffic dust pollution lacking broken slow".split())
NEGATORS = {"not", "no", "never", "hardly", "isn't", "aren't", "wasn't", "don't"}


def _sent(tokens: List[str]) -> int:
    s, flip = 0, False
    for t in tokens:
        if t in NEGATORS:
            flip = True
            continue
        v = 1 if t in POS else -1 if t in NEG else 0
        s += -v if flip else v
        if v:
            flip = False
    return s


def analyse(reviews: List[Dict]) -> Dict:
    aspect_scores: Dict[str, List[int]] = {a: [] for a in ASPECTS}
    pos_terms, neg_terms = Counter(), Counter()
    overall = []
    for r in reviews:
        text = (r.get("text") or "").lower()
        for sentence in re.split(r"[.!?;\n]+", text):
            toks = re.findall(r"[a-z'-]+", sentence)
            if not toks:
                continue
            s = _sent(toks)
            overall.append(s)
            for a, kws in ASPECTS.items():
                hit = [k for k in kws if k in toks]
                if hit:
                    aspect_scores[a].append(s)
                    (pos_terms if s > 0 else neg_terms if s < 0 else Counter()).update(hit)
    aspects = {}
    for a, v in aspect_scores.items():
        if v:
            pos = sum(1 for x in v if x > 0)
            aspects[a] = round(10 * (pos + 0.5 * sum(1 for x in v if x == 0)) / len(v), 1)
    ratings = [float(r["rating"]) for r in reviews if r.get("rating")]
    love = [k for k, _ in pos_terms.most_common(2)]
    hate = [k for k, _ in neg_terms.most_common(2)]
    summary = []
    if love:
        summary.append("Residents like the " + " and ".join(love))
    if hate:
        summary.append("common complaints mention " + " and ".join(hate))
    return {
        "count": len(reviews),
        "avg_rating": round(sum(ratings) / len(ratings), 1) if ratings else None,
        "aspects": aspects,
        "sentiment": round(sum(1 for x in overall if x > 0) / len(overall) * 100) if overall else None,
        "summary": ("; ".join(summary) + ".").capitalize() if summary else "Not enough reviews yet for a summary.",
    }
