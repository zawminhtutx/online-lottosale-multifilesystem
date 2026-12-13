import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareHands, handMultiplier, points, shuffledDeck } from '../src/services/shan-cards.js';

const c = (rank, suit) => ({ rank, suit });

test('deck contains each of 52 cards once', () => {
  const deck = shuffledDeck();
  assert.equal(deck.length, 52);
  assert.equal(new Set(deck.map(({ rank, suit }) => `${rank}:${suit}`)).size, 52);
});

test('points count to the last digit, and one suit or one rank multiplies the stake', () => {
  assert.equal(points([c('7', 'clubs'), c('8', 'diamonds')]), 5);
  assert.equal(points([c('2', 'spades'), c('2', 'hearts'), c('A', 'clubs')]), 5);
  assert.equal(points([c('K', 'spades'), c('J', 'hearts')]), 0);
  // Two cards of one suit pay double — a nine made of 4 + 5 in spades, for instance.
  assert.equal(handMultiplier([c('4', 'spades'), c('5', 'spades')]), 2);
  assert.equal(handMultiplier([c('4', 'spades'), c('5', 'hearts')]), 1);
  // Three cards all of one suit pay triple, whatever they are worth.
  assert.equal(handMultiplier([c('2', 'spades'), c('3', 'spades'), c('4', 'spades')]), 3);
  assert.equal(handMultiplier([c('K', 'hearts'), c('7', 'hearts'), c('2', 'hearts')]), 3);
  assert.equal(handMultiplier([c('2', 'spades'), c('3', 'spades'), c('4', 'hearts')]), 1);
  // And so does a pair that stands: every pair worth four points or more (၂+၂, ၃+၃, ၄+၄ which is
  // ဒို, ၇+၇, ၈+၈, ၉+၉ which is ဒို). A pair is never of one suit, so it is read as one rank.
  for (const rank of ['2', '3', '4', '7', '8', '9']) {
    assert.equal(handMultiplier([c(rank, 'spades'), c(rank, 'hearts')]), 2, `${rank}+${rank} pays double`);
  }
  // Three of a kind pays 5×; a pair inside three cards still pays 2×.
  assert.equal(handMultiplier([c('2', 'spades'), c('2', 'hearts'), c('2', 'clubs')]), 5);
  assert.equal(handMultiplier([c('8', 'spades'), c('8', 'hearts'), c('5', 'clubs')]), 2);
});

test('three of a kind beats plain points and loses only to blackjack', () => {
  const trips = [c('3', 'spades'), c('3', 'hearts'), c('3', 'clubs')];
  const plainNine = [c('4', 'spades'), c('5', 'hearts')];
  const plainThreeCardNine = [c('2', 'clubs'), c('3', 'diamonds'), c('4', 'hearts')];
  assert.ok(compareHands(trips, plainNine) > 0);
  assert.ok(compareHands(trips, plainThreeCardNine) > 0);
  assert.ok(compareHands([c('A', 'spades'), c('8', 'hearts')], trips) > 0);
  assert.ok(compareHands(trips, [c('2', 'spades'), c('2', 'hearts'), c('2', 'diamonds')]) > 0);
});

