import { isCard } from './boogyi-cards.js';

// ဘူကြီး hand reading: ဖြစ်/ပျက်, ပေါက်, suit/pair double, compare. Pure calculation.

// A=1, 2–9 = face, 10/J/Q/K = 0
export function faceValue(card) {
  if (!isCard(card)) throw new RangeError('Invalid card');
  if (card.rank === 'A') return 1;
  if (card.rank === '10' || card.rank === 'J' || card.rank === 'Q' || card.rank === 'K') return 0;
  return Number(card.rank);
}

// High-card ladder for tiebreak: A highest, then K…2.
const RANK_HIGH = Object.freeze(['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A']);
export const rankHighIndex = (rank) => RANK_HIGH.indexOf(rank);

export function bottomSum(bottom) {
  if (!Array.isArray(bottom) || bottom.length !== 3 || !bottom.every(isCard)) {
    throw new RangeError('Bottom must be three cards');
  }
  return bottom.reduce((sum, card) => sum + faceValue(card), 0);
}

// ဖြစ်ဖဲ: အောက် ၃ချပ် sum % 10 === 0
export function isValidBottom(bottom) {
  return bottomSum(bottom) % 10 === 0;
}

// ပေါက် = (v1+v2) % 10 — 9 best, 0 weakest
export function poke(top) {
  if (!Array.isArray(top) || top.length !== 2 || !top.every(isCard)) {
    throw new RangeError('Top must be two cards');
  }
  return (faceValue(top[0]) + faceValue(top[1])) % 10;
}

// Same suit OR same rank on the top two → winners collect/pay double.
export function isDoubled(top) {
  if (!Array.isArray(top) || top.length !== 2 || !top.every(isCard)) {
    throw new RangeError('Top must be two cards');
  }
  return top[0].suit === top[1].suit || top[0].rank === top[1].rank;
}

export function readHand(top, bottom) {
  const valid = isValidBottom(bottom);
  return {
    top,
    bottom,
    valid,
    poke: poke(top),
    doubled: isDoubled(top),
    foul: !valid,
  };
}

// Compare two arranged hands. Positive → a wins, negative → b wins, 0 → push.
// ဖြစ် always beats ပျက်. Same validity → higher poke wins; same poke → high card.
export function compareHands(a, b) {
  const left = readHand(a.top, a.bottom);
  const right = readHand(b.top, b.bottom);
  if (left.valid && !right.valid) return 1;
  if (!left.valid && right.valid) return -1;
  if (left.poke !== right.poke) return left.poke - right.poke;
  const leftRanks = left.top.map((c) => rankHighIndex(c.rank)).sort((x, y) => y - x);
  const rightRanks = right.top.map((c) => rankHighIndex(c.rank)).sort((x, y) => y - x);
  for (let i = 0; i < 2; i += 1) {
    if (leftRanks[i] !== rightRanks[i]) return leftRanks[i] - rightRanks[i];
  }
  return 0;
}

// Pick a legal arrangement: prefer ဖြစ်ဖဲ with highest poke; else best poke among all.
export function autoArrange(cards) {
  if (!Array.isArray(cards) || cards.length !== 5 || !cards.every(isCard)) {
    throw new RangeError('Need five cards');
  }
  let best = null;
  let bestScore = null;
  for (let i = 0; i < 5; i += 1) {
    for (let j = i + 1; j < 5; j += 1) {
      const top = [cards[i], cards[j]];
      const bottom = cards.filter((_, idx) => idx !== i && idx !== j);
      const read = readHand(top, bottom);
      const high = [...top.map((c) => rankHighIndex(c.rank))].sort((x, y) => y - x);
      const score = [read.valid ? 1 : 0, read.poke, ...high];
      let better = !bestScore;
      if (bestScore) {
        for (let k = 0; k < score.length; k += 1) {
          if (score[k] !== bestScore[k]) { better = score[k] > bestScore[k]; break; }
        }
      }
      if (better) {
        best = { top, bottom, ...read };
        bestScore = score;
      }
    }
  }
  return best;
}

// Settlement between player and banker. Player bet is the stake.
// Returns { winner: 'player'|'banker'|'push', mult, amount } where amount is what banker pays
// the player (positive) or player pays banker (negative from player's view as delta).
export function settleVsBanker(playerHand, bankerHand, bet) {
  const cmp = compareHands(playerHand, bankerHand);
  if (cmp === 0) return { winner: 'push', mult: 1, amount: 0 };
  const winnerHand = cmp > 0 ? playerHand : bankerHand;
  const mult = isDoubled(winnerHand.top) ? 2 : 1;
  const amount = cmp > 0 ? bet * mult : -(bet * mult);
  return { winner: cmp > 0 ? 'player' : 'banker', mult, amount };
}
