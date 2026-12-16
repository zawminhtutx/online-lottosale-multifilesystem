// Reading ဘစ်ဂျူး (Big 2) cards on the phone: what a set of cards is worth, what beats what, and
// which cards to lift when the player asks for "၂ ချပ်" or "၅ ချပ်".
//
// These are the same rules as src/services/big2-cards.js, written again here only so that the table
// can offer the buttons and grey out the ones the hand cannot make. **The server is still the one
// that decides**: every play is checked there, so a mistake here can only ever get a play refused,
// never played.

const _rankOrder = [
  '3',
  '4',
  '5',
  '6',
  '7',
  '8',
  '9',
  '10',
  'J',
  'Q',
  'K',
  'A',
  '2',
];
const _suitOrder = ['diamonds', 'clubs', 'hearts', 'spades'];

// One number per card, lowest first: rank first, suit to separate two of a rank.
int big2CardValue(Map card) =>
    _rankOrder.indexOf('${card['rank']}') * 4 +
    _suitOrder.indexOf('${card['suit']}');

List<Map> big2Ascending(Iterable<Map> cards) {
  final sorted = [...cards];
  sorted.sort((a, b) => big2CardValue(a) - big2CardValue(b));
  return sorted;
}

// The five-card hands, weakest first; a stronger kind beats a weaker one whatever the cards.
const _fiveCardKinds = [
  'straight',
  'flush',
  'full_house',
  'four_of_a_kind',
  'straight_flush',
];

class Big2Play {
  const Big2Play(this.cards, this.kind, this.high);
  final List<Map> cards;
  final String kind;
  final Map high;
  int get size => cards.length;
}

// A straight runs ၃-၄-၅-၆-၇ up to ၁၀-J-Q-K-A and never holds a ၂: the ၂ outranks the ace here,
// which would make J-Q-K-A-၂ look like a run.
List<Map>? _straightRun(List<Map> sorted) {
  if (sorted.any((card) => card['rank'] == '2')) return null;
  if (sorted.map((card) => card['rank']).toSet().length != 5) return null;
  for (var i = 1; i < 5; i += 1) {
    final step =
        _rankOrder.indexOf('${sorted[i]['rank']}') -
        _rankOrder.indexOf('${sorted[i - 1]['rank']}');
    if (step != 1) return null;
  }
  return sorted;
}

// Reads a set of cards as a play, or says it is not one.
Big2Play? readBig2Play(List<Map> cards) {
  if (cards.isEmpty) return null;
  final keys = cards.map((card) => '${card['rank']}:${card['suit']}').toSet();
  if (keys.length != cards.length) return null;
  final sorted = big2Ascending(cards);
  final highest = sorted.last;
  if (cards.length == 1) return Big2Play(sorted, 'single', highest);
  if (cards.length == 2) {
    return sorted[0]['rank'] == sorted[1]['rank']
        ? Big2Play(sorted, 'pair', highest)
        : null;
  }
  if (cards.length == 3) {
    return sorted.map((card) => card['rank']).toSet().length == 1
        ? Big2Play(sorted, 'triple', highest)
        : null;
  }
  if (cards.length != 5) return null;

  final run = _straightRun(sorted);
  final oneSuit = sorted.every((card) => card['suit'] == sorted[0]['suit']);
  if (run != null && oneSuit) return Big2Play(sorted, 'straight_flush', run[4]);
  final byRank = <String, List<Map>>{};
  for (final card in sorted) {
    byRank.putIfAbsent('${card['rank']}', () => []).add(card);
  }
  final groups = byRank.values.toList()
    ..sort(
      (a, b) => b.length - a.length != 0
          ? b.length - a.length
          : _rankOrder.indexOf('${b[0]['rank']}') -
                _rankOrder.indexOf('${a[0]['rank']}'),
    );
  if (groups[0].length == 4)
    return Big2Play(sorted, 'four_of_a_kind', big2Ascending(groups[0]).last);
  if (groups[0].length == 3 && groups[1].length == 2) {
    return Big2Play(sorted, 'full_house', big2Ascending(groups[0]).last);
  }
  if (oneSuit) return Big2Play(sorted, 'flush', highest);
  if (run != null) return Big2Play(sorted, 'straight', run[4]);
  return null;
}

// Does `play` beat `against`? Only the same number of cards can, and among five-card hands the
// stronger kind wins outright.
bool big2Beats(Big2Play play, Big2Play? against) {
  if (against == null) return true; // nothing on the table: anything may be led
  if (play.size != against.size) return false;
  if (play.size == 5) {
    final mine = _fiveCardKinds.indexOf(play.kind);
    final theirs = _fiveCardKinds.indexOf(against.kind);
    if (mine != theirs) return mine > theirs;
  }
  return big2CardValue(play.high) > big2CardValue(against.high);
}

// Which of two plays of the same size is the cheaper thing to spend. Among five-card hands the kind
// decides before the cards do: a straight goes before a flush, so the button lifts the weakest hand
// that answers the table and leaves the strong one in the hand for later.
bool _cheaper(Big2Play play, Big2Play? best) {
  if (best == null) return true;
  if (play.size == 5 && play.kind != best.kind) {
    return _fiveCardKinds.indexOf(play.kind) <
        _fiveCardKinds.indexOf(best.kind);
  }
  return big2CardValue(play.high) < big2CardValue(best.high);
}

// The cheapest play of `size` cards the hand can make that beats what is on the table — or, with
// the table clear, simply its cheapest play of that size. Null when the hand has none, which is
// what greys the button out.
//
// `mustInclude` is the card the play has to contain: the ၃ ဒေါင့် that opens a game.
List<Map>? pickBig2Play(
  List<Map> hand,
  List<Map>? tableCards,
  int size, {
  Map? mustInclude,
}) {
  if (hand.length < size) return null;
  final table = tableCards == null ? null : readBig2Play(tableCards);
  if (table != null && table.size != size) return null;
  final cards = big2Ascending(hand);
  Big2Play? best;

  void walk(int start, List<Map> picked) {
    if (best != null && size == 1)
      return; // the first single found is already the cheapest
    if (picked.length == size) {
      final play = readBig2Play(picked);
      if (play == null || !big2Beats(play, table)) return;
      if (mustInclude != null &&
          !picked.any(
            (card) =>
                card['rank'] == mustInclude['rank'] &&
                card['suit'] == mustInclude['suit'],
          )) {
        return;
      }
      if (_cheaper(play, best)) best = play;
      return;
    }
    // Five cards out of thirteen is 1,287 ways to look: small enough to simply look at them all.
    for (var i = start; i < cards.length; i += 1) {
      walk(i + 1, [...picked, cards[i]]);
    }
  }

  walk(0, []);
  return best?.cards;
}

// The sizes a play may have, in the order the buttons are offered.
const big2PlaySizes = [1, 2, 3, 5];
