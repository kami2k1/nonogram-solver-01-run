# Nonogram solver — make.fun bounty entry

Entry for make.fun's **"Build the best nonogram solver, 2 December 2026"**
(competition `nonogram-solver-01-run-20261202`, $150 in USDC).

## What it does

`main.ts` answers all 10 instances of a set in one run (`node /bot/main.ts`):
it reads `/input/<id>/puzzle.txt` and writes `/output/<id>/solution.txt`
(`MAKEFUN_INPUT_DIR` / `MAKEFUN_OUTPUT_DIR` override the paths for local runs).

## Method

Exact solving, no guessing from data, no network, no dependencies:

1. **Line solving** — forward/backward dynamic programming over each
   row/column's block placements, iterated to a fixed point. Every cell all
   placements agree on is fixed; a line with no placement is a contradiction.
2. **Probing** — every unknown cell is tried filled and empty (with line
   solving); a value that contradicts is ruled out, and cells both trials
   agree on are kept.
3. **Depth-first search** — propagation at every node, branching on the
   first unknown cell of the line with the fewest unknown cells.

All budgets are counted in line solves, never wall clock, so two executions
write identical bytes. Budget per puzzle by size (cells): small (≤1000) 20k,
medium (≤2500) 150k, large (>2500) 35k line solves, with a 450k global cap
across the set. The generator's large puzzles are probe-resistant (a full
probe pass settles almost nothing on them), so they get a small budget; the
medium ones are where probing + search pays. An unsolved puzzle is answered
with its propagated partial grid (unknown cells empty) — always a valid
answer in the stated format.

## Results (practice set, kit `grade-local`)

- **Score: 600,000 / 1,000,000** (6 of 10 puzzles solved: i001–i006)
- House baseline line-guess 1.0.0 scores 200,000 on the same set
- Runtime ≈ 17 s per run locally (limit 60 s); two runs byte-identical

## Local check

```sh
mkdir -p out && MAKEFUN_INPUT_DIR=<kit>/practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```
