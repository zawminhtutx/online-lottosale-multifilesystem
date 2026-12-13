import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  autoArrange, compareHands, faceValue, handMultiplier, isBuLayHand, isDoubled, isValidBottom,
  poke, readHand, settleVsBanker,
} from '../src/services/boogyi-hands.js';

const c = (rank, suit) => ({ rank, suit });

describe('boogyi face values', () => {
  it('A=1, 2-9 face, 10/J/Q/K=0', () => {
    assert.equal(faceValue(c('A', 'spades')), 1);
    assert.equal(faceValue(c('8', 'hearts')), 8);
    assert.equal(faceValue(c('10', 'clubs')), 0);
    assert.equal(faceValue(c('J', 'diamonds')), 0);
    assert.equal(faceValue(c('Q', 'spades')), 0);
    assert.equal(faceValue(c('K', 'hearts')), 0);
  });
});

describe('boogyi ဖြစ်/ပျက်', () => {
  it('bottom sum % 10 === 0 is ဖြစ်ဖဲ', () => {
    assert.equal(isValidBottom([c('A', 'spades'), c('2', 'hearts'), c('7', 'diamonds')]), true);
    assert.equal(isValidBottom([c('K', 'spades'), c('Q', 'hearts'), c('J', 'diamonds')]), true);
    assert.equal(isValidBottom([c('5', 'spades'), c('3', 'hearts'), c('4', 'diamonds')]), false);
  });
});

describe('ဘူကြီး and ဘူးလေး', () => {
  it('ဖြစ် + top sum % 10 === 0 is ဘူကြီး and beats every poke', () => {
    const boogyi = {
      top: [c('4', 'hearts'), c('6', 'clubs')], // 10 → poke 0
      bottom: [c('J', 'spades'), c('Q', 'hearts'), c('K', 'diamonds')], // 0
    };
    const nine = {
      top: [c('K', 'clubs'), c('9', 'diamonds')], // poke 9
      bottom: [c('4', 'spades'), c('6', 'hearts'), c('J', 'clubs')], // 10
    };
    assert.equal(readHand(boogyi.top, boogyi.bottom).boogyi, true);
    assert.equal(readHand(nine.top, nine.bottom).boogyi, false);
    assert.equal(poke(nine.top), 9);
    assert.ok(compareHands(boogyi, nine) > 0);
  });

  it('ဘူးလေး = five-card sum ≤ 11, below ဘူကြီး but above poke 9', () => {
    const buLay = {
      top: [c('A', 'hearts'), c('K', 'clubs')], // 1
      bottom: [c('A', 'spades'), c('2', 'diamonds'), c('7', 'clubs')], // 10 → total 11, ဖြစ်
    };
    const nine = {
      top: [c('A', 'clubs'), c('8', 'diamonds')], // 9
      bottom: [c('2', 'hearts'), c('3', 'spades'), c('5', 'hearts')], // 10
    };
    const boogyi = {
      top: [c('10', 'hearts'), c('K', 'clubs')], // 0
      bottom: [c('J', 'spades'), c('Q', 'hearts'), c('K', 'diamonds')], // 0
    };
    assert.equal(isBuLayHand(buLay.top, buLay.bottom), true);
    assert.equal(readHand(buLay.top, buLay.bottom).buLay, true);
    assert.ok(compareHands(buLay, nine) > 0);
    assert.ok(compareHands(boogyi, buLay) > 0);
  });
});

describe('boogyi poke and compare', () => {
  it('A+J = 1 poke', () => {
    assert.equal(poke([c('A', 'spades'), c('J', 'hearts')]), 1);
  });

  it('same poke: A > K > … and spade A beats other A', () => {
    const a = {
      top: [c('A', 'spades'), c('K', 'hearts')],
      bottom: [c('2', 'clubs'), c('3', 'diamonds'), c('5', 'spades')],
    };
    const b = {
      top: [c('10', 'clubs'), c('A', 'diamonds')],
      bottom: [c('2', 'hearts'), c('3', 'spades'), c('5', 'hearts')],
    };
    assert.equal(poke(a.top), 1);
    assert.equal(poke(b.top), 1);
    assert.ok(compareHands(a, b) > 0); // A+K beats 10+A on second card
    const spadeA = {
      top: [c('A', 'spades'), c('K', 'clubs')],
      bottom: [c('2', 'clubs'), c('3', 'diamonds'), c('5', 'spades')],
    };
    const heartA = {
      top: [c('A', 'hearts'), c('K', 'diamonds')],
      bottom: [c('2', 'hearts'), c('3', 'spades'), c('5', 'hearts')],
    };
    assert.ok(compareHands(spadeA, heartA) > 0);
  });

  it('ဖြစ် beats ပျက်', () => {
    const good = {
      top: [c('2', 'spades'), c('3', 'hearts')],
      bottom: [c('A', 'clubs'), c('4', 'diamonds'), c('5', 'spades')],
    };
    const bad = {
      top: [c('A', 'spades'), c('8', 'hearts')],
      bottom: [c('2', 'clubs'), c('3', 'diamonds'), c('4', 'spades')],
    };
    assert.ok(compareHands(good, bad) > 0);
  });
});

