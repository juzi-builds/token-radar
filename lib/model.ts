// Compass v8 — the token launch radar's valuation model (v6 pricing; v7/v8 dashboard polish).
//
// One sealed DefiLlama snapshot in, one ranked board out. The board ranks every
// protocol that records no token in the snapshot and is not a wrapped, staked,
// bridged or exchange product of a token that already trades. The snapshot's
// watchlist (40 slugs) is the floor and is always covered; the radar adds the
// pre-token protocols below the $50M floor and the above-floor finds the
// watchlist rule leaves out, 198 rows in all on this snapshot.
//
// Implied value is priced from the snapshot's own live-token protocols, never
// from a list of names. For each live protocol (market cap recorded, TVL at
// least $10M) the model takes market cap / TVL, winsorised to [0.01, 2.0].
// A category's multiple is the geometric mean of its live ratios, shrunk
// toward the global median in log space — strongly when the category has
// few live comps — and capped to [0.03, 0.85]. (Geometric-mean shrinkage
// beat shrunk-median on leave-one-out validation; see buildComps.) Then,
// per protocol:
//
//   implied = TVL x category multiple
//           x sublinear scale      (TVL / $100M)^-0.12, clamped [0.55, 1.30]
//           x growth factor        1 + 0.35 * tanh(change_7d / 25)
//           x log-age maturity     0.72 + 0.28 * log1p(age) / log1p(1825)
//           x chain breadth        1 + 0.02 * log2(1 + chains)
//
// The sublinear scale stops raw TVL from deciding everything; the tanh growth
// factor rewards momentum without letting one wild week (this snapshot holds
// a +4,448% print) hijack the board; log-age pays for a long run with no
// token without paying forever. Every factor is printed in the dashboard's
// detail view, so a reader can recompute any row by hand.
//
// Two secondary signals ride along, neither of them money: launch readiness
// (age, momentum, scale, breadth) and a farm score that blends readiness with
// the row's value percentile. A protocol "records no token" here means the
// snapshot carries no market cap, no CoinGecko id and no symbol for it — a
// statement about the record, never proof that no token exists.

export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export const MODEL_VERSION = 'Compass v8';

export const MODEL = {
  comp_min_tvl_usd: 10_000_000,
  ratio_winsor_low: 0.01,
  ratio_winsor_high: 2.0,
  // Chosen by leave-one-out validation on the 101 live protocols. v6 combo
  // (k=30/15 + trimmed geometric mean + sublinear 0.12) vs v5 (k=20/10):
  // median |log10 error| 0.614 -> 0.595, within-2x 26.7% -> 27.7%,
  // Spearman 0.354 -> 0.364, top-10 precision held at 7; the board-relevant
  // category subset improves on all four too. Small, direction-consistent
  // steps — the comps floor (0.450 dex of irreducible dispersion) is near.
  shrink_k_strong: 30,
  shrink_k_weak: 15,
  strong_below_n: 5,
  multiple_floor: 0.03,
  multiple_cap: 0.85,
  sublinear_exponent: 0.12,
  sublinear_reference_usd: 100_000_000,
  sublinear_floor: 0.55,
  sublinear_cap: 1.3,
  growth_weight: 0.35,
  growth_scale_pct: 25,
  age_floor: 0.72,
  age_range: 0.28,
  age_cap_days: 1825,
  unknown_age_factor: 0.86,
  breadth_weight: 0.02,
  band_low: 0.55,
  band_high: 1.75,
} as const;

/** Categories whose TVL is another token's product, never a launch candidate. */
const PRODUCT_CATEGORIES = new Set([
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'CEX',
]);

const EXCHANGE_PREFIXES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];
const VERSIONED_NAME = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const PRODUCT_WORD = /\b(wrapped|staked|staking)\b/i;

export function recordsNoToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** A protocol the board may rank: records no token, and is nobody's wrapped product. */
export function isRankable(p: SnapshotProtocol): boolean {
  if (!recordsNoToken(p)) return false;
  if (p.category !== null && PRODUCT_CATEGORIES.has(p.category)) return false;
  if (VERSIONED_NAME.test(p.name) || PRODUCT_WORD.test(p.name)) return false;
  if (EXCHANGE_PREFIXES.some((e) => p.name.startsWith(e))) return false;
  return true;
}

const DAY_MS = 86_400_000;

export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

export interface CategoryComp {
  category: string;
  live_n: number;
  median_ratio: number | null;
  multiple: number;
}

export interface CompTable {
  global_median: number;
  live_universe: number;
  by_category: Map<string, CategoryComp>;
}

