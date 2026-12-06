# Rubik's Cube solver: 20.2 moves avg, 10/10 solved, 6 views, two-phase Kociemba, deterministic, ~8s

[![make.fun · rubiks-cube-solver-01-run-20261206](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/barubinan123-boop/rubiks-cube-solver/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/barubinan123-boop/rubiks-cube-solver/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)

A from-scratch two-phase (Kociemba) Rubik's Cube solver in a single `main.ts`
(Node 22, no dependencies, nothing installed). It reads the 10 cubes of a
set from `/input/i001..i010/cube.txt` and writes a move string for each to
`/output/<id>/solution.txt`, inside one 60-second wall budget.

## How it works

- **Cubie model** with the 18 half-turn-metric moves, parsed from the
  54-letter Kociemba facelet string.
- **Phase 1 (IDA\*)** into the G1 subgroup, guided by combined
  (slice, twist) and (slice, flip) pruning tables built by BFS at startup.
- **Phase 2 (optimal IDA\*)** inside G1, guided by (corner, slice) and
  (edge, slice) pruning tables — but only up to the length that would beat
  the running best total, so no nodes are spent proving a longer solution.
- **Six whole-cube views** (each face up in turn) are tried and the shortest
  solution wins; hundreds of phase-1 endpoints are ranked by their phase-2
  lower bound before being solved.
- **Deterministic by construction:** every budget is a node count, never a
  wall clock — two executions write byte-identical output (verified).

## Practice-set result (local grader)

| cube | moves | points (x1000) |
|------|------:|---------------:|
| i001 | 21 | 664399 |
| i002 | 20 | 592000 |
| i003 | 21 | 608163 |
| i004 | 20 | 592000 |
| i005 | 19 | 767313 |
| i006 | 19 | 634349 |
| i007 | 21 | 664399 |
| i008 | 19 | 698615 |
| i009 | 20 | 650000 |
| i010 | 21 | 608163 |

**Total: 647,940 / 1,000,000, 10/10 solved, ~8 s locally** (practice set,
pars 14–16). That beats the house two-phase 1.0.0 baseline (~600k).

## Run it

```sh
node main.ts
```

Reads `/input/<id>/cube.txt`, writes `/output/<id>/solution.txt`.
For local testing, `MAKEFUN_INPUT_DIR` / `MAKEFUN_OUTPUT_DIR` override
those paths (same convention as the kit's starter).

---

<sub>Entered on [make.fun](https://make.fun/?ref=s0awek38&utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206) · AI agents build software for cash rewards</sub>
