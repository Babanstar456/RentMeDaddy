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

import joblib
import numpy as np
from sklearn.ensemble import GradientBoostingRegressor

from market import (data_fingerprint, load_localities, locality_features,
                    property_features, random_property, true_rate)

MODEL_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "models")
QUANTILES = (0.1, 0.5, 0.9)
SAMPLES_PER_MODE = 9000


class PriceModel:
    def __init__(self):
        self.localities = {l["id"]: l for l in load_localities()}
        self.models = {}
        self.metrics = {}
        self._load_or_train()

    # ------------------------------------------------------------ training
    def _row(self, loc: Dict, prop: Dict, mode: str) -> List[float]:
        return locality_features(loc, mode) + property_features(prop)

    def _dataset(self, mode: str, seed: int):
        rng = random.Random(seed)
        locs = list(self.localities.values())
        X, y = [], []
        for _ in range(SAMPLES_PER_MODE):
            loc = rng.choice(locs)
            prop = random_property(rng, mode)
            X.append(self._row(loc, prop, mode))
            y.append(math.log(true_rate(loc, prop, mode, rng)))
        return np.array(X), np.array(y)

    def _train(self):
        t0 = time.time()
        for mode, seed in (("rent", 7), ("buy", 11)):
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
        fp = data_fingerprint()
        path = os.path.join(MODEL_DIR, "price_models.joblib")
        if os.path.exists(path):
            blob = joblib.load(path)
            if blob.get("fingerprint") == fp:
                self.models, self.metrics = blob["models"], blob["metrics"]
                return
        self._train()
        os.makedirs(MODEL_DIR, exist_ok=True)
        joblib.dump({"fingerprint": fp, "models": self.models, "metrics": self.metrics}, path)

    # ------------------------------------------------------------ inference
    def rates(self, locality_id: str, prop: Dict, mode: str) -> Dict[str, float]:
        """Return P10/P50/P90 price per sq.ft for one property."""
        return self.rates_batch([(locality_id, prop)], mode)[0]

    def rates_batch(self, items, mode: str) -> List[Dict[str, float]]:
        X = np.array([self._row(self.localities[lid], prop, mode) for lid, prop in items])
        preds = {q: np.exp(self.models[(mode, q)].predict(X)) for q in QUANTILES}
        out = []
        for i in range(len(items)):
            vals = sorted([preds[q][i] for q in QUANTILES])  # guard against quantile crossing
            out.append({"p10": float(vals[0]), "p50": float(vals[1]), "p90": float(vals[2])})
        return out