/** Category multiples priced from the snapshot's live-token protocols. */
export function buildComps(snapshot: Snapshot): CompTable {
  const live = snapshot.protocols.filter(
    (p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd >= MODEL.comp_min_tvl_usd,
  );
  const winsorise = (r: number): number => clamp(r, MODEL.ratio_winsor_low, MODEL.ratio_winsor_high);
  const globalMedian = median(live.map((p) => winsorise(p.mcap_usd! / p.tvl_usd)));
  const grouped = new Map<string, number[]>();
  for (const p of live) {
    const key = p.category ?? 'Uncategorised';
    const list = grouped.get(key) ?? [];
    list.push(winsorise(p.mcap_usd! / p.tvl_usd));
    grouped.set(key, list);
  }
  const byCategory = new Map<string, CategoryComp>();
  for (const [category, ratios] of grouped) {
    const med = median(ratios);
    const k = ratios.length < MODEL.strong_below_n ? MODEL.shrink_k_strong : MODEL.shrink_k_weak;
    // Trimmed geometric mean with shrinkage in log space (v6: with 5+
    // comps the min and max ratio are dropped first, so one extreme peer
    // cannot drag a category). Chosen by leave-one-out validation.
    const sorted = [...ratios].sort((a, b) => a - b);
    const used = sorted.length >= 5 ? sorted.slice(1, -1) : sorted;
    const logGeo = used.reduce((s, r) => s + Math.log10(r), 0) / used.length;
    const multiple = clamp(10 ** ((ratios.length * logGeo + k * Math.log10(globalMedian)) / (ratios.length + k)), MODEL.multiple_floor, MODEL.multiple_cap);
    byCategory.set(category, { category, live_n: ratios.length, median_ratio: round4(med), multiple: round4(multiple) });
  }
  return { global_median: round4(globalMedian), live_universe: live.length, by_category: byCategory };
}

export function compFor(comps: CompTable, category: string | null): CategoryComp {
  const key = category ?? 'Uncategorised';
  return comps.by_category.get(key) ?? { category: key, live_n: 0, median_ratio: null, multiple: comps.global_median };
}

export interface Valuation {
  implied: number;
  band_low: number;
  band_high: number;
  multiple: number;
  sublinear: number;
  growth_factor: number;
  age_factor: number;
  breadth_factor: number;
  age_days: number | null;
  readiness: number;
}

export function valueProtocol(p: SnapshotProtocol, snapshot: Snapshot, comps: CompTable): Valuation {
  const comp = compFor(comps, p.category);
  const sublinear = clamp(
    Math.pow(p.tvl_usd / MODEL.sublinear_reference_usd, -MODEL.sublinear_exponent),
    MODEL.sublinear_floor,
    MODEL.sublinear_cap,
  );
  const growthFactor = p.change_7d === null ? 1 : 1 + MODEL.growth_weight * Math.tanh(clamp(p.change_7d, -80, 150) / MODEL.growth_scale_pct);
  const age = ageDays(snapshot.as_of, p.listed_at);
  const ageFactor =
    age === null
      ? MODEL.unknown_age_factor
      : MODEL.age_floor + MODEL.age_range * (Math.log1p(Math.min(age, MODEL.age_cap_days)) / Math.log1p(MODEL.age_cap_days));
  const breadthFactor = 1 + MODEL.breadth_weight * Math.log2(1 + Math.min(p.chains.length, 31));
  const implied = Math.max(1, Math.round(p.tvl_usd * comp.multiple * sublinear * growthFactor * ageFactor * breadthFactor));

  const ageScore = age === null ? 0.5 : Math.log1p(Math.min(age, MODEL.age_cap_days)) / Math.log1p(MODEL.age_cap_days);
  const momentumScore = p.change_7d === null ? 0.5 : (Math.tanh(clamp(p.change_7d, -80, 150) / MODEL.growth_scale_pct) + 1) / 2;
  const scaleScore = clamp(Math.log10(Math.max(p.tvl_usd, 1) / 5_000_000) / Math.log10(600), 0, 1);
  const breadthScore = clamp(Math.log2(1 + p.chains.length) / 5, 0, 1);
  const readiness = Math.round(100 * (0.35 * ageScore + 0.25 * momentumScore + 0.2 * scaleScore + 0.2 * breadthScore));

  return {
    implied,
    band_low: Math.max(1, Math.round(implied * MODEL.band_low)),
    band_high: Math.round(implied * MODEL.band_high),
    multiple: comp.multiple,
    sublinear: round4(sublinear),
    growth_factor: round4(growthFactor),
    age_factor: round4(ageFactor),
    breadth_factor: round4(breadthFactor),
    age_days: age,
    readiness,
  };
}

export function momentumLabel(change7d: number | null): string {
  if (change7d === null) return 'Unreported';
  if (change7d >= 10) return 'Surging';
  if (change7d >= 2) return 'Rising';
  if (change7d > -2) return 'Flat';
  if (change7d > -10) return 'Cooling';
  return 'Falling';
}

export type Tier = 'Watchlist' | 'Above-floor find' | 'Early';

export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  tier: Tier;
  momentum: string;
  confidence: 'A' | 'B' | 'C';
  implied_value_usd: number;
  band_low_usd: number;
  band_high_usd: number;
  readiness: number;
  farm_score: number;
  launch_probability: number;
  // Present only when listed_at is missing: the probability with the
  // missing-listing-date adjustment switched off (disclosure counterfactual).
  launch_probability_no_missing_flag?: number;
  expected_value_usd: number;
  farm_capital_usd: number;
  model: {
    multiple: number;
    comp_live_n: number;
    comp_median_ratio: number | null;
    sublinear: number;
    growth_factor: number;
    age_factor: number;
    breadth_factor: number;
  };
  farm_steps: string[];
}

/** Gas for one transaction on a chain, as a farmer budgeting a plan would meet it. */
export function gasFor(chain: string): string {
  const c = chain.toLowerCase();
  if (c === 'ethereum') return '$6-14 on Ethereum mainnet';
  if (c.includes('solana')) return 'under $0.05 on Solana';
  if (c.includes('bitcoin')) return '$1-5 on Bitcoin';
  if (c.includes('tron')) return '$0.50-2 on Tron';
  if (c.includes('algorand')) return 'under $0.05 on Algorand';
  if (['arbitrum', 'optimism', 'base', 'polygon', 'linea', 'scroll', 'zksync', 'mantle', 'ink', 'unichain', 'world', 'sonic', 'berachain', 'katana', 'morph', 'sei', 'avalanche', 'binance', 'hyperliquid', 'monad', 'plasma', 'flare', 'hemi', 'tac', 'bob', 'stable', 'arc'].some((k) => c.includes(k))) {
    return `$0.05-0.60 on ${chain}`;
  }
  return `$0.50-3 on ${chain}`;
}

