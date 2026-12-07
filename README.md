# token-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/juzi-builds/token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/juzi-builds/token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Token Launch Radar (Compass v7) ranks 198 pre-token protocols from the sealed DefiLlama snapshot — all 40 watchlist protocols plus above-floor finds and early protocols — pricing each from the snapshot's own live-token comps (trimmed geometric-mean category multiples, shrunk in log space, chosen by leave-one-out validation) with a sublinear TVL scale, tanh-damped growth, log-age maturity and chain breadth, and giving every protocol a seven-step farm plan with concrete costs and times. A launch-probability model fitted on the snapshot itself (logistic regression, 5-fold cross-validated, with per-protocol disclosure of its missing-listing-date adjustment) drives expected values (implied × probability); farm economics are stated under explicit assumptions with capital-weighted capture against a $150 benchmark farmer. The dashboard is sortable and filterable with keyboard-operable rows, shareable #/p/<slug> detail links, a live model sandbox, leave-one-out and calibration evidence, and a full ledger classifying all 758 snapshot protocols with exclusion reasons.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=sjsbvvt1&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
