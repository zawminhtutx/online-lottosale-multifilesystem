import { isCard } from './boogyi-cards.js';
import { BOOGYI_DEFAULTS, boogyiPayoutRates } from './boogyi-settings.js';

// ဘူကြီး hand reading: ဖြစ်/ပျက်, ပေါက်, ဘူကြီး, ဘူးလေး, suit double/quintuple, compare.

// A=1, 2–9 = face, 10/J/Q/K = 0
export function faceValue(card) {
  if (!isCard(card)) throw new RangeError('Invalid card');
  if (card.rank === 'A') return 1;
  if (card.rank === '10' || card.rank === 'J' || card.rank === 'Q' || card.rank === 'K') return 0;
  return Number(card.rank);
}

// High-card ladder for poke ties: A > K > Q > J > 10 > 9 … > 2
const RANK_HIGH = Object.freeze(['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A']);
export const rankHighIndex = (rank) => RANK_HIGH.indexOf(rank);

// Suit ladder for equal ranks: ♠ > ♥ > ♣ > ♦ (စပိတ် A အမြင့်ဆုံး)
const SUIT_HIGH = Object.freeze(['diamonds', 'clubs', 'hearts', 'spades']);
export const suitHighIndex = (suit) => SUIT_HIGH.indexOf(suit);

export function bottomSum(bottom) {
  if (!Array.isArray(bottom) || bottom.length !== 3 || !bottom.every(isCard)) {
    throw new RangeError('Bottom must be three cards');
  }
  return bottom.reduce((sum, card) => sum + faceValue(card), 0);
}

export function handSum(top, bottom) {
  if (!Array.isArray(top) || top.length !== 2 || !top.every(isCard)) {
    throw new RangeError('Top must be two cards');
  }
  return bottomSum(bottom) + faceValue(top[0]) + faceValue(top[1]);
}

// ဖြစ်ဖဲ: အောက် ၃ချပ် sum % 10 === 0
export function isValidBottom(bottom) {
  return bottomSum(bottom) % 10 === 0;
}

// ပေါက် = (v1+v2) % 10 — among normal ဖြစ်, 9 best; poke 0 with ဖြစ် = ဘူကြီး
export function poke(top) {
  if (!Array.isArray(top) || top.length !== 2 || !top.every(isCard)) {
    throw new RangeError('Top must be two cards');
  }
  return (faceValue(top[0]) + faceValue(top[1])) % 10;
}

export function isTopSuited(top) {
  if (!Array.isArray(top) || top.length !== 2 || !top.every(isCard)) {
    throw new RangeError('Top must be two cards');
  }
  return top[0].suit === top[1].suit;
}

export function isTopPair(top) {
  if (!Array.isArray(top) || top.length !== 2 || !top.every(isCard)) {
    throw new RangeError('Top must be two cards');
  }
  return top[0].rank === top[1].rank;
}

export function isBottomFlush(bottom) {
  if (!Array.isArray(bottom) || bottom.length !== 3 || !bottom.every(isCard)) {
    throw new RangeError('Bottom must be three cards');
  }
  return bottom[0].suit === bottom[1].suit && bottom[1].suit === bottom[2].suit;
}

// Public-table အဆ from admin settings (defaults: suit/pair ×2, suited-five ×5, ဘူးလေး ×3,
// ဘူကြီး ×5). Suit/pair and special odds do not stack — the higher figure wins.
export function handMultiplier(top, bottom, rates = BOOGYI_DEFAULTS) {
  const odds = boogyiPayoutRates(rates);
  let mult = 1;
  const topSuit = isTopSuited(top);
  const bottomFlush = isBottomFlush(bottom);
  if (topSuit && bottomFlush) mult = odds.suited_five_times;
  else if (topSuit || isTopPair(top)) mult = odds.suit_or_pair_times;
  if (isValidBottom(bottom) && poke(top) === 0) return Math.max(mult, odds.boogyi_times);
  if (isValidBottom(bottom) && handSum(top, bottom) <= 11) return Math.max(mult, odds.bu_lay_times);
  return mult;
}

/** @deprecated prefer handMultiplier — true when mult ≥ 2 */
export function isDoubled(top, bottom = null, rates = BOOGYI_DEFAULTS) {
  if (bottom) return handMultiplier(top, bottom, rates) >= 2;
  return isTopSuited(top) || isTopPair(top);
}

// ဘူကြီး: ဖြစ်ဖဲ + အပေါ်၂ ပေါင်း ဆယ်ပြည့် (poke 0)
export function isBoogyiHand(top, bottom) {
  return isValidBottom(bottom) && poke(top) === 0;
}

// ဘူးလေး: ဖဲ ၅ချပ်လုံး ပေါင်း ≤ 11 (ဘူကြီးပြီး အကြီးဆုံး)
export function isBuLayHand(top, bottom) {
  return handSum(top, bottom) <= 11;
}

