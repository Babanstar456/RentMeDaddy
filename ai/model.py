"""
Price models: gradient-boosted quantile regressors (P10 / P50 / P90) on
log(price per sq.ft), one set for renting and one for buying.

Models are trained on simulated listings drawn from the locality bands and
cached to ai/models/. They retrain automatically when data/localities.json
changes.
"""
import math
import os
import random
import time
from typing import Dict, List

import numpy as np

import compact

from market import (COLLEGES_PATH, commercial_features, data_fingerprint, load_colleges, load_localities,
                    locality_features, pg_features, property_features, random_commercial, random_pg,
                    random_property, true_commercial_rate, true_pg_rate, true_rate)

MODEL_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "models")
QUANTILES = (0.1, 0.5, 0.9)
SAMPLES_PER_MODE = 9000
# Model groups: residential rent/buy, PG beds, commercial rent/buy.
GROUPS = (("rent", 7), ("buy", 11), ("pg", 13), ("comm_rent", 17), ("comm_buy", 19))

# Real asking prices recorded by the Node server (server/history.js).
HISTORY_PATH = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "data", "history", "snapshots.jsonl")
MIN_REAL_ROWS = 60      # per model group, before real data is blended in
REAL_ROW_WEIGHT = 3     # each real listing counts as this many simulated ones


def load_real_rows():
    """Latest snapshot per listing, grouped by model group (rent, buy, comm_rent, comm_buy)."""
    import json
    latest = {}
    try:
        with open(HISTORY_PATH, "r", encoding="utf-8") as fh:
            for line in fh:
                if line.strip():
                    s = json.loads(line)
                    if s.get("cat") != "pg" and s.get("rate") and s.get("sqft"):
                        if s["id"] not in latest or s["d"] > latest[s["id"]]["d"]:
                            latest[s["id"]] = s
    except FileNotFoundError:
        return {}
    groups = {}
    for s in latest.values():
        g = ("comm_" if s["cat"] == "commercial" else "") + s["mode"]
        groups.setdefault(g, []).append(s)
    return groups