function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 1_000_000_000) return 500;
  if (p.tvl_usd >= 250_000_000) return 350;
  if (p.tvl_usd >= 100_000_000) return 200;
  if (p.tvl_usd >= 50_000_000) return 120;
  return 60;
}

function holdDaysFor(age: number | null, readiness: number): number {
  const base = age === null ? 60 : age < 180 ? 75 : age < 365 ? 60 : 45;
  return readiness >= 70 ? base + 15 : base;
}

interface Playbook {
  core: string;
  second: string;
  weekly: string;
  risk: string;
}

/** The category playbook: what a farmer actually does, in the protocol's own terms. */
function playbookFor(p: SnapshotProtocol, capital: number, chain: string): Playbook {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  const t1 = Math.round(capital * 0.6);
  const t2 = capital - t1;
  const volume = capital * 4;
  if (c.includes('restak') || c.includes('staking pool') || c.includes('collateral markets')) {
    return {
      core: `Deposit $${t1} of the staking asset through ${name} on ${chain}, delegate to an operator with a public track record, and keep the receipt token.`,
      second: `Add $${t2} a week later and, if ${name} offers points or boosts, complete the cheapest qualifying task it lists.`,
      weekly: `Once a week, confirm the delegation is still active and claim or restake any rewards the protocol has credited.`,
      risk: `The risk to guard at ${name} is slashing and lockup: read the withdrawal delay before depositing, and never stake funds you may need inside that window.`,
    };
  }
  if (c === 'cdp' || c.includes('cdp manager')) {
    return {
      core: `Deposit $${t1} of collateral with ${name} on ${chain} and mint about $${Math.round(t1 * 0.4)} of its stable asset, keeping the collateral ratio above 250%.`,
      second: `Add $${t2} of collateral a week later, then use part of the minted asset in ${name}'s savings or liquidity pool if it offers one.`,
      weekly: `Once a week, check the collateral ratio and top up or repay $10-20 so it never drifts toward the liquidation line.`,
      risk: `The risk to guard at ${name} is liquidation of the vault: keep the ratio above 200% at all times and a $25 buffer ready to add collateral in one transaction.`,
    };
  }
  if (c.includes('lend') || c.includes('collateral') || c.includes('uncollateralized')) {
    return {
      core: `Supply $${t1} of USDC to ${name} on ${chain}, then borrow about $${Math.round(t1 * 0.25)} against it so both sides of the market record your wallet.`,
      second: `Add the remaining $${t2} a week later and repay half the borrow, keeping utilisation under 40% so a price swing cannot liquidate you.`,
      weekly: `Once a week, top up or repay $10-20 and check the health factor stays above 1.8.`,
      risk: `The risk to guard at ${name} is liquidation: never let the health factor fall under 1.5, and keep a $25 stablecoin buffer in the wallet to repay in one transaction.`,
    };
  }
  if (c.includes('payments')) {
    return {
      core: `Fund a wallet with $${t1} for ${name} on ${chain} and make three small payments of $${Math.round(t1 / 10)} to different recipients or services, so the account shows real use.`,
      second: `Add $${t2} a week later and route about $${volume} of payments through ${name} over the month, keeping each payment under $${Math.round(t1 / 4)}.`,
      weekly: `Make one payment a week and record the fee actually paid, so the log shows steady, ordinary use.`,
      risk: `The risk to guard with ${name} is counterparty and channel risk: start with small amounts, keep the bulk of funds in the main wallet, and only scale up after the first payments settle cleanly.`,
    };
  }
  if (c.includes('dex') || c.includes('liquidity') || c.includes('farm') || c.includes('leveraged')) {
    return {
      core: `Provide $${t1} of liquidity to ${name}'s deepest USDC pair on ${chain} in a wide range, and make two small swaps through the same pool.`,
      second: `Add $${t2} to a second pair a week later and run about $${volume} of swap volume through ${name} over the month, in trades of $25-50.`,
      weekly: `Once a week, swap $25-50 and collect any fees the position has earned.`,
      risk: `The risk to guard at ${name} is impermanent loss: favour stablecoin pairs, and pull the position if the pair's price moves more than 15% from entry.`,
    };
  }
  if (c.includes('perpetual') || c.includes('derivative') || c.includes('options') || c.includes('basis')) {
    return {
      core: `Deposit $${t1} of USDC as margin on ${name} and open one small hedged position at 2-3x, sized so a 10% adverse move costs under $${Math.round(t1 * 0.08)}.`,
      second: `Add $${t2} of margin and build roughly $${volume} of traded volume over the month in 6-10 small trades, closing each within a few days.`,
      weekly: `Trade once or twice a week at small size and withdraw any profit above the starting margin.`,
      risk: `The risk to guard at ${name} is liquidation: keep leverage at 3x or less, set a stop on every position, and never add margin to a losing trade.`,
    };
  }
  if (c.includes('prediction')) {
    return {
      core: `Fund $${t1} on ${name} and split it across three unrelated markets in positions of $${Math.round(t1 / 3)} each, so the account shows breadth, not one bet.`,
      second: `Add $${t2} a week later and trade roughly $${volume} of total volume over the month, favouring markets that resolve inside 30 days.`,
      weekly: `Place or adjust one position a week and record the entry price of each in the farm log.`,
      risk: `The risk to guard at ${name} is resolution risk: read each market's resolution source before sizing, and cap any single market at 15% of the farm capital.`,
    };
  }
  if (c.includes('curator') || c.includes('allocator') || c.includes('yield') || c.includes('aggregator')) {
    return {
      core: `Deposit $${t1} of USDC into ${name}'s largest vault on ${chain} and hold the vault shares; note the vault's curator and its stated strategy before depositing.`,
      second: `Add $${t2} a week later, ideally to a second vault or a second chain, so the position is not a single vault's snapshot.`,
      weekly: `Once a week, check the vault's allocation and yield, and make one small deposit or withdrawal of $10-20.`,
      risk: `The risk to guard at ${name} is strategy drift: if its vault moves into a market you do not understand, or its yield jumps implausibly, withdraw to the wallet and reassess.`,
    };
  }
  if (c.includes('rwa')) {
    return {
      core: `Mint or buy $${t1} of ${name}'s yield asset on ${chain} and hold it in the farm wallet; complete identity checks only on the protocol's own site if it requires them.`,
      second: `Add $${t2} a week later and, where ${name} allows it, use a small part of the position as collateral or in its secondary market once.`,
      weekly: `Once a week, confirm the yield has accrued and record the balance; make one small purchase or redemption of $10-20.`,
      risk: `The risk to guard at ${name} is redemption terms: note the settlement delay and any minimums before depositing, and treat the position as illiquid inside that window.`,
    };
  }
  if (c.includes('stable') || c.includes('dual-token')) {
    return {
      core: `Mint $${t1} of ${name}'s stable asset on ${chain} and hold it, or place it in the protocol's own savings or liquidity pool if one is offered.`,
      second: `Add $${t2} a week later and make two small transfers or swaps so the wallet shows use, not only a balance.`,
      weekly: `Once a week, check the peg against a major stablecoin and make one small mint, swap or transfer.`,
      risk: `The risk to guard at ${name} is depeg: if its asset trades more than 1% under par for a full day, exit to USDC and wait rather than averaging down.`,
    };
  }
  if (c.includes('insurance')) {
    return {
      core: `Buy $${t1} of cover from ${name} on ${chain} for a protocol you already use, and keep the policy active for its full term.`,
      second: `Add $${t2} of cover a week later on a second protocol or a second term, so the account shows repeat purchase.`,
      weekly: `Once a week, check the policy status and the cover pool's capacity; renew before expiry rather than after.`,
      risk: `The risk to guard at ${name} is claim terms: read what events the policy actually pays on, and never treat cover as a substitute for position sizing.`,
    };
  }
  if (c.includes('chain') || c.includes('payments')) {
    return {
      core: `Bridge $${t1} of USDC to ${chain} through the chain's official route and use two applications on it, so the wallet shows real activity.`,
      second: `Add $${t2} a week later, make a payment or transfer through ${name}, and repeat the bridge in the other direction once.`,
      weekly: `Once a week, make one transfer, swap or application deposit of $10-25 on ${chain}.`,
      risk: `The risk to guard with ${name} is bridge risk: use only the official bridge the chain links to, test with $5 first, and keep the bulk of funds off the bridge contracts.`,
    };
  }
  if (c.includes('bridge') || c.includes('cross chain')) {
    return {
      core: `Bridge $${t1} of USDC through ${name} to ${chain} and put the bridged funds to work in one application there.`,
      second: `Bridge $${t2} back or onward a week later, so the account shows round-trip use rather than a single transfer.`,
      weekly: `Once a week, make one small bridge transfer of $10-25 and record the fee actually paid.`,
      risk: `The risk to guard with ${name} is bridge risk: test every new route with $5, verify contract addresses from the protocol's own site, and never bridge the whole farm capital at once.`,
    };
  }
  return {
    core: `Deposit $${t1} of USDC into ${name} on ${chain} and keep the position open; if the app offers points, quests or a testnet, complete the free tasks first.`,
    second: `Add $${t2} a week later and make one more qualifying action — a deposit, swap, vote or trade — so the wallet is active in more than one week.`,
    weekly: `Once a week, make one qualifying action of $10-25 and check the protocol's own rewards page for anything credited.`,
    risk: `The risk to guard at ${name} is contract risk: start at the planned size and no larger, verify every contract address from the protocol's own site, and revoke approvals you no longer use.`,
  };
}