export function readHand(top, bottom, rates = BOOGYI_DEFAULTS) {
  const valid = isValidBottom(bottom);
  const p = poke(top);
  const mult = handMultiplier(top, bottom, rates);
  const boogyi = valid && p === 0;
  const buLay = isBuLayHand(top, bottom);
  return {
    top,
    bottom,
    valid,
    poke: p,
    boogyi,
    buLay,
    mult,
    doubled: mult >= 2,
    foul: !valid,
  };
}

function compareTopTiebreak(leftTop, rightTop) {
  const left = [...leftTop].sort((a, b) => {
    const rd = rankHighIndex(b.rank) - rankHighIndex(a.rank);
    return rd !== 0 ? rd : suitHighIndex(b.suit) - suitHighIndex(a.suit);
  });
  const right = [...rightTop].sort((a, b) => {
    const rd = rankHighIndex(b.rank) - rankHighIndex(a.rank);
    return rd !== 0 ? rd : suitHighIndex(b.suit) - suitHighIndex(a.suit);
  });
  for (let i = 0; i < 2; i += 1) {
    const ri = rankHighIndex(left[i].rank) - rankHighIndex(right[i].rank);
    if (ri !== 0) return ri;
    const si = suitHighIndex(left[i].suit) - suitHighIndex(right[i].suit);
    if (si !== 0) return si;
  }
  return 0;
}

// Strength tier among ဖြစ်ဖဲ: ဘူကြီး (3) > ဘူးလေး (2) > normal poke (1). ပျက် = 0.
function specialTier(read) {
  if (!read.valid) return 0;
  if (read.boogyi) return 3;
  if (read.buLay) return 2;
  return 1;
}

// Compare two arranged hands. Positive → a wins, negative → b wins, 0 → push.
export function compareHands(a, b) {
  const left = readHand(a.top, a.bottom);
  const right = readHand(b.top, b.bottom);

  // ဖြစ် beats ပျက်
  if (left.valid && !right.valid) return 1;
  if (!left.valid && right.valid) return -1;

  if (left.valid && right.valid) {
    const lt = specialTier(left);
    const rt = specialTier(right);
    if (lt !== rt) return lt - rt;
    // Same special tier: both ဘူကြီး, both ဘူးလေး, or both normal
    if (lt === 1 && left.poke !== right.poke) return left.poke - right.poke;
  } else if (left.poke !== right.poke) {
    // both ပျက် — still compare poke
    return left.poke - right.poke;
  }
  return compareTopTiebreak(left.top, right.top);
}

// Prefer ဖြစ်, then ဘူကြီး, then ဘူးလေး, then highest poke, then high card / suit.
export function autoArrange(cards, rates = BOOGYI_DEFAULTS) {
  if (!Array.isArray(cards) || cards.length !== 5 || !cards.every(isCard)) {
    throw new RangeError('Need five cards');
  }
  let best = null;
  let bestScore = null;
  for (let i = 0; i < 5; i += 1) {
    for (let j = i + 1; j < 5; j += 1) {
      const top = [cards[i], cards[j]];
      const bottom = cards.filter((_, idx) => idx !== i && idx !== j);
      const read = readHand(top, bottom, rates);
      const ordered = [...top].sort((a, b) => {
        const rd = rankHighIndex(b.rank) - rankHighIndex(a.rank);
        return rd !== 0 ? rd : suitHighIndex(b.suit) - suitHighIndex(a.suit);
      });
      const score = [
        read.valid ? 1 : 0,
        specialTier(read),
        read.boogyi || read.buLay ? 0 : read.poke,
        rankHighIndex(ordered[0].rank),
        suitHighIndex(ordered[0].suit),
        rankHighIndex(ordered[1].rank),
        suitHighIndex(ordered[1].suit),
        read.mult,
      ];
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

/** Persist multiplier: 0 = 1×, 1 = 2× (legacy), 5 = 5×. */
export function storeMult(mult) {
  const n = Number(mult) || 1;
  if (n <= 1) return 0;
  if (n === 2) return 1;
  return n;
}

export function loadMult(stored) {
  if (stored == null) return 1;
  const n = Number(stored);
  if (!Number.isFinite(n) || n <= 0) return 1;
  if (n === 1) return 2; // legacy doubled=1
  return n;
}

// Settlement between player and banker. Amount uses the winner's hand multiplier.
export function settleVsBanker(playerHand, bankerHand, bet, rates = BOOGYI_DEFAULTS) {
  const cmp = compareHands(playerHand, bankerHand);
  if (cmp === 0) return { winner: 'push', mult: 1, amount: 0 };
  const winnerHand = cmp > 0 ? playerHand : bankerHand;
  const mult = handMultiplier(winnerHand.top, winnerHand.bottom, rates);
  const amount = cmp > 0 ? bet * mult : -(bet * mult);
  return { winner: cmp > 0 ? 'player' : 'banker', mult, amount };
}
