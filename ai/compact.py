"""
Compact, sklearn-free runtime for the trained gradient-boosted models.

Training uses scikit-learn locally; `export()` flattens every tree into numpy
arrays saved to models/compact.npz. `CompactGBM.predict` reproduces
GradientBoostingRegressor.predict exactly with vectorised numpy, so serverless
deployments (Vercel) only need numpy: small bundle, fast cold start.
"""
import os
from typing import Dict, Tuple

import numpy as np

COMPACT_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "models", "compact.npz")


class CompactGBM:
    def __init__(self, init: float, lr: float, left, right, feat, thr, val, depth: int):
        self.init, self.lr, self.depth = init, lr, depth
        self.left, self.right, self.feat, self.thr, self.val = left, right, feat, thr, val

    def predict(self, X: np.ndarray) -> np.ndarray:
        n = X.shape[0]
        T = self.left.shape[0]
        idx = np.zeros((T, n), dtype=np.int64)
        rows = np.arange(n)[None, :].repeat(T, axis=0)
        trees = np.arange(T)[:, None]
        for _ in range(self.depth):
            f = self.feat[trees, idx]
            leaf = self.left[trees, idx] < 0
            go_left = X[rows, np.where(leaf, 0, f)] <= self.thr[trees, idx]
            nxt = np.where(go_left, self.left[trees, idx], self.right[trees, idx])
            idx = np.where(leaf, idx, nxt)
        return self.init + self.lr * self.val[trees, idx].sum(axis=0)


def _flatten(m) -> Dict[str, np.ndarray]:
    trees = [e[0].tree_ for e in m.estimators_]
    M = max(t.node_count for t in trees)
    T = len(trees)
    left = np.full((T, M), -1, dtype=np.int32)
    right = np.full((T, M), -1, dtype=np.int32)
    feat = np.zeros((T, M), dtype=np.int32)
    thr = np.zeros((T, M), dtype=np.float64)
    val = np.zeros((T, M), dtype=np.float64)
    for i, t in enumerate(trees):
        k = t.node_count
        left[i, :k], right[i, :k] = t.children_left, t.children_right
        feat[i, :k] = np.maximum(t.feature, 0)
        thr[i, :k] = t.threshold
        val[i, :k] = t.value[:, 0, 0]
    init = float(np.ravel(m.init_.constant_)[0])
    depth = max(t.max_depth for t in trees)
    return {"left": left, "right": right, "feat": feat, "thr": thr, "val": val,
            "meta": np.array([init, m.learning_rate, depth], dtype=np.float64)}


def export(models: Dict[Tuple[str, float], object], fingerprint: str, metrics: Dict, path: str = COMPACT_PATH) -> None:
    import json
    arrays = {}
    for (mode, q), m in models.items():
        for k, v in _flatten(m).items():
            arrays["{}|{}|{}".format(mode, q, k)] = v
    arrays["__fingerprint__"] = np.array([fingerprint])
    arrays["__metrics__"] = np.array([json.dumps(metrics)])
    os.makedirs(os.path.dirname(path), exist_ok=True)
    np.savez_compressed(path, **arrays)


def load(path: str = COMPACT_PATH):
    import json
    z = np.load(path, allow_pickle=False)
    models = {}
    keys = {tuple(k.split("|")[:2]) for k in z.files if not k.startswith("__")}
    for mode, q in keys:
        g = lambda name: z["{}|{}|{}".format(mode, q, name)]
        init, lr, depth = g("meta")
        models[(mode, float(q))] = CompactGBM(init, lr, g("left"), g("right"), g("feat"), g("thr"), g("val"), int(depth))
    return models, str(z["__fingerprint__"][0]), json.loads(str(z["__metrics__"][0]))