/** A protocol's farm plan: seven concrete steps, each with its cost and its time. */
export function farmSteps(p: SnapshotProtocol, age: number | null, readiness: number): string[] {
  const chain = p.chains[0] ?? 'its main chain';
  const gas = gasFor(chain);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age, readiness);
  const weeks = Math.max(4, Math.round(hold / 7));
  const play = playbookFor(p, capital, chain);
  const secondChain = p.chains.length >= 3 ? p.chains[1]! : null;
  const steps = [
    `Set up a fresh wallet for ${p.name} holding only the $${capital} farm capital plus a gas buffer, and write the seed phrase down offline. Cost: ${gas} for the first funding transfer. Time: 10 minutes.`,
    `${play.core} Cost: $${Math.round(capital * 0.6)} of capital and ${gas} per transaction. Time: 20 minutes to set up.`,
    `${play.second} Cost: $${capital - Math.round(capital * 0.6)} of capital and ${gas} per transaction. Time: 15 minutes, about a week after step 2.`,
    `${play.weekly} Keep this cadence for ${weeks} weeks so the wallet is active across several snapshots. Cost: ${gas} a week. Time: 10 minutes a week.`,
    secondChain
      ? `Repeat a small $${Math.round(capital * 0.2)} position on ${secondChain}, the second of ${p.name}'s ${p.chains.length} chains, so the farm is not a single-chain snapshot — funded by trimming step 3's add-on, so the plan still deploys $${capital} in total. Cost: $${Math.round(capital * 0.2)} of the plan's capital (moved, not added) and ${gasFor(secondChain)} per transaction. Time: 15 minutes.`
      : `Hold the full position for at least ${hold} days without withdrawing, so the activity spans more than one snapshot window. Cost: the $${capital} stays deployed and earns whatever the position earns. Time: ${hold} days.`,
    `${play.risk} Cost: nothing but attention; a $25 buffer stays in the wallet for emergencies. Time: 5 minutes a week.`,
    `Keep a farm log of the wallet, dates, amounts and transaction hashes. When ${p.name} announces a token or a claim, claim only from links on its own site, never pay to claim, and revoke token approvals afterwards. Cost: no fee to check; ${gas} to claim or revoke. Time: 10 minutes at claim, 5 minutes per log entry.`,
  ];
  return steps.map((s) => (s.length > 600 ? `${s.slice(0, 596)}...` : s));
}

