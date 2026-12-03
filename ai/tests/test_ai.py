"""Run with: npm run test:ai   (or: cd ai && python -m unittest discover -s tests)"""
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import leads  # noqa: E402
import nlp  # noqa: E402
import reviews  # noqa: E402


class ParserTests(unittest.TestCase):
    def test_rent_query(self):
        p = nlp.parse("2 BHK near metro under 35k in south Kolkata")
        self.assertEqual((p["mode"], p["bhk"], p["budget_max"], p["zone"]), ("rent", 2, 35000.0, "South"))
        self.assertIn("metro", p["priorities"])

    def test_buy_with_crore_and_locality(self):
        p = nlp.parse("3 BHK in Salt Lake budget 1.2 cr with parking")
        self.assertEqual((p["mode"], p["budget_max"], p["localities"]), ("buy", 12000000.0, ["salt-lake"]))
        self.assertNotIn("greenery", p["priorities"], "'Salt Lake' is a place, not a wish for a lake")

    def test_pg_query(self):
        p = nlp.parse("girls pg near jadavpur university with food under 8k")
        self.assertEqual((p["category"], p["gender"], p["food"], p["college"], p["budget_max"]), ("pg", "girls", "veg", "ju", 8000.0))

    def test_commercial_query(self):
        p = nlp.parse("20 seats coworking new town")
        self.assertEqual((p["category"], p["ctype"], p["seats"], p["localities"]), ("commercial", "coworking", 20, ["new-town"]))

    def test_banglish_spellings(self):
        self.assertEqual(nlp.parse("1bhk jadavpore 15-20k")["localities"], ["jadavpur"])
        self.assertEqual(nlp.parse("flat in bhowanipur")["localities"], ["bhawanipore"])


class LeadScoringTests(unittest.TestCase):
    def test_hot_and_cold(self):
        hot = leads.score({"type": "booking", "message": "Need a bed from 5th, ready to pay token", "phone": "98", "budget": 9000}, {"price": 8500})
        cold = leads.score({"type": "message", "message": "just checking, maybe later"})
        self.assertEqual(hot["label"], "hot")
        self.assertEqual(cold["label"], "cold")
        self.assertGreater(hot["score"], cold["score"])
        self.assertTrue(hot["reply"].startswith("Hi"))


class ReviewTests(unittest.TestCase):
    def test_summary_mentions_likes_and_complaints(self):
        s = reviews.analyse([{"rating": 4, "text": "Metro is close and the market is great. Waterlogging in monsoon is bad."}])
        self.assertEqual(s["avg_rating"], 4.0)
        self.assertIn("waterlogging", s["summary"].lower())


if __name__ == "__main__":
    unittest.main()
