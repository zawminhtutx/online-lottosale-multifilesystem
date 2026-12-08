import 'package:flutter/material.dart';

import 'russian_arrange.dart';
import 'shan_seats.dart' show shanPlayerName, shanPointLabel;

// The ရာရှင် felt — the same table as ရှမ်းကိုးမီး's and ဘစ်ဂျူး's, in the same green and gold, so
// the three games look like three tables of one house: an oval of felt inside a brass rail, the
// other players sitting round it, and the house's dealer at the head of it.
//
// What is different is the middle of the table. The other two games put a hand or two of cards
// there; this one lays out the three hands the player is building — အပေါ် ၃ ချပ်, အလယ် ၅ ချပ်,
// အောက် ၅ ချပ် — as three lanes on the felt, with the cards not yet placed along the bottom edge.
// So the other seats are set round the TOP of the table rather than down both sides
// (russianSeatPosition), facing the player across it.
//
// Nothing here talks to the server, and nothing here knows a rule of poker: every label and every
// ဖဲပျက် verdict it draws was handed to it (russian_table_screen.dart).

class RussianTable extends StatelessWidget {
  const RussianTable({
    super.key,
    required this.game,
    required this.members,
    required this.userId,
    required this.arrangement,
    required this.lifted,
    required this.onLiftCard,
    required this.onPlaceTier,
    required this.onTakeBack,
    this.railOrder,
    this.onDropCard,
    this.onReorderCard,
    this.onShowSeat,
    this.check,
    this.seconds,
    this.showFoulWarning = true,
  });

  final Map? game;
  final List members;
  final Object? userId;
  final RussianArrangement arrangement;

  /// The cards the player has picked up off the rail, waiting for a lane to be tapped.
  final Set<String> lifted;
  final void Function(RussianCard card) onLiftCard;
  final void Function(String tier) onPlaceTier;
  final void Function(RussianCard card) onTakeBack;
  final List<RussianCard>? railOrder;
  final void Function(RussianCard card, String tier)? onDropCard;
  final void Function(RussianCard card, RussianCard before)? onReorderCard;
  final void Function(Map seat)? onShowSeat;

  /// The server's reading of this seat's own draft: the labels and the foul verdict.
  final Map? check;
  final int? seconds;
  final bool showFoulWarning;

  bool get _revealed => game != null && game!['status'] != 'arranging';
  Map? get _rates {
    final rates = game?['rates'] as Map?;
    if (rates == null) return null;
    final total = ['top', 'middle', 'bottom'].fold<int>(0, (sum, tier) => sum + ((rates[tier] as num?)?.toInt() ?? 0));
    return total > 0 ? rates : null;   // a table played for nothing says nothing about rates
  }
  bool get _foul => showFoulWarning && check?['foul'] == true;
  List<Map> get _others => ((game?['seats'] as List?) ?? const []).cast<Map>()
      .where((seat) => seat['user_id'] != userId).toList();

  @override
  Widget build(BuildContext context) => Container(
    decoration: const BoxDecoration(gradient: RadialGradient(colors: [Color(0xff244d46), Color(0xff101f24)])),
    child: Padding(
      padding: const EdgeInsets.fromLTRB(10, 38, 10, 6),
      child: LayoutBuilder(builder: (context, constraints) {
        // Thirteen cards to place and thirteen to hold is twice what the other two tables carry, so
        // the cards are sized off the room there is rather than fixed: the three lanes first, and
        // the rail a little larger because it is what the player's finger goes to.
        final railCard = (constraints.maxHeight * .19).clamp(28.0, 54.0);
        return Stack(clipBehavior: Clip.none, children: [
          // The felt itself, inside its brass rail.
          Positioned.fill(
            left: constraints.maxWidth * .1,
            right: constraints.maxWidth * .1,
            bottom: railCard * .45,
            child: Container(
              decoration: BoxDecoration(
                gradient: const RadialGradient(colors: [Color(0xff168160), Color(0xff07563f), Color(0xff06372f)]),
                borderRadius: BorderRadius.all(Radius.elliptical(constraints.maxWidth / 2, constraints.maxHeight / 2)),
                border: Border.all(color: const Color(0xffa8753e), width: 7),
                boxShadow: const [BoxShadow(color: Colors.black54, blurRadius: 14, offset: Offset(0, 5))],
              ),
              child: Padding(
                padding: EdgeInsets.fromLTRB(14, 6, 14, railCard * .7),
                child: game == null
                    ? Center(child: _waiting())
                    : _revealed
                        ? _showdown(railCard)
                        : _lanes(),
              ),
            ),
          ),

          // The other players, round the top of the table, each with the back of their hand in
          // front of them — thirteen cards nobody else sees until the table is called.
          if (game != null)
            for (var i = 0; i < _others.length && i < 3; i += 1)
              Align(
                alignment: russianSeatPosition(i, _others.length),
                child: _seat(_others[i], backs: !_revealed, height: (railCard * .62).clamp(20.0, 36.0)),
              ),

          // The cards still in hand, along the bottom edge of the felt where a player's own cards
          // are at every table in the house.
          if (game != null && !_revealed)
            Align(alignment: Alignment.bottomCenter, child: _rail(railCard)),
        ]);
      }),
    ),
  );