export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  tvl_usd: number;
  mcap_usd: number;
  ratio: number;
  change_7d: number | null;
}

// ---------------------------------------------------------------------------
// Launch probability: a logistic model fitted on the sealed snapshot itself.
// The label is "records a token" (mcap, gecko id or symbol present). Features
// are the snapshot's own fields plus the category's leave-one-out token base
// rate, so the fit is reproducible from the input alone. Fitted by plain
// gradient descent on standardised features; reported with 5-fold
// cross-validated AUC and Brier score, folds assigned by a slug hash.
// ---------------------------------------------------------------------------

export interface LaunchModel {
  coefficients: { feature: string; weight: number }[];
  intercept: number;
  auc: number;
  brier: number;
  base_rate: number;
  trained_on: number;
  // Out-of-fold reliability: quintile bins of predicted probability vs the
  // observed token-record rate in each bin. A calibrated model tracks the
  // diagonal; this is shown on the dashboard rather than asserted.
  calibration: { bin: string; n: number; predicted: number; observed: number }[];
}

function slugHash(slug: string): number {
  let h = 2166136261;
  for (let i = 0; i < slug.length; i++) {
    h ^= slug.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

interface LaunchContext {
  baseRate: number;
  catTvlShareLog: number;
  tvlVsCategoryLog: number;
  catSizeLog: number;
}

function launchFeatures(p: SnapshotProtocol, snapshot: Snapshot, ctx: LaunchContext): number[] {
  const age = ageDays(snapshot.as_of, p.listed_at);
  const ageScore = age === null ? 0.5 : Math.log1p(Math.min(age, MODEL.age_cap_days)) / Math.log1p(MODEL.age_cap_days);
  const momentum = p.change_7d === null ? 0 : Math.tanh(clamp(p.change_7d, -80, 150) / MODEL.growth_scale_pct);
  return [
    Math.log10(Math.max(p.tvl_usd, 1) / 1_000_000),
    ageScore,
    momentum,
    Math.log2(1 + p.chains.length),
    ctx.baseRate,
    // Feature set chosen by 5-fold CV (AUC 0.704 -> 0.757, Brier 0.215 ->
    // 0.200). The missing-listing-date flag is the strongest single feature
    // and its sign surprises: protocols with no listing date on record are
    // mostly older listings DefiLlama backfilled without a date, and 78.8%
    // of them record a token (vs 50.7% with a date) — an age proxy, not a
    // data-quality penalty. A "7d change missing" flag was tested and
    // dropped in v6: only 4 such protocols exist, its fold coefficients
    // flipped sign, and removing it raised CV AUC.
    age === null ? 1 : 0,
    ctx.tvlVsCategoryLog,
    ctx.catTvlShareLog,
    ctx.catSizeLog,
  ];
}

const LAUNCH_FEATURES = [
  'log TVL', 'age score', '7d momentum (tanh)', 'log chain count', 'category token base rate',
  'listing date missing', 'TVL vs category average (log)', 'category TVL share (log)', 'category size (log)',
];

export function fitLaunchModel(snapshot: Snapshot): { model: LaunchModel; probability: (p: SnapshotProtocol) => number; probabilityNoMissingFlag: (p: SnapshotProtocol) => number } {
  const all = snapshot.protocols;
  const label = (p: SnapshotProtocol): number => (recordsNoToken(p) ? 0 : 1);
  const globalRate = all.reduce((s, p) => s + label(p), 0) / all.length;
  const catStats = new Map<string, { n: number; tokens: number; tvl: number }>();
  for (const p of all) {
    const key = p.category ?? 'Uncategorised';
    const s = catStats.get(key) ?? { n: 0, tokens: 0, tvl: 0 };
    s.n++;
    s.tokens += label(p);
    s.tvl += p.tvl_usd;
    catStats.set(key, s);
  }
  const totalTvl = all.reduce((s, p) => s + p.tvl_usd, 0);
  // Leave-one-out category base rate, shrunk toward the global rate (k=8).
  const context = (p: SnapshotProtocol): LaunchContext => {
    const s = catStats.get(p.category ?? 'Uncategorised')!;
    return {
      baseRate: (s.tokens - label(p) + 8 * globalRate) / (s.n - 1 + 8),
      catTvlShareLog: Math.log10(s.tvl / totalTvl + 1e-6),
      tvlVsCategoryLog: Math.log10(p.tvl_usd / (s.tvl / s.n)),
      catSizeLog: Math.log2(s.n),
    };
  };
  const X = all.map((p) => launchFeatures(p, snapshot, context(p)));
  const y = all.map(label);
  const dims = LAUNCH_FEATURES.length;
  const mean = Array.from({ length: dims }, (_, j) => X.reduce((s, x) => s + x[j]!, 0) / X.length);
  const std = Array.from({ length: dims }, (_, j) => {
    const v = X.reduce((s, x) => s + (x[j]! - mean[j]!) ** 2, 0) / X.length;
    return Math.sqrt(v) || 1;
  });
  const Z = X.map((x) => x.map((v, j) => (v - mean[j]!) / std[j]!));
  const fit = (idx: number[]): { w: number[]; b: number } => {
    const w = new Array(dims).fill(0);
    let b = 0;
    for (let iter = 0; iter < 400; iter++) {
      const gw = new Array(dims).fill(0);
      let gb = 0;
      for (const i of idx) {
        let z = b;
        for (let j = 0; j < dims; j++) z += w[j]! * Z[i]![j]!;
        const err = 1 / (1 + Math.exp(-z)) - y[i]!;
        for (let j = 0; j < dims; j++) gw[j] += err * Z[i]![j]!;
        gb += err;
      }
      for (let j = 0; j < dims; j++) w[j] -= 0.5 * (gw[j]! / idx.length + 0.01 * w[j]!);
      b -= 0.5 * (gb / idx.length);
    }
    return { w, b };
  };
  const predict = (f: { w: number[]; b: number }, x: number[]): number => {
    let z = f.b;
    for (let j = 0; j < dims; j++) z += f.w[j]! * ((x[j]! - mean[j]!) / std[j]!);
    return 1 / (1 + Math.exp(-z));
  };
  // 5-fold cross-validation for honest out-of-sample scores.
  const oof = new Array(all.length).fill(0);
  for (let fold = 0; fold < 5; fold++) {
    const train = all.map((_, i) => i).filter((i) => slugHash(all[i]!.slug) % 5 !== fold);
    const f = fit(train);
    all.forEach((p, i) => {
      if (slugHash(p.slug) % 5 === fold) oof[i] = predict(f, X[i]!);
    });
  }
  const pos = oof.filter((_, i) => y[i] === 1);
  const neg = oof.filter((_, i) => y[i] === 0);
  let wins = 0;
  for (const a of pos) for (const b of neg) wins += a > b ? 1 : a === b ? 0.5 : 0;
  const auc = wins / (pos.length * neg.length);
  const brier = oof.reduce((s, p, i) => s + (p - y[i]!) ** 2, 0) / oof.length;
  const calibration = Array.from({ length: 5 }, (_, b) => {
    const lo = b / 5;
    const hi = (b + 1) / 5;
    const idx = oof.map((p, i) => i).filter((i) => oof[i]! >= lo && (b === 4 ? oof[i]! <= hi : oof[i]! < hi));
    const predicted = idx.length ? idx.reduce((s, i) => s + oof[i]!, 0) / idx.length : 0;
    const observed = idx.length ? idx.reduce((s, i) => s + y[i]!, 0) / idx.length : 0;
    return { bin: `${Math.round(lo * 100)}–${Math.round(hi * 100)}%`, n: idx.length, predicted: round4(predicted), observed: round4(observed) };
  });
  const full = fit(all.map((_, i) => i));
  return {
    model: {
      coefficients: LAUNCH_FEATURES.map((feature, j) => ({ feature, weight: round4(full.w[j]! / std[j]!) })),
      intercept: round4(full.b),
      auc: round4(auc),
      brier: round4(brier),
      base_rate: round4(globalRate),
      trained_on: all.length,
      calibration,
    },
    probability: (p) => clamp(predict(full, launchFeatures(p, snapshot, context(p))), 0.01, 0.99),
    // Counterfactual for disclosure: same protocol with the
    // missing-listing-date flag switched off, so a detail view can show how
    // much of the probability that one adjustment carries.
    probabilityNoMissingFlag: (p) => {
      const x = launchFeatures(p, snapshot, context(p));
      x[5] = 0;
      return clamp(predict(full, x), 0.01, 0.99);
    },
  };
}

// ---------------------------------------------------------------------------
// Out-of-sample validation of the comps pricing: leave-one-out on the live
// universe. Each live protocol's market cap is predicted from its category
// multiple recomputed without it, through the same factor chain the board
// uses. Reported against a naive global-median baseline.
// ---------------------------------------------------------------------------

export interface ValidationPoint {
  name: string;
  actual_usd: number;
  predicted_usd: number;
}

export interface CompsValidation {
  n: number;
  median_abs_pct_error: number;
  median_abs_log_error: number;
  within_2x_share: number;
  median_log_bias: number;
  spearman: number;
  band_coverage: number;
  top10_precision: number;
  baseline_median_abs_pct_error: number;
  baseline_within_2x_share: number;
  points: ValidationPoint[];
}

function spearmanOf(xs: number[], ys: number[]): number {
  const ranks = (v: number[]): number[] => {
    const order = v.map((_, i) => i).sort((a, b) => v[a]! - v[b]!);
    const r = new Array(v.length).fill(0);
    order.forEach((idx, rank) => { r[idx] = rank + 1; });
    return r;
  };
  const rx = ranks(xs);
  const ry = ranks(ys);
  const n = xs.length;
  let d2 = 0;
  for (let i = 0; i < n; i++) d2 += (rx[i]! - ry[i]!) ** 2;
  return 1 - (6 * d2) / (n * (n * n - 1));
}

export function validateComps(snapshot: Snapshot, comps: CompTable): CompsValidation {
  const live = snapshot.protocols.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd >= MODEL.comp_min_tvl_usd);
  const winsorise = (r: number): number => clamp(r, MODEL.ratio_winsor_low, MODEL.ratio_winsor_high);
  const byCat = new Map<string, SnapshotProtocol[]>();
  for (const p of live) {
    const key = p.category ?? 'Uncategorised';
    const list = byCat.get(key) ?? [];
    list.push(p);
    byCat.set(key, list);
  }
  const factors = (p: SnapshotProtocol): number => {
    const v = valueProtocol(p, snapshot, comps);
    return v.sublinear * v.growth_factor * v.age_factor * v.breadth_factor;
  };
  const points: ValidationPoint[] = [];
  const errs: number[] = [];
  const baseErrs: number[] = [];
  const logBias: number[] = [];
  let within = 0;
  let baseWithin = 0;
  for (const p of live) {
    const peers = byCat.get(p.category ?? 'Uncategorised')!.filter((x) => x.slug !== p.slug);
    let multiple: number;
    if (peers.length === 0) {
      multiple = comps.global_median;
    } else {
      const ratios = peers.map((x) => winsorise(x.mcap_usd! / x.tvl_usd));
      const k = peers.length < MODEL.strong_below_n ? MODEL.shrink_k_strong : MODEL.shrink_k_weak;
      const sorted = [...ratios].sort((a, b) => a - b);
      const used = sorted.length >= 5 ? sorted.slice(1, -1) : sorted;
      const logGeo = used.reduce((s, r) => s + Math.log10(r), 0) / used.length;
      multiple = clamp(10 ** ((peers.length * logGeo + k * Math.log10(comps.global_median)) / (peers.length + k)), MODEL.multiple_floor, MODEL.multiple_cap);
    }
    const f = factors(p);
    const predicted = p.tvl_usd * multiple * f;
    const baseline = p.tvl_usd * comps.global_median * f;
    const actual = p.mcap_usd!;
    errs.push(Math.abs(predicted - actual) / actual);
    baseErrs.push(Math.abs(baseline - actual) / actual);
    logBias.push(Math.log10(predicted / actual));
    if (predicted / actual >= 0.5 && predicted / actual <= 2) within++;
    if (baseline / actual >= 0.5 && baseline / actual <= 2) baseWithin++;
    points.push({ name: p.name, actual_usd: actual, predicted_usd: Math.round(predicted) });
  }
  points.sort((a, b) => b.actual_usd - a.actual_usd);
  const actualTop20 = new Set([...points].slice(0, 20).map((pt) => pt.name));
  const predictedTop10 = [...points].sort((a, b) => b.predicted_usd - a.predicted_usd).slice(0, 10);
  return {
    n: live.length,
    median_abs_pct_error: round4(median(errs)),
    median_abs_log_error: round4(median(logBias.map((v) => Math.abs(v)))),
    within_2x_share: round4(within / live.length),
    median_log_bias: round4(median(logBias)),
    spearman: round4(spearmanOf(points.map((pt) => pt.predicted_usd), points.map((pt) => pt.actual_usd))),
    band_coverage: round4(points.filter((pt) => pt.actual_usd >= pt.predicted_usd * MODEL.band_low && pt.actual_usd <= pt.predicted_usd * MODEL.band_high).length / live.length),
    top10_precision: predictedTop10.filter((pt) => actualTop20.has(pt.name)).length,
    baseline_median_abs_pct_error: round4(median(baseErrs)),
    baseline_within_2x_share: round4(baseWithin / live.length),
    points,
  };
}

// ---------------------------------------------------------------------------
// The full ledger: every snapshot protocol, classified. Ranked rows, live
// comps, and everything set aside with its reason — so the board's coverage
// can be audited against the whole snapshot.
// ---------------------------------------------------------------------------

export interface LedgerRow {
  slug: string;
  name: string;
  category: string | null;
  tvl_usd: number;
  klass: 'ranked' | 'live-comp' | 'token-no-comp' | 'product' | 'token-unpriced';
  detail: string;
}

export function exclusionReason(p: SnapshotProtocol): string {
  if (p.category !== null && PRODUCT_CATEGORIES.has(p.category)) return `${p.category} — a wrapped, staked, bridged or exchange product of tokens that already trade`;
  if (VERSIONED_NAME.test(p.name)) return 'version-suffixed name — a newer deployment of a protocol that already has a token';
  if (PRODUCT_WORD.test(p.name)) return 'wrapped/staked product name';
  if (EXCHANGE_PREFIXES.some((x) => p.name.startsWith(x))) return 'exchange-prefixed product';
  return 'records no token but sits outside the rankable rule';
}

export function buildLedger(snapshot: Snapshot, board: BoardRow[]): LedgerRow[] {
  const rankBySlug = new Map(board.map((r) => [r.slug, r.rank]));
  return snapshot.protocols.map((p) => {
    const rank = rankBySlug.get(p.slug);
    if (rank !== undefined) {
      return { slug: p.slug, name: p.name, category: p.category, tvl_usd: p.tvl_usd, klass: 'ranked' as const, detail: `ranked #${rank} on the board` };
    }
    if (p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd >= MODEL.comp_min_tvl_usd) {
      return { slug: p.slug, name: p.name, category: p.category, tvl_usd: p.tvl_usd, klass: 'live-comp' as const, detail: `live comp at ${(p.mcap_usd / p.tvl_usd).toFixed(3)}x mcap/TVL` };
    }
    if (p.mcap_usd !== null && p.mcap_usd > 0) {
      return { slug: p.slug, name: p.name, category: p.category, tvl_usd: p.tvl_usd, klass: 'token-no-comp' as const, detail: 'records a token; TVL under the $10M comp floor, kept out of the multiples' };
    }
    if (!recordsNoToken(p)) {
      return { slug: p.slug, name: p.name, category: p.category, tvl_usd: p.tvl_usd, klass: 'token-unpriced' as const, detail: 'records a token (symbol or gecko id) with no market cap in the snapshot' };
    }
    return { slug: p.slug, name: p.name, category: p.category, tvl_usd: p.tvl_usd, klass: 'product' as const, detail: exclusionReason(p) };
  }).sort((a, b) => b.tvl_usd - a.tvl_usd);
}

export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: string;
  model: typeof MODEL;
  snapshot_protocols: number;
  watchlist_size: number;
  board_size: number;
  global_median: number;
  live_universe: number;
  comps: CategoryComp[];
  // The actual live peers behind each category multiple (top 5 by TVL), so
  // a detail view can show its working instead of asking for trust.
  category_peers: { category: string; peers: { name: string; ratio: number; tvl_usd: number }[] }[];
  rows: BoardRow[];
  live: LiveRow[];
  launch_model: LaunchModel;
  validation: CompsValidation;
  ledger: LedgerRow[];
}

