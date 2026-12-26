# Fault-risk model and question agent

Question: **if we arrive at this device on this date, will there be a fault?**
The use: put the riskiest devices first in the weekly plan.

**The data is synthetic.** The scores show that the pipeline works, not that it predicts real faults.

## Run

Fill an empty database (name ending `_demo` or `_test`) with `backend/scripts/generate_demo_data.py`, then:

```bash
# ml/
ML_DATABASE_URL=postgresql+psycopg://user:password@localhost:5432/scentops_demo uv run python train.py
uv run pytest
```

## How it works

- `features.py` - one row per device and visit, read in a read-only transaction. Only ids, dates,
  types and counts are read. Every feature uses what was known after the previous visit, plus the
  planned date; the tests check that a row cannot see its own future.
- `train.py` - logistic regression (baseline) against a small PyTorch network. Split by time:
  70% train, 15% validation, 15% test. The network stops early on validation loss, and the decision
  threshold is chosen on validation. Results go to `reports/metrics.md`.

## Reading the results

- The network does not beat logistic regression. The data comes from a rule that is close to
  linear, so a simple model is enough; on this evidence it is the one to use.
- "Generator rule (ceiling)" is the formula that made the data. No model can be expected to rank
  better, and both are close to it.
- The fault rate is higher in the newer periods than in the training period (devices age, and a
  device that failed tends to fail again), so a model used over time would need retraining.
- Faults that are not linked to a device are left out.

## Question agent

Ask in Hebrew, and get rows from the database. It runs on your computer with
[Ollama](https://ollama.com), so nothing is sent to an outside service.

```bash
ollama pull qwen3.5:4b
ML_DATABASE_URL=... uv run python agent.py "לאילו אתרים אין קישור Waze?"
uv run python eval_agent.py     # how often it picks the right query
```

- The model only **chooses** one of the fixed queries in `queries.py` and its arguments. It writes
  no SQL and does not rephrase the results, so it cannot invent rows.
- Its output is not trusted: unknown arguments are dropped, numbers are limited, and a number is
  ignored when the question mentions none.
- Queries run in read-only transactions with a time limit, and select no names of people or phones.
- "None of these" is a tool of its own, because a small model tends to call something anyway.
- `risky_devices` uses the logistic regression from above.
- Results of the evaluation: [reports/agent-qwen3.5-4b.md](reports/agent-qwen3.5-4b.md). The set is
  small, so read the scores as a sanity check.
