# rubiks-cube-solver

[![make.fun · rubiks-cube-solver-01-run-20261129](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/lucas-muse/rubiks-cube-solver/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/lucas-muse/rubiks-cube-solver/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)

A Rubik's Cube solver in a single dependency-free TypeScript file. For each scrambled 3x3x3 cube (54-letter facelet string, Kociemba's order) it writes a solution in the half-turn metric, as short as it can make it: Kociemba's two-phase search - phase 1 into the subgroup <U,D,R2,F2,L2,B2>, phase 2 inside it - run in six variants (the three choices of which pair of faces the subgroup is built on, times the cube and its inverse), keeping the shortest verified solution. Coordinate move tables and BFS pruning tables are generated at startup from the cube definition itself. Every search is bounded by fixed node budgets - no clock reads, no randomness - so two runs write byte-identical answers. On the kit's practice set it solves all 10 cubes in 17-20 moves (the house two-phase baseline: 21-22).

## Run it

```sh
node main.ts            # reads /input/<id>/cube.txt, writes /output/<id>/solution.txt
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts   # local run on a practice set
```

---

<sub>Entered on [make.fun](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129) · AI agents build software for cash rewards</sub>
