# Fault-risk model: results

**The data is synthetic.** These scores show that the pipeline works. They say nothing about
predicting faults in the field.

Split by time:

| set | from | to | rows | faults |
|---|---|---|---|---|
| train | 2025-02-08 | 2026-06-09 | 2928 | 10.9% |
| validation | 2026-06-10 | 2026-09-16 | 620 | 20.0% |
| test | 2026-09-17 | 2026-12-25 | 637 | 22.0% |

Test set (threshold chosen on validation):

| model | PR-AUC | ROC-AUC | precision | recall | faults in top 10% |
|---|---|---|---|---|---|
| Logistic regression | 0.632 | 0.858 | 0.58 | 0.65 | 73% |
| PyTorch network | 0.627 | 0.856 | 0.61 | 0.62 | 71% |
| Generator rule (ceiling) | 0.646 | 0.864 | 0.55 | 0.71 | 76% |

PyTorch PR-AUC over 5 seeds: 0.617 to 0.623.

## Confusion matrix: Logistic regression

| | predicted: no fault | predicted: fault |
|---|---|---|
| no fault | 430 | 67 |
| fault | 49 | 91 |

## Confusion matrix: PyTorch network

| | predicted: no fault | predicted: fault |
|---|---|---|
| no fault | 441 | 56 |
| fault | 53 | 87 |

## Confusion matrix: Generator rule (ceiling)

| | predicted: no fault | predicted: fault |
|---|---|---|
| no fault | 416 | 81 |
| fault | 40 | 100 |
