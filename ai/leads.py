"""
AI lead scoring for the owner CRM.

A transparent additive scoring model: each signal contributes log-odds
points, squashed into a 0-100 probability-like score. Signals mirror what
converts in Indian rental enquiries: booking intent, move-in urgency, budget
fit, contactability and engagement. It also drafts a reply the owner can send.
"""
import math
import re
from datetime import datetime, timezone
from typing import Dict, List, Optional

TYPE_WEIGHT = {"booking": 2.2, "visit": 1.5, "callback": 0.8, "message": 0.3}
URGENT = re.compile(r"\b(immediate(ly)?|asap|urgent|today|tomorrow|this week|next week|move[- ]?in|joining|shift(ing)?|from \d{1,2}(st|nd|rd|th)?)\b", re.I)
SERIOUS = re.compile(r"\b(deposit|token|advance|agreement|documents?|aadhaar|confirm|book|finali[sz]e|ready to pay)\b", re.I)
NEGATIVE = re.compile(r"\b(just (checking|looking)|maybe|not sure|later|next year|discount\??|cheaper|negotiable\?)\b", re.I)


def _sigmoid(x: float) -> float:
    return 1 / (1 + math.exp(-x))


def score(lead: Dict, listing: Optional[Dict] = None, history: int = 0) -> Dict:
    msg = lead.get("message") or ""
    pts, reasons = -1.2, []

    t = lead.get("type", "message")
    pts += TYPE_WEIGHT.get(t, 0.3)
    reasons.append({"booking": "Asked to book", "visit": "Wants a site visit", "callback": "Requested a callback",
                    "message": "Sent a message"}.get(t, t))

    if URGENT.search(msg):
        pts += 0.9
        reasons.append("Urgent move-in")
    if SERIOUS.search(msg):
        pts += 0.7
        reasons.append("Mentions deposit/agreement")
    if NEGATIVE.search(msg):
        pts -= 0.8
        reasons.append("Sounds undecided")
    if len(msg) > 80:
        pts += 0.25

    if lead.get("phone"):
        pts += 0.6
        reasons.append("Phone shared")
    else:
        pts -= 0.4

    budget, price = lead.get("budget"), (listing or {}).get("price")
    if budget and price:
        ratio = float(budget) / float(price)
        if ratio >= 1:
            pts += 0.8
            reasons.append("Budget covers the price")
        elif ratio >= 0.9:
            pts += 0.2
            reasons.append("Budget close to price")
        else:
            pts -= 1.0
            reasons.append("Budget {:.0%} below price".format(1 - ratio))

    visit_at = lead.get("visitAt")
    if visit_at:
        try:
            days = (datetime.fromisoformat(str(visit_at).replace("Z", "+00:00")) - datetime.now(timezone.utc)).days
            if 0 <= days <= 3:
                pts += 0.6
                reasons.append("Visit within 3 days")
        except ValueError:
            pass

    if history >= 2:
        pts += 0.4
        reasons.append("Repeat enquirer")

    s = round(_sigmoid(pts) * 100)
    label = "hot" if s >= 70 else "warm" if s >= 45 else "cold"
    return {"score": s, "label": label, "reasons": reasons[:4], "next_action": _next_action(t, label, lead),
            "reply": _reply(lead, listing, label)}


def _next_action(t: str, label: str, lead: Dict) -> str:
    if t == "booking":
        return "Confirm bed/room availability and share the token amount today."
    if t == "visit":
        return "Confirm the visit slot and share the location pin."
    if label == "hot":
        return "Call within the hour, since hot leads go cold fast."
    if label == "warm":
        return "Reply today with photos and the full price breakdown."
    return "Send a short reply and follow up in 3 days."


def _reply(lead: Dict, listing: Optional[Dict], label: str) -> str:
    name = (lead.get("name") or "there").split(" ")[0]
    title = (listing or {}).get("title", "the property")
    t = lead.get("type", "message")
    if t == "booking":
        body = ("Thanks for choosing {}. The {} is available. To confirm your booking we take a token amount, "
                "and the balance deposit is due at move-in. Shall I send the payment details?").format(title, lead.get("roomType") or "room")
    elif t == "visit":
        when = lead.get("visitAt")
        slot = " on " + str(when)[:16].replace("T", " at ") if when else ""
        body = "Happy to show you around {}{}. I'll share the exact location pin before you start.".format(title, slot)
    else:
        body = ("Thanks for your interest in {}. It's available right now. Would you like to visit this week? "
                "I can also send more photos.").format(title)
    return "Hi {}, {} Regards, RentMeDaddy owner".format(name, body)


def score_batch(items: List[Dict]) -> List[Dict]:
    return [score(i.get("lead", {}), i.get("listing"), int(i.get("history", 0))) for i in items]
