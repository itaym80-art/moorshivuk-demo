"""Train the fault-risk models, compare them on the newest data and write reports/metrics.md.

ML_DATABASE_URL=postgresql+psycopg://... uv run python train.py
"""

import copy
import os
from pathlib import Path

import numpy as np
import torch
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import (
    average_precision_score,
    confusion_matrix,
    precision_recall_curve,
    precision_score,
    recall_score,
    roc_auc_score,
)
from sklearn.preprocessing import StandardScaler
from torch import nn

from features import FEATURES, build_features, load_tables, split_by_time

HERE = Path(__file__).parent
SEEDS = range(5)


def train_network(x_train, y_train, x_val, y_val, seed: int) -> nn.Module:
    """Small network, stopped when the validation loss stops improving."""
    torch.manual_seed(seed)
    model = nn.Sequential(nn.Linear(x_train.shape[1], 16), nn.ReLU(), nn.Dropout(0.3), nn.Linear(16, 1))
    optimizer = torch.optim.AdamW(model.parameters(), lr=3e-3, weight_decay=1e-2)
    loss_fn = nn.BCEWithLogitsLoss()
    xt, yt, xv, yv = (
        torch.tensor(np.asarray(a), dtype=torch.float32) for a in (x_train, y_train, x_val, y_val)
    )

    best_loss, best_state, waited = float("inf"), None, 0
    for _epoch in range(500):
        model.train()
        for batch in torch.randperm(len(xt)).split(64):
            optimizer.zero_grad()
            loss_fn(model(xt[batch]).squeeze(1), yt[batch]).backward()
            optimizer.step()
        model.eval()
        with torch.no_grad():
            val_loss = loss_fn(model(xv).squeeze(1), yv).item()
        if val_loss < best_loss:
            best_loss, best_state, waited = val_loss, copy.deepcopy(model.state_dict()), 0
        else:
            waited += 1
            if waited == 25:
                break
    model.load_state_dict(best_state)
    return model.eval()


def predict(model: nn.Module, x) -> np.ndarray:
    with torch.no_grad():
        return torch.sigmoid(model(torch.tensor(x, dtype=torch.float32)).squeeze(1)).numpy()


def best_threshold(y, probability) -> float:
    """The threshold with the highest F1 - chosen on validation, never on test."""
    precision, recall, thresholds = precision_recall_curve(y, probability)
    f1 = 2 * precision * recall / np.clip(precision + recall, 1e-9, None)
    return float(thresholds[np.argmax(f1[:-1])])


def generator_probability(table) -> np.ndarray:
    """The rule that made the demo data (backend/scripts/generate_demo_data.py).

    No model can rank better than this on synthetic data, so it shows the ceiling.
    """
    score = (
        -4.6
        + 0.9 * np.minimum(table["age_days"] / 730, 3)
        + 0.05 * np.maximum(table["days_since_visit"] - 28, 0)
        + 0.6 * table["is_air_purifier"]
        + 0.4 * table["ladder_large"]
        + 0.9 * np.minimum(table["faults_recent"], 3)
    )
    return (1 / (1 + np.exp(-score))).to_numpy()


def evaluate(y_val, p_val, y_test, p_test) -> dict:
    threshold = best_threshold(y_val, p_val)
    predicted = (p_test >= threshold).astype(int)
    top = np.argsort(-p_test)[: max(1, len(p_test) // 10)]
    return {
        "pr_auc": average_precision_score(y_test, p_test),
        "roc_auc": roc_auc_score(y_test, p_test),
        "precision": precision_score(y_test, predicted, zero_division=0),
        "recall": recall_score(y_test, predicted),
        "top10": float(np.asarray(y_test)[top].mean()),
        "matrix": confusion_matrix(y_test, predicted, labels=[0, 1]),
    }


def report(splits, results, seed_scores) -> str:
    lines = [
        "# Fault-risk model: results",
        "",
        "**The data is synthetic.** These scores show that the pipeline works. They say nothing about",
        "predicting faults in the field.",
        "",
        "Split by time:",
        "",
        "| set | from | to | rows | faults |",
        "|---|---|---|---|---|",
    ]
    for name, part in zip(("train", "validation", "test"), splits, strict=True):
        lines.append(
            f"| {name} | {part['date'].min():%Y-%m-%d} | {part['date'].max():%Y-%m-%d} "
            f"| {len(part)} | {part['label'].mean():.1%} |"
        )
    lines += [
        "",
        "Test set (threshold chosen on validation):",
        "",
        "| model | PR-AUC | ROC-AUC | precision | recall | faults in top 10% |",
        "|---|---|---|---|---|---|",
    ]
    for name, r in results.items():
        lines.append(
            f"| {name} | {r['pr_auc']:.3f} | {r['roc_auc']:.3f} | {r['precision']:.2f} "
            f"| {r['recall']:.2f} | {r['top10']:.0%} |"
        )
    lines += [
        "",
        f"PyTorch PR-AUC over {len(seed_scores)} seeds: {min(seed_scores):.3f} to {max(seed_scores):.3f}.",
        "",
    ]
    for name, r in results.items():
        (tn, fp), (fn, tp) = r["matrix"]
        lines += [
            f"## Confusion matrix: {name}",
            "",
            "| | predicted: no fault | predicted: fault |",
            "|---|---|---|",
            f"| no fault | {tn} | {fp} |",
            f"| fault | {fn} | {tp} |",
            "",
        ]
    return "\n".join(lines)


def main() -> None:
    url = os.environ.get("ML_DATABASE_URL")
    if not url:
        raise SystemExit("Set ML_DATABASE_URL to the database to learn from (it is only read).")
    table = build_features(*load_tables(url))
    splits = split_by_time(table)
    train, val, test = splits
    scaler = StandardScaler().fit(train[FEATURES])
    x_train, x_val, x_test = (scaler.transform(part[FEATURES]) for part in splits)

    logistic = LogisticRegression(max_iter=1000).fit(x_train, train["label"])
    networks = [train_network(x_train, train["label"], x_val, val["label"], seed) for seed in SEEDS]
    val_network = np.mean([predict(m, x_val) for m in networks], axis=0)
    per_seed = [predict(m, x_test) for m in networks]

    results = {
        "Logistic regression": evaluate(
            val["label"],
            logistic.predict_proba(x_val)[:, 1],
            test["label"],
            logistic.predict_proba(x_test)[:, 1],
        ),
        "PyTorch network": evaluate(val["label"], val_network, test["label"], np.mean(per_seed, axis=0)),
        "Generator rule (ceiling)": evaluate(
            val["label"], generator_probability(val), test["label"], generator_probability(test)
        ),
    }
    text = report(splits, results, [average_precision_score(test["label"], p) for p in per_seed])
    (HERE / "reports").mkdir(exist_ok=True)
    (HERE / "reports" / "metrics.md").write_text(text, encoding="utf-8")
    print(text)


if __name__ == "__main__":
    main()