def real_fingerprint(groups) -> str:
    # Retrain when a group crosses the threshold or grows by ~50 rows.
    return "r" + "-".join("{}{}".format(g, len(groups.get(g, [])) // 50) for g in ("rent", "buy", "comm_rent", "comm_buy")
                          if len(groups.get(g, [])) >= MIN_REAL_ROWS)


class PriceModel:
    def __init__(self):
        self.localities = {l["id"]: l for l in load_localities()}
        self.colleges = load_colleges()
        self.real_rows = load_real_rows()
        self.models = {}
        self.metrics = {}
        self._load_or_train()

    # ------------------------------------------------------------ training
    def _row(self, loc: Dict, prop: Dict, mode: str) -> List[float]:
        if mode == "pg":
            return locality_features(loc, "rent") + pg_features(prop)
        if mode.startswith("comm_"):
            return locality_features(loc, mode[5:]) + commercial_features(prop)
        return locality_features(loc, mode) + property_features(prop)

    def _dataset(self, mode: str, seed: int):
        rng = random.Random(seed)
        locs = list(self.localities.values())
        X, y = [], []
        for _ in range(SAMPLES_PER_MODE if mode in ("rent", "buy") else 6000):
            loc = rng.choice(locs)
            if mode == "pg":
                prop = random_pg(rng, loc, self.colleges)
                target = true_pg_rate(loc, prop, rng)
            elif mode.startswith("comm_"):
                prop = random_commercial(rng, mode[5:])
                target = true_commercial_rate(loc, prop, mode[5:], rng)
            else:
                prop = random_property(rng, mode)
                target = true_rate(loc, prop, mode, rng)
            X.append(self._row(loc, prop, mode))
            y.append(math.log(target))
        real = self.real_rows.get(mode, [])
        if len(real) >= MIN_REAL_ROWS:
            added = 0
            for s in real:
                loc = self.localities.get(s["loc"])
                if not loc or s["rate"] <= 0:
                    continue
                prop = {"bhk": s.get("bhk") or 2, "sqft": s["sqft"], "floor": s.get("floor") or 1,
                        "total_floors": s.get("total_floors") or 4, "age": s.get("age") or 5,
                        "furnishing": s.get("furnishing") or "semi", "amenities": s.get("amenities") or [],
                        "ctype": s.get("ctype") or "office", "parking": "parking" in (s.get("amenities") or [])}
                row, target = self._row(loc, prop, mode), math.log(s["rate"])
                for _ in range(REAL_ROW_WEIGHT):
                    X.append(row)
                    y.append(target)
                added += 1
            self.metrics.setdefault("real_rows", {})[mode] = added
        # Shuffle so the held-out test split mixes real and simulated rows.
        idx = np.random.RandomState(seed).permutation(len(X))
        return np.array(X)[idx], np.array(y)[idx]

    def _train(self):
        from sklearn.ensemble import GradientBoostingRegressor  # training only; serving can run on numpy alone
        t0 = time.time()
        self.metrics = {}
        for mode, seed in GROUPS:
            X, y = self._dataset(mode, seed)
            split = int(len(X) * 0.85)
            for q in QUANTILES:
                m = GradientBoostingRegressor(loss="quantile", alpha=q, n_estimators=220,
                                              max_depth=4, learning_rate=0.08, subsample=0.9,
                                              random_state=42)
                m.fit(X[:split], y[:split])
                self.models[(mode, q)] = m
            pred = self.models[(mode, 0.5)].predict(X[split:])
            mape = float(np.mean(np.abs(np.exp(pred) - np.exp(y[split:])) / np.exp(y[split:])))
            lo = self.models[(mode, 0.1)].predict(X[split:])
            hi = self.models[(mode, 0.9)].predict(X[split:])
            coverage = float(np.mean((y[split:] >= lo) & (y[split:] <= hi)))
            self.metrics[mode] = {"mape": round(mape, 4), "p10_p90_coverage": round(coverage, 3),
                                  "train_rows": split, "test_rows": len(X) - split}
        self.metrics["trained_seconds"] = round(time.time() - t0, 1)

    def _load_or_train(self):
        """Prefer the compact numpy export (works without scikit-learn, e.g. on Vercel);
        retrain with scikit-learn when the data has changed."""
        base = data_fingerprint() + "-v2"
        fp = base + "|" + real_fingerprint(self.real_rows)
        if os.path.exists(compact.COMPACT_PATH):
            models, cfp, metrics = compact.load()
            # Without local history (e.g. on Vercel) any export of the same base data is current.
            same = cfp == fp or (not os.path.exists(HISTORY_PATH) and cfp.split("|")[0] == base)
            if same:
                self.models, self.metrics = models, metrics
                return
        try:
            import sklearn  # noqa: F401
        except ImportError:
            if os.path.exists(compact.COMPACT_PATH):  # stale but usable: serve it rather than fail
                self.models, _, self.metrics = compact.load()
                self.metrics["stale"] = True
                return
            raise
        self._train()
        compact.export(self.models, fp, self.metrics)
        self.models, _, self.metrics = compact.load()  # serve from the same code path everywhere

    # ------------------------------------------------------------ inference
    def rates(self, locality_id: str, prop: Dict, mode: str) -> Dict[str, float]:
        """Return P10/P50/P90 price per sq.ft (per bed for mode="pg") for one property."""
        return self.rates_batch([(locality_id, prop)], mode)[0]

    def rates_batch(self, items, mode: str) -> List[Dict[str, float]]:
        X = np.array([self._row(self.localities[lid], prop, mode) for lid, prop in items])
        preds = {q: np.exp(self.models[(mode, q)].predict(X)) for q in QUANTILES}
        out = []
        for i in range(len(items)):
            vals = sorted([preds[q][i] for q in QUANTILES])  # guard against quantile crossing
            out.append({"p10": float(vals[0]), "p50": float(vals[1]), "p90": float(vals[2])})
        return out
