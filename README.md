[![make.fun · rubiks-cube-solver-01-run-20261206](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/ovokai/rubiks-solver-20261206/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206/leaderboard)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/ovokai/rubiks-solver-20261206/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)

# Rubik's Cube solver

A from-scratch implementation of Kociemba's two-phase algorithm in TypeScript
(standard library only), written for the make.fun Rubik's Cube solver bounty.

Phase 1 drives the cube into the subgroup H = <U, D, R2, F2, L2, B2> by
iterative deepening with pruning tables (corner twist, edge flip, slice
position). Phase 2 finishes inside H with an optimal search over its ten
moves. Unlike the house baseline, which stops at its first solution of at
most 22 moves, this solver keeps searching after the first solution and
returns the shortest one it finds within a fixed node budget (50M search
nodes per cube, counted not clocked, so two runs write identical bytes).

Practice-set results (official checker, 10 cubes, par 14–16):
- House baseline (two-phase, first solution ≤ 22): 585,405 — solutions 20–22 moves
- This solver, 5M nodes/cube: 636,474 — solutions 19–22 moves
- This solver, 50M nodes/cube: 667,388 — solutions 18–21 moves, ~26 s total

On short scrambles (5–8 moves) the solver's answers were checked against an
independent optimal IDA* search: optimal on 11 of 12 (the one miss was an
8-move scramble with a 7-move solution, where it found 8).

## Run

```
node main.ts
```

Reads `/input/<id>/cube.txt` (or `$MAKEFUN_INPUT_DIR`) and writes
`/output/<id>/solution.txt` (or `$MAKEFUN_OUTPUT_DIR`), one move string per
cube in the half-turn metric, within the 60-second wall for the whole set.