describe('boogyi mult x2 / x3 / x5', () => {
  it('top suit or pair is x2; top suit + bottom flush is x5; ဘူးလေး x3; ဘူကြီး x5', () => {
    // Pair with a high five-card sum (not ဘူးလေး) stays ×2.
    assert.equal(handMultiplier([c('9', 'spades'), c('9', 'hearts')], [c('K', 'clubs'), c('Q', 'diamonds'), c('J', 'spades')]), 2);
    assert.equal(handMultiplier([c('A', 'spades'), c('8', 'spades')], [c('2', 'clubs'), c('3', 'diamonds'), c('5', 'hearts')]), 2);
    assert.equal(handMultiplier(
      [c('A', 'spades'), c('8', 'spades')],
      [c('2', 'spades'), c('3', 'spades'), c('5', 'spades')],
    ), 5);
    // ဘူးလေး: ဖြစ် + five-card sum ≤ 11 → ×3 (bottom face cards = 0, top A+2 = 3)
    assert.equal(handMultiplier(
      [c('A', 'clubs'), c('2', 'diamonds')],
      [c('K', 'spades'), c('Q', 'hearts'), c('J', 'clubs')],
    ), 3);
    // ဘူကြီး: ဖြစ် + poke 0 → ×5
    assert.equal(handMultiplier(
      [c('A', 'clubs'), c('9', 'diamonds')],
      [c('2', 'spades'), c('3', 'hearts'), c('5', 'clubs')],
    ), 5);
    assert.equal(isDoubled([c('A', 'spades'), c('8', 'hearts')]), false);
  });

  it('winner with suit collect 2x; flush table 5x', () => {
    const player = {
      top: [c('A', 'spades'), c('8', 'spades')],
      bottom: [c('2', 'clubs'), c('3', 'diamonds'), c('5', 'hearts')],
    };
    const banker = {
      top: [c('J', 'clubs'), c('9', 'diamonds')],
      bottom: [c('2', 'hearts'), c('3', 'spades'), c('5', 'clubs')],
    };
    const result = settleVsBanker(player, banker, 100);
    assert.equal(result.winner, 'player');
    assert.equal(result.mult, 2);
    assert.equal(result.amount, 200);

    const flushPlayer = {
      top: [c('A', 'hearts'), c('8', 'hearts')],
      bottom: [c('2', 'hearts'), c('3', 'hearts'), c('5', 'hearts')],
    };
    const r5 = settleVsBanker(flushPlayer, banker, 100);
    assert.equal(r5.mult, 5);
    assert.equal(r5.amount, 500);
  });

  it('push pays nothing when tops match by rank and suit order', () => {
    const hand = {
      top: [c('A', 'spades'), c('8', 'hearts')],
      bottom: [c('2', 'clubs'), c('3', 'diamonds'), c('5', 'spades')],
    };
    const twin = {
      top: [c('8', 'hearts'), c('A', 'spades')],
      bottom: [c('5', 'spades'), c('2', 'clubs'), c('3', 'diamonds')],
    };
    const result = settleVsBanker(hand, twin, 100);
    assert.equal(result.winner, 'push');
    assert.equal(result.amount, 0);
  });
});

describe('boogyi autoArrange', () => {
  it('prefers ဖြစ်ဖဲ', () => {
    const cards = [
      c('A', 'spades'), c('9', 'hearts'),
      c('2', 'clubs'), c('3', 'diamonds'), c('5', 'spades'),
    ];
    const arranged = autoArrange(cards);
    assert.equal(arranged.valid, true);
  });
});

describe('boogyi readHand', () => {
  it('exposes poke and doubled', () => {
    const read = readHand([c('9', 'spades'), c('9', 'hearts')], [c('K', 'clubs'), c('Q', 'diamonds'), c('J', 'spades')]);
    assert.equal(read.poke, 8);
    assert.equal(read.doubled, true);
    assert.equal(read.mult, 2);
    assert.equal(read.valid, true);
  });
});