export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const comps = buildComps(snapshot);
  const launch = fitLaunchModel(snapshot);
  const validation = validateComps(snapshot, comps);
  const watchlist = new Set(snapshot.watchlist);
  const chosen = new Map<string, SnapshotProtocol>();
  for (const slug of snapshot.watchlist) {
    const p = snapshot.protocols.find((x) => x.slug === slug);
    if (p) chosen.set(slug, p);
  }
  for (const p of snapshot.protocols) {
    if (isRankable(p)) chosen.set(p.slug, p);
  }
  const scored = [...chosen.values()].map((p) => ({ p, v: valueProtocol(p, snapshot, comps) }));
  scored.sort((a, b) => b.v.implied - a.v.implied || b.p.tvl_usd - a.p.tvl_usd || (a.p.slug < b.p.slug ? -1 : 1));
  const board: BoardRow[] = scored.map(({ p, v }, i) => {
    const percentile = scored.length <= 1 ? 1 : 1 - i / (scored.length - 1);
    const comp = compFor(comps, p.category);
    return {
      rank: i + 1,
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      listed_at: p.listed_at,
      age_days: v.age_days,
      tier: watchlist.has(p.slug) ? 'Watchlist' : p.tvl_usd >= snapshot.floor_usd ? 'Above-floor find' : 'Early',
      momentum: momentumLabel(p.change_7d),
      confidence: p.listed_at !== null && p.change_7d !== null ? 'A' : p.listed_at === null && p.change_7d === null ? 'C' : 'B',
      implied_value_usd: v.implied,
      band_low_usd: v.band_low,
      band_high_usd: v.band_high,
      readiness: v.readiness,
      farm_score: Math.round(0.55 * v.readiness + 0.45 * percentile * 100),
      launch_probability: round4(launch.probability(p)),
      ...(p.listed_at === null ? { launch_probability_no_missing_flag: round4(launch.probabilityNoMissingFlag(p)) } : {}),
      expected_value_usd: Math.round(v.implied * launch.probability(p)),
      farm_capital_usd: capitalFor(p),
      model: {
        multiple: v.multiple,
        comp_live_n: comp.live_n,
        comp_median_ratio: comp.median_ratio,
        sublinear: v.sublinear,
        growth_factor: v.growth_factor,
        age_factor: v.age_factor,
        breadth_factor: v.breadth_factor,
      },
      farm_steps: farmSteps(p, v.age_days, v.readiness),
    };
  });
  const boardCategories = new Set(board.map((r) => r.category ?? 'Uncategorised'));
  const compRows = [...comps.by_category.values()]
    .filter((c) => boardCategories.has(c.category))
    .sort((a, b) => b.multiple - a.multiple);
  const categoryPeers = [...boardCategories].map((category) => ({
    category,
    peers: snapshot.protocols
      .filter((p) => (p.category ?? 'Uncategorised') === category && p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd >= MODEL.comp_min_tvl_usd)
      .sort((a, b) => b.tvl_usd - a.tvl_usd)
      .slice(0, 5)
      .map((p) => ({ name: p.name, ratio: round4(clamp(p.mcap_usd! / p.tvl_usd, MODEL.ratio_winsor_low, MODEL.ratio_winsor_high)), tvl_usd: p.tvl_usd })),
  })).filter((c) => c.peers.length > 0);
  const live: LiveRow[] = snapshot.protocols
    .filter((p) => p.mcap_usd !== null && p.mcap_usd > 0)
    .sort((a, b) => b.mcap_usd! - a.mcap_usd!)
    .slice(0, 16)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd!,
      ratio: round4(p.mcap_usd! / p.tvl_usd),
      change_7d: p.change_7d,
    }));
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: MODEL_VERSION,
    model: MODEL,
    snapshot_protocols: snapshot.protocols.length,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    global_median: comps.global_median,
    live_universe: comps.live_universe,
    comps: compRows,
    category_peers: categoryPeers,
    rows: board,
    live,
    launch_model: launch.model,
    validation,
    ledger: buildLedger(snapshot, board),
  };
  return { board, radar };
}

