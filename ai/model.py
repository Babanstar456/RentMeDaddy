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


class PriceModel:
    def __init__(self):
        self.localities = {l["id"]: l for l in load_localities()}
        self.colleges = load_colleges()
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
        return np.array(X), np.array(y)

    def _train(self):
        from sklearn.ensemble import GradientBoostingRegressor  # training only; serving can run on numpy alone
        t0 = time.time()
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
        fp = data_fingerprint() + "-v2"
        if os.path.exists(compact.COMPACT_PATH):
            models, cfp, metrics = compact.load()
            if cfp == fp:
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