  Widget _waiting() => Column(mainAxisSize: MainAxisSize.min, children: [
    const CircleAvatar(radius: 21, backgroundImage: AssetImage('assets/shan/dealer.png')),
    const SizedBox(height: 6),
    const Text('ရာရှင်', style: TextStyle(color: Color(0xffffdc91), fontSize: 15, fontWeight: FontWeight.bold)),
    const SizedBox(height: 2),
    const Text('ပွဲ စောင့်ဆိုင်းနေသည် — ပွဲစမည် ကို နှိပ်ပါ',
      style: TextStyle(color: Colors.white70, fontSize: 11)),
  ]);

  // ---------------------------------------------------------------- the head of the table

  // Who is dealing and what the table is, on one line across the top of the felt — the same row of
  // chips the other two tables wear (shan_table.dart, big2_table.dart).
  Widget _header() {
    final dealer = game?['dealer_user_id'];
    return Row(mainAxisAlignment: MainAxisAlignment.center, children: [
      const CircleAvatar(radius: 13, backgroundImage: AssetImage('assets/shan/dealer.png')),
      const SizedBox(width: 6),
      Flexible(child: Text(
        dealer == null
            ? 'ရာရှင် • အချင်းချင်း'
            : 'ဒိုင် • ${shanPlayerName(members, dealer, userId: userId)}',
        maxLines: 1, overflow: TextOverflow.ellipsis,
        style: const TextStyle(color: Color(0xffffdc91), fontSize: 11.5, fontWeight: FontWeight.bold))),
      // What a tier is worth, front to back. One chip, because the three figures belong together
      // and a player reads them as one rate (services/russian-scoring.js).
      if (_rates != null) ...[
        const SizedBox(width: 6),
        _chip('${_rates!['top']}/${_rates!['middle']}/${_rates!['bottom']}'),
      ],
      if (seconds != null) ...[
        const SizedBox(width: 6),
        _chip('${seconds}s', warn: seconds! <= 10),
      ],
    ]);
  }