test('equal points go to the shorter hand, then the better cards, then the suit', () => {
  // Two cards beat three on the same points: ၁+၄ is five and so is ၁+၂+၂, and the two-card five wins.
  const twoCardFive = [c('A', 'clubs'), c('4', 'diamonds')];
  const threeCardFive = [c('A', 'spades'), c('2', 'spades'), c('2', 'hearts')];
  assert.ok(compareHands(twoCardFive, threeCardFive) > 0);
  assert.ok(compareHands(threeCardFive, twoCardFive) < 0);
  // Even with every card against it: the shorter hand wins before the cards are looked at.
  assert.ok(compareHands([c('7', 'clubs'), c('8', 'diamonds')], [c('2', 'spades'), c('2', 'hearts'), c('A', 'spades')]) > 0);
  // Three cards against three: the points decide, and then the cards.
  assert.ok(compareHands([c('2', 'spades'), c('2', 'hearts'), c('A', 'spades')], [c('A', 'clubs'), c('2', 'clubs'), c('2', 'diamonds')]) > 0);

  // Same number of cards, same points: the higher card takes it — ၁+၄ over ၂+၃.
  assert.ok(compareHands([c('A', 'clubs'), c('4', 'diamonds')], [c('2', 'clubs'), c('3', 'diamonds')]) > 0);
  assert.ok(compareHands([c('2', 'clubs'), c('3', 'diamonds')], [c('A', 'clubs'), c('4', 'diamonds')]) < 0);
  // Both hands are eight: the five beats the four, so 5 + 3 takes it.
  assert.ok(compareHands([c('5', 'clubs'), c('3', 'hearts')], [c('4', 'spades'), c('4', 'hearts')]) > 0);
  assert.ok(compareHands([c('4', 'spades'), c('4', 'hearts')], [c('5', 'clubs'), c('3', 'hearts')]) < 0);

  // Same ranks: the higher suit wins — စပိတ်, ဟက်, ဒေါင့်, ညှင်း (spade, heart, diamond, club).
  assert.ok(compareHands([c('2', 'spades'), c('3', 'hearts')], [c('2', 'hearts'), c('3', 'diamonds')]) > 0);
  // It is the better card's suit that counts, not whether a hand holds a spade somewhere: the ၃ of
  // ဒေါင့် outranks the ၃ of ညှင်း, and the ၂ of စပိတ် does not save the other hand.
  assert.ok(compareHands([c('2', 'spades'), c('3', 'clubs')], [c('2', 'hearts'), c('3', 'diamonds')]) < 0);
  assert.ok(compareHands([c('5', 'spades'), c('3', 'hearts')], [c('5', 'diamonds'), c('3', 'clubs')]) > 0);
  assert.ok(compareHands([c('5', 'diamonds'), c('3', 'clubs')], [c('5', 'spades'), c('3', 'hearts')]) < 0);
  // The second card breaks a tie on the first.
  assert.ok(compareHands([c('9', 'spades'), c('6', 'hearts')], [c('9', 'hearts'), c('6', 'diamonds')]) > 0);
  // More points still win outright, however many cards either hand holds.
  assert.ok(compareHands([c('9', 'clubs'), c('K', 'clubs')], [c('A', 'spades'), c('7', 'spades')]) > 0);
  // The shorter hand only wins a tie: a three-card nine still beats a two-card eight.
  assert.ok(compareHands([c('4', 'clubs'), c('2', 'hearts'), c('3', 'diamonds')], [c('5', 'diamonds'), c('3', 'clubs')]) > 0);
  assert.ok(compareHands([c('5', 'diamonds'), c('3', 'clubs')], [c('4', 'clubs'), c('2', 'hearts'), c('3', 'diamonds')]) < 0);
});

test('blackjack beats a plain hand, then compares total and cards', () => {
  assert.ok(compareHands([c('10', 'clubs'), c('9', 'hearts')], [c('J', 'spades'), c('8', 'hearts')]) > 0);
  assert.ok(compareHands([c('J', 'clubs'), c('8', 'clubs')], [c('10', 'spades'), c('8', 'hearts')]) > 0);
  // A nine-point hand is still beaten by any blackjack.
  assert.ok(compareHands([c('A', 'spades'), c('8', 'spades')], [c('4', 'spades'), c('5', 'hearts')]) > 0);
  assert.ok(compareHands([c('4', 'spades'), c('5', 'hearts')], [c('A', 'spades'), c('8', 'spades')]) < 0);
  // A+၇ is eighteen and a ကုလားဖဲ with ၉ is nineteen, so A+၇ does not beat it — only A+၈ does, and
  // then on the ace being the higher card of two nineteens.
  for (const face of ['10', 'J', 'Q', 'K']) {
    const faceNine = [c(face, 'spades'), c('9', 'diamonds')];
    assert.ok(compareHands([c('A', 'clubs'), c('7', 'hearts')], faceNine) < 0, `A+7 loses to ${face}+9`);
    assert.ok(compareHands(faceNine, [c('A', 'clubs'), c('7', 'hearts')]) > 0, `${face}+9 beats A+7`);
    assert.ok(compareHands([c('A', 'clubs'), c('8', 'hearts')], faceNine) > 0, `A+8 beats ${face}+9`);
    assert.ok(compareHands(faceNine, [c('A', 'clubs'), c('8', 'hearts')]) < 0, `${face}+9 loses to A+8`);
  }

  // Two 19s: the higher card decides, then the suit.
  assert.ok(compareHands([c('K', 'spades'), c('9', 'hearts')], [c('Q', 'spades'), c('9', 'clubs')]) > 0);
  assert.ok(compareHands([c('K', 'spades'), c('9', 'hearts')], [c('K', 'hearts'), c('9', 'clubs')]) > 0);
});
