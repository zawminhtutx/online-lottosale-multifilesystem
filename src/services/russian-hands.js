import { descending, isCard, RANK_ORDER, rankIndex, suitIndex, TIERS } from './russian-cards.js';

// ရာရှင် hand reading: what three cards are worth, what five cards are worth, which of two hands is
// the better, and whether an arrangement of thirteen cards is ဖဲပျက် (a foul). Pure calculation —
// no database, no wallet, no money (test/russian-hands.test.js).
//
// Scoring — units, scoops, naturals, what a tier is worth — is deliberately NOT here and not
// written yet (docs/russian-plan.md §3.5). This module answers only "which hand is better" and
// "is this arrangement legal", which is what the game itself needs to be playable.

// One ladder of categories for BOTH tier sizes. That shared ladder is what makes the foul check
// possible: it is the only way a three-card hand and a five-card hand can be compared at all.
export const CATEGORIES = Object.freeze([
  'high_card', 'pair', 'two_pair', 'trips',
  'straight', 'flush', 'full_house', 'quads', 'straight_flush',
]);

const LABELS = Object.freeze({
  high_card: 'အမြင့်ဖဲ',
  pair: 'ကပ်',
  two_pair: 'ကပ်နှစ်ထပ်',
  trips: 'သုံးချပ်',
  straight: 'စထရိတ်',
  flush: 'ဖလပ်',
  full_house: 'ဖူးဟောက်',
  quads: 'လေးချပ်',
  straight_flush: 'စထရိတ်ဖလပ်',
});

// How many of a hand's ranks DEFINE its category, as opposed to being kickers alongside it. Used
// only when a three-card hand is compared with a five-card one: see compareTiers.
const DEFINING = Object.freeze({
  high_card: 1, pair: 1, two_pair: 2, trips: 1,
  straight: 1, flush: 1, full_house: 2, quads: 1, straight_flush: 1,
});

export const categoryIndex = (category) => CATEGORIES.indexOf(category);
export const categoryLabel = (category) => LABELS[category] ?? category;

// Ranks by how many of each there are, then by rank: [['K', 2], ['7', 1], ['3', 1]].
const grouped = (cards) => {
  const byRank = new Map();
  for (const card of cards) byRank.set(card.rank, (byRank.get(card.rank) ?? 0) + 1);
  return [...byRank.entries()].sort((a, b) => b[1] - a[1] || rankIndex(b[0]) - rankIndex(a[0]));
};

// A straight's high card, on a doubled scale so the wheel can be slotted between two of them.
//
// The wheel (A-2-3-4-5) is played both ways in Myanmar, so it is a rule switch carried on the game
// row rather than a constant in here:
//   'low'             — the lowest straight of all, under 2-3-4-5-6;
//   'second_highest'  — above 9-10-J-Q-K and below 10-J-Q-K-A, which is the commoner house rule.
function straightHigh(cards, wheel) {
  const index = [...new Set(cards.map((card) => rankIndex(card.rank)))].sort((a, b) => a - b);
  if (index.length !== 5) return null;
  if (index[4] - index[0] === 4) return index[4] * 2;
  // 2-3-4-5-A: indices 0,1,2,3 and the ace at 12.
  const isWheel = index[0] === 0 && index[1] === 1 && index[2] === 2 && index[3] === 3 && index[4] === 12;
  if (!isWheel) return null;
  return wheel === 'low' ? -1 : 23; // 9-10-J-Q-K is 22, 10-J-Q-K-A is 24
}

// Reads three or five cards as a hand.
//
//   { size, category, index, key, label, cards }
//
// `key` is [categoryIndex, …deciding ranks, …kickers], each highest first, so comparing two hands
// is comparing two arrays element by element and nothing else has to know the rules.
export function evaluateTier(cards, { wheel = 'second_highest' } = {}) {
  if (!Array.isArray(cards) || !cards.every(isCard)) throw new RangeError('Invalid cards');
  if (cards.length !== 3 && cards.length !== 5) throw new RangeError('A ရာရှင် hand is three or five cards');
  const sorted = descending(cards);
  const groups = grouped(sorted);
  const ranks = groups.map(([rank]) => rankIndex(rank));
  const counts = groups.map(([, count]) => count);

  let category;
  let key;
  if (cards.length === 3) {
    // THE TOP HAND HAS NO STRAIGHTS AND NO FLUSHES. Three cards can only be three of a kind, a
    // pair, or high card — a 3-card run or three of one suit is read as high card and nothing more.
    // Reporting a phantom straight here would make the foul check compare a category the rules of
    // the game do not have against the middle hand.
    if (counts[0] === 3) category = 'trips';
    else if (counts[0] === 2) category = 'pair';
    else category = 'high_card';
    key = [categoryIndex(category), ...ranks];
  } else {
    const flush = new Set(sorted.map((card) => card.suit)).size === 1;
    const high = straightHigh(sorted, wheel);
    if (high !== null && flush) { category = 'straight_flush'; key = [categoryIndex('straight_flush'), high]; }
    else if (counts[0] === 4) { category = 'quads'; key = [categoryIndex('quads'), ...ranks]; }
    else if (counts[0] === 3 && counts[1] === 2) { category = 'full_house'; key = [categoryIndex('full_house'), ...ranks]; }
    else if (flush) { category = 'flush'; key = [categoryIndex('flush'), ...ranks]; }
    else if (high !== null) { category = 'straight'; key = [categoryIndex('straight'), high]; }
    else if (counts[0] === 3) { category = 'trips'; key = [categoryIndex('trips'), ...ranks]; }
    else if (counts[0] === 2 && counts[1] === 2) { category = 'two_pair'; key = [categoryIndex('two_pair'), ...ranks]; }
    else if (counts[0] === 2) { category = 'pair'; key = [categoryIndex('pair'), ...ranks]; }
    else { category = 'high_card'; key = [categoryIndex('high_card'), ...ranks]; }
  }
  return {
    size: cards.length,
    category,
    index: categoryIndex(category),
    key,
    label: handLabel(category, groups, sorted, key),
    cards: sorted,
  };
}