  Widget _chip(String text, {bool warn = false}) => Container(
    padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 1),
    decoration: BoxDecoration(
      color: const Color(0xcc0d2420),
      borderRadius: BorderRadius.circular(9),
      border: Border.all(color: warn ? const Color(0xffff8a80) : const Color(0x66ffdc91)),
    ),
    child: Text(text, style: TextStyle(
      color: warn ? const Color(0xffff8a80) : const Color(0xffffdc91),
      fontSize: 10, fontWeight: FontWeight.bold)),
  );

  // ---------------------------------------------------------------- arranging

  // The three hands share whatever the felt has left once the head of the table and the verdict
  // line have taken theirs, and each lane sizes its cards to the share it got. Nothing here is
  // worked out in advance, so three lanes can never add up to more than the table they are on —
  // which is how a small phone on its side is kept from overflowing.
  Widget _lanes() => Column(children: [
    _header(),
    const SizedBox(height: 2),
    for (final row in russianTiers)
      Expanded(child: LayoutBuilder(builder: (context, box) =>
        _lane(row.tier, row.size, row.label, (box.maxHeight - 9).clamp(18.0, 46.0)))),
    if (check != null) _verdict(),
  ]);

  // One of the three hands, as a lane across the felt. Tapping it drops whatever is lifted into it;
  // tapping a card in it sends that card back to the rail. While cards are lifted, the lanes that
  // have room say how many they would take, so a tap is never a guess.
  Widget _lane(String tier, int size, String label, double card) {
    final cards = arrangement.tiers[tier]!;
    final full = cards.length == size;
    final room = size - cards.length;
    final taking = lifted.isEmpty ? 0 : (room < lifted.length ? room : lifted.length);
    final hint = check == null
        ? null
        : ((check!['tiers'] as List?) ?? const []).cast<Map>()
            .firstWhere((row) => row['tier'] == tier, orElse: () => const {})['hand_label'];
    return DragTarget<RussianCard>(
      onWillAcceptWithDetails: (details) => arrangement.roomIn(tier) > 0 && arrangement.tierOf(details.data) != tier,
      onAcceptWithDetails: (details) => onDropCard?.call(details.data, tier),
      builder: (context, candidates, rejected) => GestureDetector(
      onTap: taking > 0 ? () => onPlaceTier(tier) : null,
      child: Container(
        margin: const EdgeInsets.symmetric(vertical: 1.5),
        padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
        decoration: BoxDecoration(
          color: taking > 0 ? const Color(0x4412543f) : const Color(0x2606372f),
          borderRadius: BorderRadius.circular(9),
          border: Border.all(
            color: taking > 0
                ? const Color(0xffffdc91)
                : russianTierTone(full: full, foul: _foul && full),
            width: taking > 0 ? 1.8 : (full ? 1.6 : 1)),
        ),
        child: Row(children: [
          SizedBox(width: 48, child: FittedBox(
            fit: BoxFit.scaleDown,
            alignment: Alignment.centerLeft,
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
              Text(label, style: TextStyle(
                color: full ? const Color(0xff9effc9) : const Color(0xffffdc91),
                fontSize: 10.5, height: 1.1, fontWeight: FontWeight.bold)),
              Text('${cards.length}/$size',
                style: const TextStyle(color: Colors.white54, fontSize: 9, height: 1.1)),
            ]),
          )),
          for (final placed in cards) Padding(
            padding: const EdgeInsets.only(right: 2.5),
            child: LongPressDraggable<RussianCard>(
              data: placed, feedback: Material(color: Colors.transparent, child: _card(placed, height: card * 1.3)),
              childWhenDragging: Opacity(opacity: .35, child: _card(placed, height: card)),
              child: GestureDetector(onTap: () => onTakeBack(placed),
                child: _card(placed, height: card, lifted: lifted.contains(russianCardKey(placed))))),
          ),
          // The places still to fill, drawn as the ghost of a card so the lane keeps its shape.
          for (var i = cards.length; i < size; i += 1) Container(
            width: card * .66, height: card,
            margin: const EdgeInsets.only(right: 2.5),
            decoration: BoxDecoration(
              color: const Color(0x1affffff),
              borderRadius: BorderRadius.circular(4),
              border: Border.all(color: taking > i - cards.length ? const Color(0xaaffdc91) : const Color(0x33ffdc91)),
            ),
          ),
          const Spacer(),
          if (taking > 0)
            Text('+$taking', style: const TextStyle(color: Color(0xffffdc91), fontSize: 11, fontWeight: FontWeight.bold))
          else if (hint is String && hint.isNotEmpty)
            Text(hint, style: const TextStyle(color: Color(0xffbfe6c9), fontSize: 9.5, fontWeight: FontWeight.bold)),
        ]),
      ),
    ));
  }

  // What the server said about the draft as it stands. A foul is a warning, never a refusal: a
  // player may submit one if they mean to (docs/russian-plan.md §4.3).
  Widget _verdict() {
    final complete = check?['complete'] == true;
    final placed = check?['placed'] ?? 0;
    final tone = _foul
        ? const Color(0xffff8a80)
        : complete ? const Color(0xff9effc9) : Colors.white54;
    return Row(mainAxisAlignment: MainAxisAlignment.center, children: [
      Icon(_foul ? Icons.warning_amber : complete ? Icons.check_circle_outline : Icons.more_horiz,
        size: 12, color: tone),
      const SizedBox(width: 3),
      Flexible(child: Text(
        _foul
            ? '${check?['message'] ?? 'ဖဲပျက်မည်'}'
            : complete ? 'ဖဲမပျက်ပါ — တင်နိုင်ပါပြီ' : 'ဖဲ $placed/$russianHandSize ချပ် ထားပြီး',
        maxLines: 1, overflow: TextOverflow.ellipsis,
        style: TextStyle(color: tone, fontSize: 10, fontWeight: _foul ? FontWeight.bold : FontWeight.normal))),
    ]);
  }

  // The cards still in hand, fanned along the bottom edge of the felt. Tapping one lifts it off the
  // rail; several may be lifted at once, so a player picks five and drops them into အောက် with one
  // more tap.
  Widget _rail(double card) {
    final available = arrangement.rail.map(russianCardKey).toSet();
    final cards = (railOrder ?? arrangement.hand).where((card) => available.contains(russianCardKey(card))).toList();
    if (cards.isEmpty) {
      return Container(
        height: card + 8,
        alignment: Alignment.center,
        child: const Text('ဖဲ အကုန် ထားပြီးပါပြီ',
          style: TextStyle(color: Color(0xff9effc9), fontSize: 11, fontWeight: FontWeight.bold)),
      );
    }
    return SizedBox(
      height: card + 10,
      child: SingleChildScrollView(
        scrollDirection: Axis.horizontal,
        padding: const EdgeInsets.symmetric(horizontal: 10),
        child: Row(crossAxisAlignment: CrossAxisAlignment.end, children: [
          for (final each in cards) Padding(
            padding: const EdgeInsets.only(right: 2.5),
            child: DragTarget<RussianCard>(
              onWillAcceptWithDetails: (details) => !russianSameCard(details.data, each),
              onAcceptWithDetails: (details) => onReorderCard?.call(details.data, each),
              builder: (context, candidates, rejected) => LongPressDraggable<RussianCard>(
                data: each, feedback: Material(color: Colors.transparent, child: _card(each, height: card * 1.3)),
                childWhenDragging: Opacity(opacity: .35, child: _card(each, height: card)),
                child: GestureDetector(onTap: () => onLiftCard(each),
                  child: _card(each, height: card, lifted: lifted.contains(russianCardKey(each)), deal: true)),
              ),
            ),
          ),
        ]),
      ),
    );
  }

  // ---------------------------------------------------------------- the other seats

  Widget _seat(Map seat, {required bool backs, required double height}) {
    final name = shanPlayerName(members, seat['user_id'], isBot: seat['bot'] == true, userId: userId);
    final ready = seat['submitted'] == true;
    final dealer = game?['dealer_user_id'] == seat['user_id'];
    final fouled = seat['fouled'] == true;
    return SizedBox(width: 96, child: Column(mainAxisSize: MainAxisSize.min, children: [
      if (backs) _backs(height: height),
      Stack(clipBehavior: Clip.none, children: [
        CircleAvatar(
          radius: 15,
          backgroundColor: fouled
              ? const Color(0xff8d3a3a)
              : ready ? const Color(0xff2f7d5f) : const Color(0xffd0a75f),
          child: seat['bot'] == true
              ? const Icon(Icons.smart_toy, size: 15, color: Color(0xff142d29))
              : Text(name.characters.first.toUpperCase(),
                  style: const TextStyle(color: Color(0xff142d29), fontWeight: FontWeight.bold)),
        ),
        // A tick as each seat finishes: at this table that is the whole of what anybody may know
        // about another hand until the cards are turned over.
        Positioned(right: -2, bottom: -2, child: Container(
          padding: const EdgeInsets.all(1.5),
          decoration: const BoxDecoration(color: Color(0xff0b171b), shape: BoxShape.circle),
          child: Icon(
            fouled ? Icons.close : ready ? Icons.check : Icons.hourglass_bottom,
            size: 11,
            color: fouled
                ? const Color(0xffff8a80)
                : ready ? const Color(0xff9effc9) : const Color(0xffffdc91)),
        )),
      ]),
      Text(name, maxLines: 1, overflow: TextOverflow.ellipsis,
        style: const TextStyle(color: Colors.white, fontSize: 9.5, fontWeight: FontWeight.bold)),
      if (dealer) const Text('ဒိုင်',
        style: TextStyle(color: Color(0xffffdc91), fontSize: 8.5, fontWeight: FontWeight.bold))
      else if (seat['auto_arranged'] == true) const Text('အော်တို စီ',
        style: TextStyle(color: Colors.white38, fontSize: 8.5)),
    ]));
  }

  // Somebody else's thirteen, backs only: a count can be seen and the cards cannot.
  Widget _backs({required double height}) => SizedBox(
    width: height * .5 + 28,
    height: height,
    child: Stack(children: [
      for (var i = 0; i < 5; i += 1)
        Positioned(left: i * 7, child: Container(
          width: height * .5, height: height,
          decoration: BoxDecoration(
            color: const Color(0xff313d81),
            borderRadius: BorderRadius.circular(3.5),
            border: Border.all(color: const Color(0xffd9b773), width: 1.2),
          ),
        )),
      Positioned(right: 0, bottom: 0, child: Text('$russianHandSize',
        style: const TextStyle(color: Color(0xffffdc91), fontSize: 8.5, fontWeight: FontWeight.bold))),
    ]),
  );

  // ---------------------------------------------------------------- the showdown

  // Every hand face up, side by side on the felt — one panel a seat, three rows a panel, the way
  // the players would lay their cards out on the table between them. No money is shown: the
  // scoring is not written yet, so this says who had what and nothing about what it cost
  // (docs/russian-plan.md).
  Widget _showdown(double railCard) {
    final seats = ((game?['seats'] as List?) ?? const []).cast<Map>();
    final card = (railCard * .62).clamp(19.0, 32.0);
    return Column(children: [
      Row(mainAxisAlignment: MainAxisAlignment.center, children: [
        const Icon(Icons.visibility, size: 13, color: Color(0xffffdc91)),
        const SizedBox(width: 4),
        const Text('ဖဲဖွင့်ပြီ', style: TextStyle(color: Color(0xffffdc91), fontSize: 12, fontWeight: FontWeight.bold)),
        if (game?['lock_reason'] == 'dealer') Text(
          ' · ${shanPlayerName(members, game?['locked_by'], userId: userId)} ဒိုင်ဖမ်းသည်',
          style: const TextStyle(color: Colors.white70, fontSize: 10)),
        if (game?['lock_reason'] == 'timeout') const Text(' · ချိန်ပြည့်သည်',
          style: TextStyle(color: Colors.white70, fontSize: 10)),
        // What the table was played for stays on the felt while the money is being read.
        if (_rates != null) ...[
          const SizedBox(width: 6),
          _chip('${_rates!['top']}/${_rates!['middle']}/${_rates!['bottom']}'),
        ],
        if (seconds != null) ...[const SizedBox(width: 6), _chip('${seconds}s')],
      ]),
      const SizedBox(height: 3),
      Expanded(child: SingleChildScrollView(
        scrollDirection: Axis.horizontal,
        child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          for (final seat in seats) GestureDetector(
            onTap: () => onShowSeat?.call(seat), child: _showdownSeat(seat, card)),
        ]),
      )),
    ]);
  }

  Widget _showdownSeat(Map seat, double card) {
    final mine = seat['user_id'] == userId;
    final fouled = seat['fouled'] == true;
    return Container(
      margin: const EdgeInsets.only(right: 6),
      padding: const EdgeInsets.fromLTRB(6, 3, 6, 4),
      decoration: BoxDecoration(
        color: mine ? const Color(0x4412543f) : const Color(0x33000000),
        borderRadius: BorderRadius.circular(9),
        border: Border.all(
          color: fouled
              ? const Color(0xffff8a80)
              : mine ? const Color(0xffffdc91) : const Color(0x33ffdc91),
          width: mine ? 1.6 : 1),
      ),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          Text(shanPlayerName(members, seat['user_id'], isBot: seat['bot'] == true, userId: userId),
            style: TextStyle(
              color: mine ? const Color(0xffffdc91) : Colors.white,
              fontSize: 10.5, fontWeight: FontWeight.bold)),
          if (game?['dealer_user_id'] == seat['user_id']) const Text(' ဒိုင်',
            style: TextStyle(color: Color(0xffffdc91), fontSize: 8.5, fontWeight: FontWeight.bold)),
          if (seat['auto_arranged'] == true) const Text(' · အော်တို',
            style: TextStyle(color: Colors.white38, fontSize: 8.5)),
          if (fouled) ...[
            const SizedBox(width: 5),
            const Text('ဖဲပျက်',
              style: TextStyle(color: Color(0xffff8a80), fontSize: 9.5, fontWeight: FontWeight.bold)),
          ],
        ]),
        // What the game came to for this seat, and what the house took of a win. A table played for
        // nothing has nothing to say here.
        if (seat['delta'] is num && _rates != null) Row(children: [
          Text('${(seat['delta'] as num) >= 0 ? '+' : '−'}${shanPointLabel((seat['delta'] as num).abs())}',
            style: TextStyle(
              color: (seat['delta'] as num) > 0
                  ? const Color(0xff9effc9)
                  : (seat['delta'] as num) < 0 ? const Color(0xffff8a80) : Colors.white54,
              fontSize: 11, fontWeight: FontWeight.w800)),
          if ((seat['fee'] as num?) != null && (seat['fee'] as num) > 0) Text(
            '  အကောက် ${shanPointLabel(seat['fee'] as num)}',
            style: const TextStyle(color: Colors.white38, fontSize: 8.5)),
        ]),
        const SizedBox(height: 2),
        for (final row in russianTiers) Padding(
          padding: const EdgeInsets.only(bottom: 1.5),
          child: Row(children: [
            for (final each in ((seat[row.tier] as List?) ?? const []).cast<RussianCard>()) Padding(
              padding: const EdgeInsets.only(right: 1.5),
              child: _card(each, height: card),
            ),
            // The top hand is three cards where the others are five: the gap keeps the labels in a
            // column so a panel can be read down rather than across.
            for (var i = ((seat[row.tier] as List?) ?? const []).length; i < 5; i += 1)
              SizedBox(width: card * .66 + 1.5),
            const SizedBox(width: 4),
            SizedBox(width: 78, child: Text('${(seat['categories'] as Map?)?[row.tier]?['label'] ?? ''}',
              maxLines: 1, overflow: TextOverflow.ellipsis,
              style: const TextStyle(color: Color(0xffbfe6c9), fontSize: 9, fontWeight: FontWeight.bold))),
          ]),
        ),
      ]),
    );
  }

  // ---------------------------------------------------------------- one card

  Widget _card(RussianCard card, {required double height, bool lifted = false, bool deal = false}) {
    final face = _face(card, height: height, lifted: lifted);
    if (!deal) return face;
    // Dealt in rather than simply appearing, as the other two tables deal theirs: each card drops
    // onto the felt a moment after the one before it, keyed to the game so a new deal plays again.
    return TweenAnimationBuilder<double>(
      key: ValueKey('${game?['id']}-${russianCardKey(card)}'),
      tween: Tween(begin: 0, end: 1),
      duration: const Duration(milliseconds: 420),
      curve: Curves.easeOutCubic,
      builder: (context, value, child) => Opacity(
        opacity: value,
        child: Transform.translate(offset: Offset(0, 26 * (1 - value)), child: child),
      ),
      child: face,
    );
  }

  Widget _face(RussianCard card, {required double height, bool lifted = false}) {
    final suit = russianSuitSymbol['${card['suit']}'] ?? '';
    final ink = russianRedSuit(card['suit']) ? const Color(0xffbd313e) : const Color(0xff1c2633);
    return AnimatedContainer(
      duration: const Duration(milliseconds: 110),
      transform: Matrix4.translationValues(0, lifted ? -11 : 0, 0),
      width: height * .66,
      height: height,
      decoration: BoxDecoration(
        color: const Color(0xfffffdf3),
        borderRadius: BorderRadius.circular(4.5),
        border: Border.all(color: lifted ? const Color(0xffffdc91) : Colors.white, width: lifted ? 2.5 : 1.4),
        boxShadow: [BoxShadow(
          color: lifted ? const Color(0x66ffdc91) : Colors.black38,
          blurRadius: lifted ? 5 : 2, offset: const Offset(1, 1))],
      ),
      child: Stack(children: [
        Positioned(left: 1.5, top: -1, child: Text('${card['rank']}\n$suit',
          textAlign: TextAlign.center,
          style: TextStyle(color: ink, fontSize: height * .22, height: .95, fontWeight: FontWeight.bold))),
        Center(child: Text(suit, style: TextStyle(color: ink, fontSize: height * .36))),
      ]),
    );
  }
}