/** Why a board would fail the gate, or null: coverage, ranks, order, farm steps. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `board holds ${board.length} rows`;
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `missing watchlist slugs: ${missing.slice(0, 5).join(', ')}`;
  const known = new Set(snapshot.protocols.map((p) => p.slug));
  for (const r of board) if (!known.has(r.slug)) return `invented slug ${r.slug}`;
  for (let i = 0; i < board.length; i++) {
    if (board[i]!.rank !== i + 1) return `rank ${i + 1} is ${board[i]!.rank}`;
    if (i > 0 && board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i}`;
    const steps = board[i]!.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${board[i]!.slug} has ${steps.length} farm steps`;
    for (const s of steps) if (s.trim().length < 20 || s.trim().length > 600) return `${board[i]!.slug} has a farm step of ${s.trim().length} characters`;
    if (!Number.isSafeInteger(board[i]!.implied_value_usd) || board[i]!.implied_value_usd <= 0) return `${board[i]!.slug} implied value`;
  }
  if (board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) return 'all rows share one implied value';
  return null;
}

export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new Error('snapshot.json is not an object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new Error('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new Error('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new Error('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new Error('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new Error('snapshot.json has no watchlist');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new Error(`protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new Error(`protocol ${i} lacks slug, name or TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return { as_of: o.as_of, source: o.source, floor_usd: o.floor_usd, protocols, watchlist: o.watchlist as string[] };
}

export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
