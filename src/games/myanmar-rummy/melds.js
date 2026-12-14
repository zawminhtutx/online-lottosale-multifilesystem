import { createRummyDeck, RUMMY_RANKS, RUMMY_SUITS } from './cards.js';

const canonical = new Map(createRummyDeck().map((card) => [card.id, card]));
const face = (card) => `${card.rank}:${card.suit}`;
const combinations = (items, count, start = 0) => {
  if (count === 0) return [[]];
  const result = [];
  for (let i = start; i <= items.length - count; i += 1) {
    for (const tail of combinations(items, count - 1, i + 1)) result.push([items[i], ...tail]);
  }
  return result;
};

// A caller must supply explicit joker policy; these are not defaults for a live room.
function assertRules(rules) {
  if (!rules || typeof rules.requirePure !== 'boolean' || typeof rules.allowAllJokers !== 'boolean' ||
      !Number.isInteger(rules.maxJokersPerMeld) || rules.maxJokersPerMeld < 0 || rules.maxJokersPerMeld > 4) {
    throw new RangeError('Explicit rummy joker and pure-sequence rules are required');
  }
  // minPureRuns: 1 (one pure sequence) or 2 (stricter public table). Omitted → 1.
  const minPure = rules.minPureRuns ?? 1;
  if (!Number.isInteger(minPure) || minPure < 1 || minPure > 2) {
    throw new RangeError('minPureRuns must be 1 or 2');
  }
}

function minPureRuns(rules) {
  return rules.requirePure ? (rules.minPureRuns ?? 1) : 0;
}

// 3–5 players still need a pure sequence. A full 6-player table may win without one.
export function rummyRequirePure(playerCount) {
  return playerCount < 6;
}

function enoughPure(pureCount, rules) {
  return pureCount >= minPureRuns(rules);
}

// Returns every feasible interpretation, because one joker can represent different faces.
// Natural cards are looked up by physical ID in the server-owned deck, never trusted from the client.
export function rummyMeldInterpretations(cardIds, rules) {
  assertRules(rules);
  if (!Array.isArray(cardIds) || cardIds.length < 3 || cardIds.length > 5 ||
      new Set(cardIds).size !== cardIds.length || cardIds.some((id) => !canonical.has(id))) return [];
  const cards = cardIds.map((id) => canonical.get(id));
  const natural = cards.filter((card) => !card.joker);
  const wildCount = cards.length - natural.length;
  if (wildCount > rules.maxJokersPerMeld || (!natural.length && !rules.allowAllJokers)) return [];
  const naturalFaces = natural.map(face);
  const results = [];

  if (cards.length <= 4) {
    for (const rank of natural.length ? [natural[0].rank] : RUMMY_RANKS) {
      // Two decks contain two separate copies of each card. A same-rank group may include both.
      if (natural.some((card) => card.rank !== rank)) continue;
      const available = RUMMY_SUITS.filter((suit) => !natural.some((card) => card.suit === suit));
      for (const suits of combinations(available, wildCount)) {
        results.push({ type: 'set', pure: false, naturalFaces, representedFaces: suits.map((suit) => `${rank}:${suit}`) });
      }
    }
  }

  // Unlike a same-rank group, a run cannot use the same face twice.
  if (new Set(naturalFaces).size !== naturalFaces.length) return results;
  const rankLines = [['A', ...RUMMY_RANKS.slice(0, -1)], RUMMY_RANKS];
  for (const suit of RUMMY_SUITS) {
    if (natural.some((card) => card.suit !== suit)) continue;
    for (const line of rankLines) for (let start = 0; start <= line.length - cards.length; start += 1) {
      const ranks = line.slice(start, start + cards.length);
      if (natural.some((card) => !ranks.includes(card.rank))) continue;
      const missing = ranks.filter((rank) => !natural.some((card) => card.rank === rank));
      if (missing.length !== wildCount) continue;
      results.push({ type: 'run', pure: wildCount === 0, naturalFaces,
        representedFaces: missing.map((rank) => `${rank}:${suit}`) });
    }
  }
  return results;
}