// What the table calls the hand: 'K ကပ်', '၉ ဖူးဟောက်', 'ဟက် ဖလပ်'. The rank is printed as it is on
// the card, so the label and the cards on screen agree.
function handLabel(category, groups, sorted, key) {
  const top = groups[0]?.[0];
  const second = groups[1]?.[0];
  switch (category) {
    case 'trips': case 'quads': case 'pair': return `${top} ${LABELS[category]}`;
    case 'two_pair': return `${top}/${second} ${LABELS.two_pair}`;
    case 'full_house': return `${top} သုံးချပ် + ${second} ကပ်`;
    // A run is named by the card it runs up to, and the wheel by both ends — 'A-5 စထရိတ်' rather
    // than either 'A' or '5', since which of the two it counts as is a house rule (straightHigh).
    case 'straight': case 'straight_flush': {
      const high = key[1];
      const run = high === -1 || high === 23 ? 'A-5' : RANK_ORDER[high / 2];
      return `${run} ${LABELS[category]}`;
    }
    case 'flush': return `${sorted[0].rank} ${LABELS.flush}`;
    default: return `${sorted[0].rank} ${LABELS.high_card}`;
  }
}

// Which hand is better: -1 a is worse, 0 a tie, 1 a is better.
//
// Two hands of the SAME size are compared on their whole key, kickers and all.
//
// A three-card hand against a five-card one — which is the top against the middle, and only ever
// happens in the foul check — is compared on the category and the ranks that DEFINE it, with the
// kickers ignored. This matters: a three-card pair has one kicker and a five-card pair has three,
// and comparing the one against the first of the other three is comparing cards that are not
// playing the same part. A tie on what both hands actually have is a tie, and A TIE IS NOT A FOUL.
// Getting this wrong fouls legal arrangements, which players experience as the game stealing from
// them (docs/russian-plan.md §3.4).
export function compareTiers(a, b) {
  const cut = a.size === b.size
    ? Math.max(a.key.length, b.key.length)
    : 1 + Math.min(DEFINING[a.category], DEFINING[b.category]);
  const left = a.key.slice(0, cut);
  const right = b.key.slice(0, cut);
  for (let i = 0; i < Math.min(left.length, right.length); i += 1) {
    if (left[i] !== right[i]) return left[i] > right[i] ? 1 : -1;
  }
  return 0;
}

// Settlement only: equal-ranked opposing hands are decided by the highest card's suit.
// Foul checks continue to compare poker ranks alone. For the low wheel, 5 is the high card.
export function compareRussianOpponents(a, b, { suit_tiebreak = false, wheel = 'second_highest' } = {}) {
  const rankResult = compareTiers(a, b);
  if (rankResult !== 0 || !suit_tiebreak) return rankResult;
  const highCard = (hand) => {
    const lowWheel = wheel === 'low' && ['straight', 'straight_flush'].includes(hand.category)
      && hand.key[1] === -1;
    return lowWheel ? hand.cards.find((card) => card.rank === '5') : hand.cards[0];
  };
  return Math.sign(suitIndex(highCard(a).suit) - suitIndex(highCard(b).suit));
}

// Reads a whole arrangement: the three hands, whether it is finished, and whether it is ဖဲပျက်.
//
//   top <= middle <= bottom
//
// An arrangement that breaks that is a foul. Fouling is a legal thing for a player to do with their
// eyes open — the server says so plainly and then honours it; it is never an error
// (services/russian-game.js). An unfinished arrangement is not a foul either: only what is full is
// read, so the table can show a player what they have so far as they build it.
export function readArrangement(draft, hand, { wheel = 'second_highest' } = {}) {
  const tiers = [];
  for (const { tier, size, label } of TIERS) {
    const cards = draft?.[tier] ?? [];
    const full = Array.isArray(cards) && cards.length === size;
    tiers.push({
      tier,
      label,
      size,
      placed: Array.isArray(cards) ? cards.length : 0,
      hand: full ? evaluateTier(cards, { wheel }) : null,
    });
  }
  const placed = tiers.reduce((n, row) => n + row.placed, 0);
  const complete = tiers.every((row) => row.hand !== null);
  const result = {
    complete,
    placed,
    of: hand?.length ?? 13,
    foul: false,
    reason: null,
    tiers: tiers.map((row) => ({
      tier: row.tier, label: row.label, size: row.size, placed: row.placed,
      category: row.hand?.category ?? null,
      hand_label: row.hand?.label ?? null,
    })),
  };
  if (!complete) return result;

  const [top, middle, bottom] = tiers.map((row) => row.hand);
  if (compareTiers(middle, bottom) > 0) {
    result.foul = true;
    result.reason = 'middle_beats_bottom';
    result.message = 'အလယ်ဖဲသည် အောက်ဖဲထက် ကြီးနေပါသည် — ဖဲပျက်မည်';
  } else if (compareTiers(top, middle) > 0) {
    result.foul = true;
    result.reason = 'top_beats_middle';
    result.message = 'အပေါ်ဖဲသည် အလယ်ဖဲထက် ကြီးနေပါသည် — ဖဲပျက်မည်';
  }
  return result;
}
