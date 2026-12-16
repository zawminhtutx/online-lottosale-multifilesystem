import 'package:flutter/material.dart';

// ရာရှင် (Russian / 13-card poker): the arranging the app does for itself, and nothing more.
//
// Every ranking, every label and every ဖဲပျက် verdict on screen came from the server — the app
// knows that a hand is 3 + 5 + 5 and nothing else about poker, which is what keeps one set of rules
// in one place (docs/russian-plan.md §4.3). What lives here is the shape of the thing: which tier
// has room, which cards are still in the rail, and how a tap moves a card.

/// A card as both the server and the other two games' tables write one: { rank, suit }.
typedef RussianCard = Map<String, dynamic>;

/// The three hands, top first, with the number of cards each one holds.
const russianTiers = [
  (tier: 'top', size: 3, label: 'အပေါ်'),
  (tier: 'middle', size: 5, label: 'အလယ်'),
  (tier: 'bottom', size: 5, label: 'အောက်'),
];

const russianHandSize = 13;

/// One card, as a string, the same way the server keys them. Two cards of a deck never share one.
String russianCardKey(RussianCard card) => '${card['rank']}${card['suit']}';

bool russianSameCard(RussianCard a, RussianCard b) =>
    russianCardKey(a) == russianCardKey(b);

/// What a player is building: the three tiers, and whatever is still in their hand.
///
/// It is a value, not a controller — the screen holds one and replaces it, so that the server's
/// answer can simply overwrite it when a draft comes back from a reconnect.
class RussianArrangement {
  RussianArrangement({
    required this.hand,
    Map<String, List<RussianCard>>? tiers,
  }) : tiers = {
         for (final row in russianTiers) row.tier: [...?tiers?[row.tier]],
       };

  /// The thirteen cards this seat was dealt, in the order the server listed them.
  final List<RussianCard> hand;

  /// What is placed, by tier.
  final Map<String, List<RussianCard>> tiers;

  RussianArrangement copy() => RussianArrangement(hand: hand, tiers: tiers);

  /// Exchange the exact positions of two placed cards, including within one tier.
  bool swap(RussianCard first, RussianCard second) {
    final from = tierOf(first);
    final to = tierOf(second);
    if (from == null || to == null || russianSameCard(first, second))
      return false;
    final a = tiers[from]!;
    final b = tiers[to]!;
    final i = a.indexWhere((card) => russianSameCard(card, first));
    final j = b.indexWhere((card) => russianSameCard(card, second));
    final temp = a[i];
    a[i] = b[j];
    b[j] = temp;
    return true;
  }

  /// Reads a draft the server sent back — which is how a dropped connection costs a player nothing.
  factory RussianArrangement.fromDraft(List<RussianCard> hand, Map? draft) =>
      RussianArrangement(
        hand: hand,
        tiers: {
          for (final row in russianTiers)
            row.tier: ((draft?[row.tier] as List?) ?? const [])
                .cast<RussianCard>()
                .toList(),
        },
      );

  List<RussianCard> get placed => [
    for (final row in russianTiers) ...tiers[row.tier]!,
  ];

  /// The cards not yet in a tier, in the order they were dealt.
  List<RussianCard> get rail {
    final taken = placed.map(russianCardKey).toSet();
    return hand.where((card) => !taken.contains(russianCardKey(card))).toList();
  }

  int get placedCount => placed.length;
  bool get complete =>
      russianTiers.every((row) => tiers[row.tier]!.length == row.size);

  int roomIn(String tier) {
    final size = russianTiers.firstWhere((row) => row.tier == tier).size;
    return size - tiers[tier]!.length;
  }

  String? tierOf(RussianCard card) {
    for (final row in russianTiers) {
      if (tiers[row.tier]!.any((placed) => russianSameCard(placed, card)))
        return row.tier;
    }
    return null;
  }

  /// Takes a card out of wherever it is. Returns true if it moved anything.
  bool lift(RussianCard card) {
    for (final row in russianTiers) {
      final before = tiers[row.tier]!.length;
      tiers[row.tier]!.removeWhere((placed) => russianSameCard(placed, card));
      if (tiers[row.tier]!.length != before) return true;
    }
    return false;
  }

  /// Puts `cards` into a tier, as many as it has room for, and says how many went in. A card
  /// already in another tier is moved rather than copied, so no card is ever in two places.
  int place(String tier, Iterable<RussianCard> cards) {
    var moved = 0;
    for (final card in cards) {
      if (roomIn(tier) <= 0) break;
      if (tierOf(card) == tier) continue;
      lift(card);
      tiers[tier]!.add(card);
      moved += 1;
    }
    return moved;
  }

  void clear() {
    for (final row in russianTiers) {
      tiers[row.tier]!.clear();
    }
  }

  /// The body of POST /russian/games/:id/arrange.
  Map<String, dynamic> toBody({bool submit = false}) => {
    for (final row in russianTiers) row.tier: tiers[row.tier],
    if (submit) 'submit': true,
  };

  /// Whether this is worth sending at all: an empty draft the server already has is not.
  bool sameAs(RussianArrangement other) {
    for (final row in russianTiers) {
      final mine = tiers[row.tier]!;
      final theirs = other.tiers[row.tier]!;
      if (mine.length != theirs.length) return false;
      for (var i = 0; i < mine.length; i += 1) {
        if (!russianSameCard(mine[i], theirs[i])) return false;
      }
    }
    return true;
  }
}

/// The suit characters the other two tables already draw cards with.
const russianSuitSymbol = {
  'spades': '♠',
  'hearts': '♥',
  'diamonds': '♦',
  'clubs': '♣',
};

bool russianRedSuit(Object? suit) => suit == 'hearts' || suit == 'diamonds';

/// What the felt calls a tier that is not full yet.
String russianTierHint(String tier, int placed) {
  final row = russianTiers.firstWhere((entry) => entry.tier == tier);
  return '${row.label} ($placed/${row.size})';
}

/// The colour a tier's frame takes: gold while it is being filled, green when it is full, red when
/// the server has said the arrangement is ဖဲပျက်.
Color russianTierTone({required bool full, required bool foul}) {
  if (foul) return const Color(0xffff8a80);
  return full ? const Color(0xff9effc9) : const Color(0x66ffdc91);
}

/// Where the other seats sit round the felt, with opponents on the sides and far end.
/// The local player's three small card rows stay beside their seat at the near end.
Alignment russianSeatPosition(int index, int count) {
  if (count <= 1) return const Alignment(0, -.92);
  if (count == 2) return Alignment(index == 0 ? -.82 : .82, .02);
  return [
    const Alignment(-.82, -.12),
    const Alignment(0, -.92),
    const Alignment(.82, -.12),
  ][index.clamp(0, 2)];
}