// Declaration malformed (wrong owner/card IDs/shape) is distinct from a genuine wrong show.
export function validateRummyDeclaration({ handIds, discardId, groups, rules }) {
  assertRules(rules);
  if (!Array.isArray(handIds) || handIds.length !== 14 || new Set(handIds).size !== 14 ||
      handIds.some((id) => !canonical.has(id)) || !handIds.includes(discardId) || !Array.isArray(groups) ||
      groups.some((group) => !Array.isArray(group))) {
    return { status: 'malformed' };
  }
  const submitted = groups.flat();
  const remaining = new Set(handIds.filter((id) => id !== discardId));
  if (submitted.length !== 13 || new Set(submitted).size !== 13 || submitted.some((id) => !remaining.has(id))) {
    return { status: 'malformed' };
  }
  const choices = groups.map((group) => rummyMeldInterpretations(group, rules));
  const visit = (index, pureCount, naturals, represented, chosen) => {
    if (index === choices.length) return enoughPure(pureCount, rules) ? chosen : null;
    for (const choice of choices[index]) {
      if (choice.naturalFaces.some((item) => represented.has(item)) ||
          choice.representedFaces.some((item) => naturals.has(item))) continue;
      const result = visit(index + 1, pureCount + (choice.pure ? 1 : 0),
        new Set([...naturals, ...choice.naturalFaces]), new Set([...represented, ...choice.representedFaces]), [...chosen, choice]);
      if (result) return result;
    }
    return null;
  };
  const melds = visit(0, 0, new Set(), new Set(), []);
  return melds ? { status: 'valid', melds } : { status: 'wrong_show' };
}

// Suggest adjacent groups for a player's current hand without declaring or moving any cards.
// Maximise grouped cards, then prefer pure runs; all remaining cards are returned unchanged.
export function arrangeRummyHand(handIds, rules) {
  assertRules(rules);
  if (!Array.isArray(handIds) || handIds.length < 1 || handIds.length > 14 ||
      new Set(handIds).size !== handIds.length || handIds.some(id => !canonical.has(id))) {
    throw new RangeError('Invalid hand');
  }
  const candidates = Array.from({ length: handIds.length }, () => []);
  const visit = (start, indices, size) => {
    if (indices.length === size) {
      const ids = indices.map(i => handIds[i]);
      const interpretations = rummyMeldInterpretations(ids, rules);
      if (!interpretations.length) return;
      const interpretation = interpretations.find(x => x.type === 'run' && x.pure)
        ?? interpretations.find(x => x.type === 'run') ?? interpretations[0];
      const mask = indices.reduce((value, i) => value | (1 << i), 0);
      const represented = [...interpretation.representedFaces];
      const ranked = ids.map(id => {
        const card = canonical.get(id);
        const rank = card.joker ? represented.shift()?.split(':')[0] : card.rank;
        return { id, rank };
      });
      const lowAce = ranked.some(card => card.rank === 'A') && ranked.some(card => card.rank === '2');
      if (interpretation.type === 'run') ranked.sort((a, b) =>
        (a.rank === 'A' && lowAce ? -1 : RUMMY_RANKS.indexOf(a.rank)) -
        (b.rank === 'A' && lowAce ? -1 : RUMMY_RANKS.indexOf(b.rank)));
      const item = { mask, ids: ranked.map(card => card.id), type: interpretation.type, pure: interpretation.pure };
      for (const index of indices) candidates[index].push(item);
      return;
    }
    for (let i = start; i <= handIds.length - (size - indices.length); i++) visit(i + 1, [...indices, i], size);
  };
  for (const size of [3, 4, 5]) if (size <= handIds.length) visit(0, [], size);
  const memo = new Map();
  const solve = mask => {
    if (!mask) return { covered: 0, pure: 0, groups: [] };
    if (memo.has(mask)) return memo.get(mask);
    const first = Math.clz32(mask & -mask) ^ 31;
    let best = solve(mask & ~(1 << first));
    for (const item of candidates[first]) {
      if ((mask & item.mask) !== item.mask) continue;
      const rest = solve(mask ^ item.mask);
      const choice = { covered: rest.covered + item.ids.length, pure: rest.pure + (item.pure ? 1 : 0), groups: [item, ...rest.groups] };
      if (choice.covered > best.covered || (choice.covered === best.covered && choice.pure > best.pure)) best = choice;
    }
    memo.set(mask, best);
    return best;
  };
  const result = solve((1 << handIds.length) - 1);
  const ordered = [...result.groups].sort((a, b) => Number(b.pure) - Number(a.pure) || (a.type === 'run' ? -1 : 1) - (b.type === 'run' ? -1 : 1));
  const used = new Set(ordered.flatMap(group => group.ids));
  return { groups: ordered.map(({ ids, type, pure }) => ({ ids, type, pure })), unmatched: handIds.filter(id => !used.has(id)) };
}

