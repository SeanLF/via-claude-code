# Evals

What only a real model can show: Claude driving a `via` agent end to end. Everything else is a test (see CONTRIBUTING.md, Tests).

`pnpm eval` runs these with `claude plugin eval`, on Haiku as the main model, capped at $0.50; a run costs about $0.01. `--allow-real-servers` starts `via`'s own `step` server, which `via` agents need. Run before a release and after a harness bump; not in CI, as it needs your Claude login.

Each case runs in a fresh home, so a harness's own login isn't there: OpenCode runs on its free models. pi runs on Meta's Ember with your key: export `EVAL_META_API_KEY` (only `EVAL_*` variables reach a run), and the case's `home.sh` points pi's `models.json` at it (`--scaffold` runs it). Codex and agy need their logins; `relay/checks/` covers them live.