// Finds a verified declaration without changing a hand or touching money. The caller must supply
// the server-owned 14-card hand; an exhausted budget is not reported as "no valid arrangement".
export function suggestRummyDeclaration(handIds, rules, { maxStates = 100000, onlyDiscardId = null } = {}) {
  assertRules(rules);
  if (!Array.isArray(handIds) || handIds.length !== 14 || new Set(handIds).size !== 14 ||
      handIds.some((id) => !canonical.has(id)) || !Number.isSafeInteger(maxStates) || maxStates < 1) {
    throw new RangeError('Invalid hand or search limit');
  }
  const byCard = Array.from({ length: 14 }, () => []);
  const combinationsOfIndices = (size, start = 0, chosen = []) => {
    if (!size) {
      const mask = chosen.reduce((value, index) => value | (1 << index), 0);
      const ids = chosen.map((index) => handIds[index]);
      for (const meld of rummyMeldInterpretations(ids, rules)) {
        const entry = { mask, ids, meld };
        for (const index of chosen) byCard[index].push(entry);
      }
      return;
    }
    for (let i = start; i <= handIds.length - size; i += 1) combinationsOfIndices(size - 1, i + 1, [...chosen, i]);
  };
  for (const size of [3, 4, 5]) combinationsOfIndices(size);
  let states = 0;
  let limited = false;
  for (let discard = 0; discard < handIds.length; discard += 1) {
    if (onlyDiscardId !== null && handIds[discard] !== onlyDiscardId) continue;
    const memo = new Set();
    const visit = (remaining, pureCount, naturals, represented, groups) => {
      if (!remaining) return enoughPure(pureCount, rules) ? groups : null;
      if (++states > maxStates) { limited = true; return null; }
      const key = `${remaining}|${pureCount}|${[...naturals].sort().join(',')}|${[...represented].sort().join(',')}`;
      if (memo.has(key)) return null;
      const first = Math.clz32(remaining & -remaining) ^ 31;
      for (const { mask, ids, meld } of byCard[first]) {
        if ((mask & remaining) !== mask || meld.naturalFaces.some((value) => represented.has(value)) ||
            meld.representedFaces.some((value) => naturals.has(value))) continue;
        const result = visit(remaining ^ mask, pureCount + (meld.pure ? 1 : 0),
          new Set([...naturals, ...meld.naturalFaces]), new Set([...represented, ...meld.representedFaces]), [...groups, ids]);
        if (result || limited) return result;
      }
      memo.add(key);
      return null;
    };
    const groups = visit(((1 << 14) - 1) ^ (1 << discard), 0, new Set(), new Set(), []);
    if (groups) {
      const discardId = handIds[discard];
      if (validateRummyDeclaration({ handIds, discardId, groups, rules }).status !== 'valid') {
        // Treat as not found rather than crashing table polls / bot turns.
        continue;
      }
      return { status: 'found', discardId, groups };
    }
    if (limited) return { status: 'search_limit' };
  }
  return { status: 'not_found' };
}

// Reuse the declaration search for exactly 13 cards, with a hypothetical unused card forced out.
export function findCompleteRummyHand(handIds, rules) {
  if (!Array.isArray(handIds) || handIds.length !== 13) throw new RangeError('Invalid hand');
  const extra = [...canonical.keys()].find(id => !handIds.includes(id));
  return suggestRummyDeclaration([...handIds, extra], rules, { onlyDiscardId: extra });
}
