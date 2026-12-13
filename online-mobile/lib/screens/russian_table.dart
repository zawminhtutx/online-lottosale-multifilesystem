import 'package:flutter/material.dart';

import '../widgets/playing_card.dart';
import 'game_table_style.dart';
import 'russian_arrange.dart';
import 'shan_seats.dart' show shanPlayerName, shanPointLabel;

// The ရာရှင် felt — the same table as ရှမ်းကိုးမီး's and ဘစ်ဂျူး's, in the same green and gold, so
// the three games look like three tables of one house: an oval of felt inside a brass rail, the
// other players sitting round it, with all seats compared against one another.
//
// The table center stays open for the clock and stakes. The player's three card rows sit near their
// seat along the bottom edge, while opponents sit around the sides and far edge.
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
    this.onSwapCards,
    this.onShowSeat,
    this.check,
    this.seconds,
    this.arrangeOpen = false,
    this.onOpenArrange,
    this.onDone,
    this.onSuggest,
    this.onCloseArrange,
    this.canSubmit = false,
    this.myPoints,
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
  final void Function(RussianCard first, RussianCard second)? onSwapCards;
  final void Function(Map seat)? onShowSeat;

  /// The server's reading of this seat's own draft: the labels and the foul verdict.
  final Map? check;
  final int? seconds;
  final bool arrangeOpen;
  final VoidCallback? onOpenArrange;
  final VoidCallback? onDone;
  final VoidCallback? onSuggest;
  final VoidCallback? onCloseArrange;
  final bool canSubmit;
  final int? myPoints;
  final bool showFoulWarning;

  bool get _revealed => game != null && game!['status'] != 'arranging';
  Map? get _rates {
    final rates = game?['rates'] as Map?;
    if (rates == null) return null;
    final total = [
      'top',
      'middle',
      'bottom',
    ].fold<int>(0, (sum, tier) => sum + ((rates[tier] as num?)?.toInt() ?? 0));
    return total > 0
        ? rates
        : null; // a table played for nothing says nothing about rates
  }

  bool get _foul => showFoulWarning && check?['foul'] == true;
  List<Map> get _waitingSeats => members.whereType<Map>()
      .where((member) => member['id'] != null)
      .map((member) => <String, dynamic>{'user_id': member['id'], 'bot': member['is_bot'] == true || member['bot'] == true})
      .toList();
  List<Map> get _others => (game == null ? _waitingSeats : ((game?['seats'] as List?) ?? const []).cast<Map>())
      .cast<Map>()
      .where((seat) => seat['user_id'] != userId)
      .toList();

  @override
  Widget build(BuildContext context) => Container(
    decoration: GameTableStyle.background,
    child: Padding(
      padding: EdgeInsets.fromLTRB(10, arrangeOpen ? 4 : 38, 10, arrangeOpen ? 0 : 6),
      child: LayoutBuilder(
        builder: (context, constraints) {
          // Thirteen cards to place and thirteen to hold is twice what the other two tables carry, so
          // the cards are sized off the room there is rather than fixed: the three lanes first, and
          // the rail a little larger because it is what the player's finger goes to.
          final railCard = (constraints.maxHeight * .20).clamp(50.0, 70.0);
          return Stack(
            clipBehavior: Clip.none,
            children: [
              // The felt itself, inside its brass rail.
              Positioned.fill(
                left: constraints.maxWidth * .1,
                right: constraints.maxWidth * .1,
                bottom: game != null && !_revealed ? 0 : railCard * .45,
                child: Container(
                  decoration: GameTableStyle.felt(constraints.maxWidth, constraints.maxHeight),
                  child: Padding(
                    padding: EdgeInsets.fromLTRB(14, 6, 14, railCard * .7),
                    child: game == null
                        ? Center(child: _waiting())
                        : _revealed
                        ? _showdown(railCard)
                        : _tableCenter(),
                  ),
                ),
              ),

              // The other players, round the top of the table, each with the back of their hand in
              // front of them — thirteen cards nobody else sees until the table is called.
              if (!_revealed)
                for (var i = 0; i < _others.length && i < 3; i += 1)
                  Align(
                    alignment: _others.length == 1
                        ? Alignment.topCenter
                        : i == 0 ? Alignment.topLeft
                        : i == 1 ? Alignment.topRight : Alignment.bottomRight,
                    child: _seat(
                      _others[i],
                      backs: game != null,
                      height: (railCard * .78).clamp(40.0, 58.0),
                    ),
                  ),

              if (game == null)
                for (final seat in _waitingSeats)
                  if (seat['user_id'] == userId)
                    Align(alignment: _others.length < 3 ? Alignment.bottomCenter : Alignment.bottomLeft,
                      child: _seat(seat, backs: false, height: (railCard * .78).clamp(40.0, 58.0))),

              if (_revealed) ...[
                for (var i = 0; i < _others.length && i < 3; i += 1)
                  Align(
                    alignment: _others.length == 1
                        ? Alignment.topCenter
                        : i == 0 ? Alignment.topLeft
                        : i == 1 ? Alignment.topRight : Alignment.bottomRight,
                    child: GestureDetector(
                      onTap: () => onShowSeat?.call(_others[i]),
                      child: _showdownSeat(_others[i], (constraints.maxHeight * .105).clamp(24.0, 34.0)),
                    ),
                  ),
                for (final seat in ((game?['seats'] as List?) ?? const []).cast<Map>())
                  if (seat['user_id'] == userId)
                    Align(
                      alignment: _others.length < 3 ? Alignment.bottomCenter : Alignment.bottomLeft,
                      child: GestureDetector(
                        onTap: () => onShowSeat?.call(seat),
                        child: _showdownSeat(seat, (constraints.maxHeight * .105).clamp(24.0, 34.0)),
                      ),
                    ),
              ],

              // Keep the player's hand at their own seat, like the reference table, and leave
              // the center of the felt open instead of filling it with thirteen cards.
              if (game != null && !_revealed && !arrangeOpen)
                Align(
                  alignment: _others.length < 3 ? Alignment.bottomCenter : Alignment.bottomLeft,
                  child: _dealPreview(
                    (constraints.maxHeight * .14).clamp(34.0, 49.0),
                  ),
                ),

              // Card arrangement gets its own dimmed panel, like the game this table is based on.
              // The three drop zones run top-to-bottom; the hand stays along the panel's lower edge.
              if (game != null && !_revealed && arrangeOpen)
                Positioned.fill(
                  child: _arrangePanel(
                    constraints.maxWidth,
                    constraints.maxHeight,
                  ),
                ),
            ],
          );
        },
      ),
    ),
  );

  // The deal lands in three visible rows. Tapping the rows opens the focused arranging view.
  // Before the first edit, show the dealt order as a 3 + 5 + 5 preview; afterward show the
  // player's saved arrangement so a refresh or leaving the editor never loses their view.
  Widget _dealPreview(double card) {
    final preview = <String, List<RussianCard>>{};
    if (arrangement.placedCount > 0) {
      for (final row in russianTiers) {
        preview[row.tier] = [...arrangement.tiers[row.tier]!];
      }
    } else {
      final hand = arrangement.hand;
      preview['top'] = hand.take(3).toList();
      preview['middle'] = hand.skip(3).take(5).toList();
      preview['bottom'] = hand.skip(8).take(5).toList();
    }
    return GestureDetector(
      behavior: HitTestBehavior.opaque,
      onTap: onOpenArrange,
      child: Row(mainAxisSize: MainAxisSize.min, mainAxisAlignment: MainAxisAlignment.center, children: [
          const CircleAvatar(radius: 10, backgroundColor: Color(0xffd0a75f), child: Icon(Icons.person, size: 13, color: Color(0xff142d29))),
          const SizedBox(width: 4),
          const Text('သင်', style: TextStyle(color: Colors.white70, fontSize: 9, fontWeight: FontWeight.bold)),
          if (myPoints != null) ...[
            const SizedBox(width: 5),
            Text('${shanPointLabel(myPoints!)} point', style: const TextStyle(color: Color(0xffffdc91), fontSize: 8, fontWeight: FontWeight.bold)),
          ],
          const SizedBox(width: 7),
          _stackedHands(preview, card),
      ]),
    );
  }

  // Each tier is a small fan; the three tiers overlap vertically, back to front.
  Widget _stackedHands(Map<String, List<RussianCard>> hands, double card) {
    final cardWidth = card * .72;
    final fanStep = cardWidth * .48;
    final rowStep = card * .58;
    final stackWidth = cardWidth + fanStep * 4;
    return SizedBox(
      key: const ValueKey('russian-stacked-hands'),
      width: stackWidth,
      height: card + rowStep * 2,
      child: Stack(clipBehavior: Clip.none, children: [
        for (var i = 0; i < russianTiers.length; i++)
          Positioned(
            key: ValueKey('russian-tier-${russianTiers[i].tier}'),
            top: i * rowStep,
            left: 0,
            width: stackWidth,
            child: Center(child: _fan(hands[russianTiers[i].tier] ?? const <RussianCard>[], card)),
          ),
      ]),
    );
  }

  Widget _fan(List<RussianCard> cards, double height) {
    final width = height * .72;
    final step = width * .48;
    return SizedBox(
      width: width + (cards.isEmpty ? 0 : cards.length - 1) * step,
      height: height,
      child: Stack(clipBehavior: Clip.none, children: [
        for (var i = 0; i < cards.length; i++)
          Positioned(left: i * step, top: 0, child: Transform.rotate(
            key: ValueKey('russian-fan-card-$i'),
            angle: (i - (cards.length - 1) / 2) * .035,
            alignment: Alignment.bottomCenter,
            child: _card(cards[i], height: height))),
      ]),
    );
  }

  Widget _tableCenter() => Column(mainAxisAlignment: MainAxisAlignment.center, mainAxisSize: MainAxisSize.min, children: [
    const Text('ရာရှင် · ပတ်လည်ရှင်း', style: TextStyle(color: Colors.white70, fontSize: 11, fontWeight: FontWeight.bold)),
    const SizedBox(height: 5),
    if (seconds != null) _timer(_timeLabel(seconds!), warn: seconds! <= 10),
    if (_rates != null) ...[
      const SizedBox(height: 5),
      _chip('အပေါ် ${_rates!['top']} · အလယ် ${_rates!['middle']} · အောက် ${_rates!['bottom']}'),
    ],
  ]);

  String _timeLabel(int seconds) => '${(seconds ~/ 60).toString().padLeft(2, '0')}:${(seconds % 60).toString().padLeft(2, '0')}';

  Widget _arrangeBackdrop() => Center(
    child: Column(
      mainAxisSize: MainAxisSize.min,
      children: const [
        Icon(Icons.style, color: Color(0x55ffdc91), size: 30),
        SizedBox(height: 6),
        Text(
          'ဖဲ ၃ ဆင့် စီပါ',
          style: TextStyle(color: Color(0x88ffffff), fontSize: 12),
        ),
      ],
    ),
  );

  Widget _arrangePanel(double width, double height) {
    final panelHeight = height * .98;
    final railCard = (panelHeight * .22).clamp(58.0, 88.0);
    return ColoredBox(
      color: const Color(0xc9000808),
      child: Center(
        child: Container(
          width: width * .94,
          height: panelHeight,
          padding: const EdgeInsets.fromLTRB(10, 7, 10, 5),
          decoration: BoxDecoration(
            color: const Color(0xe50a101c),
            borderRadius: BorderRadius.circular(13),
            border: Border.all(color: const Color(0xffd74f5d), width: 2),
            boxShadow: const [
              BoxShadow(color: Color(0x997d2638), blurRadius: 20, spreadRadius: 2),
            ],
          ),
          child: Column(
            children: [
              Row(
                children: [
                  const Icon(Icons.style, color: Color(0xffff8290), size: 17),
                  const SizedBox(width: 5),
                  const Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        'ဖဲစီရန်',
                        style: TextStyle(
                          color: Color(0xffffa0a9),
                          fontSize: 12,
                          fontWeight: FontWeight.bold,
                          height: 1.05,
                        ),
                      ),
                      Text(
                        'ဖဲနှစ်ချပ် နှိပ်၍ နေရာလဲပါ',
                        style: TextStyle(
                          color: Colors.white54,
                          fontSize: 8,
                          height: 1.1,
                        ),
                      ),
                    ],
                  ),
                  const Spacer(),
                  IconButton(
                    visualDensity: VisualDensity.compact,
                    padding: EdgeInsets.zero,
                    constraints: const BoxConstraints.tightFor(
                      width: 30,
                      height: 30,
                    ),
                    onPressed: onCloseArrange,
                    icon: const Icon(
                      Icons.close,
                      color: Color(0xffff7785),
                      size: 20,
                    ),
                  ),
                  Flexible(
                    child: Text(
                      'အပေါ် · အလယ် · အောက်',
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(
                        color: Colors.white70,
                        fontSize: 9,
                      ),
                    ),
                  ),
                  if (_rates != null) ...[
                    const SizedBox(width: 5),
                    _chip(
                      '${_rates!['top']}/${_rates!['middle']}/${_rates!['bottom']}',
                    ),
                  ],
                  if (seconds != null)
                    _timer(_timeLabel(seconds!), warn: seconds! <= 10),
                ],
              ),
              const SizedBox(height: 3),
              for (final row in russianTiers)
                Expanded(
                  child: LayoutBuilder(
                    builder: (context, box) => _lane(
                      row.tier,
                      row.size,
                      row.label,
                      (box.maxHeight * .68).clamp(46.0, 68.0),
                    ),
                  ),
                ),
              if (check != null) _verdict(),
              if (arrangement.rail.isNotEmpty) ...[
                const Divider(height: 5, color: Color(0x66ef7783)),
                SizedBox(height: railCard + 4, child: _rail(railCard)),
              ],
              Align(
                alignment: Alignment.centerRight,
                child: Row(mainAxisSize: MainAxisSize.min, children: [
                OutlinedButton.icon(onPressed: onSuggest, icon: const Icon(Icons.auto_fix_high, size: 18), label: const Text('ဖဲစီ')),
                const SizedBox(width: 8),
                FilledButton.icon(
                  onPressed: canSubmit ? onDone : null,
                  icon: const Icon(Icons.check_circle_outline, size: 18),
                  label: const Text('ပြီးပြီ'),
                  style: FilledButton.styleFrom(
                    backgroundColor: const Color(0xffbe394d),
                    foregroundColor: Colors.white,
                    padding: const EdgeInsets.symmetric(
                      horizontal: 18,
                      vertical: 7,
                    ),
                    visualDensity: VisualDensity.compact,
                  ),
                ),
                ]),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _waiting() => Column(
    mainAxisSize: MainAxisSize.min,
    children: [
      const CircleAvatar(
        radius: 21,
        backgroundImage: AssetImage('assets/shan/dealer.png', package: 'online_lotto_mobile'),
      ),
      const SizedBox(height: 6),
      const Text(
        'ရာရှင်',
        style: TextStyle(
          color: Color(0xffffdc91),
          fontSize: 15,
          fontWeight: FontWeight.bold,
        ),
      ),
      const SizedBox(height: 2),
      const Text(
        'ပွဲ စောင့်ဆိုင်းနေသည် — ပွဲစမည် ကို နှိပ်ပါ',
        style: TextStyle(color: Colors.white70, fontSize: 11),
      ),
    ],
  );

  Widget _chip(String text, {bool warn = false}) => Container(
    padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 1),
    decoration: BoxDecoration(
      color: const Color(0xcc0d2420),
      borderRadius: BorderRadius.circular(9),
      border: Border.all(
        color: warn ? const Color(0xffff8a80) : const Color(0x66ffdc91),
      ),
    ),
    child: Text(
      text,
      style: TextStyle(
        color: warn ? const Color(0xffff8a80) : const Color(0xffffdc91),
        fontSize: 10,
        fontWeight: FontWeight.bold,
      ),
    ),
  );

  Widget _timer(String label, {bool warn = false}) => Container(
    width: 43,
    height: 43,
    alignment: Alignment.center,
    decoration: BoxDecoration(
      shape: BoxShape.circle,
      color: const Color(0xff0a1920),
      border: Border.all(color: warn ? const Color(0xffff6f66) : const Color(0xff55d987), width: 2),
      boxShadow: [BoxShadow(color: warn ? const Color(0x66ff4f4f) : const Color(0x4455d987), blurRadius: 8)],
    ),
    child: Text(label, style: TextStyle(color: warn ? const Color(0xffff8179) : const Color(0xff71ee9c), fontWeight: FontWeight.w900, fontSize: 11)),
  );

  // ---------------------------------------------------------------- three-tier arrangement

  // One of the three hands in the overlay. Tapping it drops whatever is lifted into it;
  // tapping a card in it sends that card back to the rail. While cards are lifted, the lanes that
  // have room say how many they would take, so a tap is never a guess.
  Widget _lane(String tier, int size, String label, double card) {
    final cards = arrangement.tiers[tier]!;
    final full = cards.length == size;
    final room = size - cards.length;
    final taking = lifted.isEmpty
        ? 0
        : (room < lifted.length ? room : lifted.length);
    final movingFromOtherTier = arrangement.placed.any(
      (card) => lifted.contains(russianCardKey(card)) && arrangement.tierOf(card) != tier,
    );
    final hint = check == null
        ? null
        : ((check!['tiers'] as List?) ?? const []).cast<Map>().firstWhere(
            (row) => row['tier'] == tier,
            orElse: () => const {},
          )['hand_label'];
    return DragTarget<RussianCard>(
      onWillAcceptWithDetails: (details) =>
          arrangement.tierOf(details.data) != tier &&
          (arrangement.roomIn(tier) > 0 ||
              arrangement.tierOf(details.data) != null),
      onAcceptWithDetails: (details) => onDropCard?.call(details.data, tier),
      builder: (context, candidates, rejected) => GestureDetector(
        onTap: taking > 0 || movingFromOtherTier ? () => onPlaceTier(tier) : null,
        child: Container(
          margin: const EdgeInsets.symmetric(vertical: 1.5),
          padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
          decoration: BoxDecoration(
            color: candidates.isNotEmpty
                ? const Color(0x667a2638)
                : taking > 0
                ? const Color(0x444e202b)
                : const Color(0x33101824),
            borderRadius: BorderRadius.circular(9),
            border: Border.all(
              color: candidates.isNotEmpty
                  ? const Color(0xffff9b85)
                  : taking > 0
                        ? const Color(0xffffa0a9)
                  : _foul && full
                  ? const Color(0xffff615f)
                  : const Color(0xffbf4a5a),
              width: candidates.isNotEmpty || taking > 0
                  ? 1.8
                  : (full ? 1.6 : 1),
            ),
          ),
          child: Row(
            children: [
              SizedBox(
                width: 48,
                child: FittedBox(
                  fit: BoxFit.scaleDown,
                  alignment: Alignment.centerLeft,
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Text(
                        label,
                        style: TextStyle(
                          color: full
                              ? const Color(0xff9effc9)
                              : const Color(0xffffdc91),
                          fontSize: 10.5,
                          height: 1.1,
                          fontWeight: FontWeight.bold,
                        ),
                      ),
                      Text(
                        '${cards.length}/$size',
                        style: const TextStyle(
                          color: Colors.white54,
                          fontSize: 9,
                          height: 1.1,
                        ),
                      ),
                    ],
                  ),
                ),
              ),
              for (final placed in cards)
                Padding(
                  key: ValueKey('lane-$label-${russianCardKey(placed)}'),
                  padding: const EdgeInsets.only(right: 2.5),
                  child: TweenAnimationBuilder<double>(
                    tween: Tween(begin: 0, end: 1),
                    duration: const Duration(milliseconds: 260), curve: Curves.easeOutCubic,
                    builder: (context, value, child) => Opacity(opacity: value,
                      child: Transform.translate(offset: Offset(0, 18 * (1 - value)), child: child)),
                    child: DragTarget<RussianCard>(
                    onWillAcceptWithDetails: (details) => arrangement.tierOf(details.data) != null && !russianSameCard(details.data, placed),
                    onAcceptWithDetails: (details) => onSwapCards?.call(details.data, placed),
                    builder: (context, candidates, rejected) => Draggable<RussianCard>(
                    data: placed,
                    feedback: Material(
                      color: Colors.transparent,
                      child: _card(placed, height: card * 1.3),
                    ),
                    childWhenDragging: Opacity(
                      opacity: .35,
                      child: _card(placed, height: card),
                    ),
                    child: GestureDetector(
                      onTap: () => onTakeBack(placed),
                      child: _card(
                        placed,
                        height: card,
                        lifted: lifted.contains(russianCardKey(placed)),
                      ),
                    ),
                    )),
                  ),
                ),
              // The places still to fill, drawn as the ghost of a card so the lane keeps its shape.
              for (var i = cards.length; i < size; i += 1)
                Container(
                  width: card * .66,
                  height: card,
                  margin: const EdgeInsets.only(right: 2.5),
                  decoration: BoxDecoration(
                    color: const Color(0x1affffff),
                    borderRadius: BorderRadius.circular(4),
                    border: Border.all(
                      color: taking > i - cards.length
                          ? const Color(0xaaffdc91)
                          : const Color(0x33ffdc91),
                    ),
                  ),
                ),
              const Spacer(),
              if (taking > 0)
                Text(
                  '+$taking',
                  style: const TextStyle(
                    color: Color(0xffffdc91),
                    fontSize: 11,
                    fontWeight: FontWeight.bold,
                  ),
                )
              else if (hint is String && hint.isNotEmpty)
                Text(
                  hint,
                  style: const TextStyle(
                    color: Color(0xffbfe6c9),
                    fontSize: 9.5,
                    fontWeight: FontWeight.bold,
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }

  // What the server said about the draft as it stands. A foul is a warning, never a refusal: a
  // player may submit one if they mean to (docs/russian-plan.md §4.3).
  Widget _verdict() {
    final complete = check?['complete'] == true;
    final placed = check?['placed'] ?? 0;
    final tone = _foul
        ? const Color(0xffff8a80)
        : complete
        ? const Color(0xff9effc9)
        : Colors.white54;
    return Row(
      mainAxisAlignment: MainAxisAlignment.center,
      children: [
        Icon(
          _foul
              ? Icons.warning_amber
              : complete
              ? Icons.check_circle_outline
              : Icons.more_horiz,
          size: 12,
          color: tone,
        ),
        const SizedBox(width: 3),
        Flexible(
          child: Text(
            _foul
                ? '${check?['message'] ?? 'ဖဲပျက်မည်'}'
                : complete
                ? 'ဖဲမပျက်ပါ — တင်နိုင်ပါပြီ'
                : 'ဖဲ $placed/$russianHandSize ချပ် ထားပြီး',
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: TextStyle(
              color: tone,
              fontSize: 10,
              fontWeight: _foul ? FontWeight.bold : FontWeight.normal,
            ),
          ),
        ),
      ],
    );
  }

  // The cards still in hand, fanned along the bottom edge of the felt. Tapping one lifts it off the
  // rail; several may be lifted at once, so a player picks five and drops them into အောက် with one
  // more tap.
  Widget _rail(double card) {
    final available = arrangement.rail.map(russianCardKey).toSet();
    final cards = (railOrder ?? arrangement.hand)
        .where((card) => available.contains(russianCardKey(card)))
        .toList();
    if (cards.isEmpty) {
      return Container(
        height: card + 8,
        alignment: Alignment.center,
        child: const Text(
          'ဖဲ အကုန် ထားပြီးပါပြီ',
          style: TextStyle(
            color: Color(0xff9effc9),
            fontSize: 11,
            fontWeight: FontWeight.bold,
          ),
        ),
      );
    }
    return SizedBox(
      height: card + 10,
      child: SingleChildScrollView(
        scrollDirection: Axis.horizontal,
        padding: const EdgeInsets.symmetric(horizontal: 10),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.end,
          children: [
            for (final each in cards)
              Padding(
                padding: const EdgeInsets.only(right: 2.5),
                child: DragTarget<RussianCard>(
                  onWillAcceptWithDetails: (details) =>
                      !russianSameCard(details.data, each),
                  onAcceptWithDetails: (details) =>
                      onReorderCard?.call(details.data, each),
                  builder: (context, candidates, rejected) =>
                      Draggable<RussianCard>(
                        data: each,
                        feedback: Material(
                          color: Colors.transparent,
                          child: _card(each, height: card * 1.3),
                        ),
                        childWhenDragging: Opacity(
                          opacity: .35,
                          child: _card(each, height: card),
                        ),
                        child: GestureDetector(
                          onTap: () => onLiftCard(each),
                          child: _card(
                            each,
                            height: card,
                            lifted: lifted.contains(russianCardKey(each)),
                            deal: true,
                          ),
                        ),
                      ),
                ),
              ),
          ],
        ),
      ),
    );
  }

  // ---------------------------------------------------------------- the other seats

  Widget _seat(Map seat, {required bool backs, required double height}) {
    final name = shanPlayerName(
      members,
      seat['user_id'],
      isBot: seat['bot'] == true,
      userId: userId,
    );
    final ready = seat['submitted'] == true;
    final fouled = seat['fouled'] == true;
    return SizedBox(
      width: 96,
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (backs) _backs(height: height),
          Stack(
            clipBehavior: Clip.none,
            children: [
              CircleAvatar(
                radius: 15,
                backgroundColor: fouled
                    ? const Color(0xff8d3a3a)
                    : ready
                    ? const Color(0xff2f7d5f)
                    : const Color(0xffd0a75f),
                child: seat['bot'] == true
                    ? const Icon(
                        Icons.smart_toy,
                        size: 15,
                        color: Color(0xff142d29),
                      )
                    : Text(
                        name.characters.first.toUpperCase(),
                        style: const TextStyle(
                          color: Color(0xff142d29),
                          fontWeight: FontWeight.bold,
                        ),
                      ),
              ),
              // A tick as each seat finishes: at this table that is the whole of what anybody may know
              // about another hand until the cards are turned over.
              if (game != null) Positioned(
                right: -2,
                bottom: -2,
                child: Container(
                  padding: const EdgeInsets.all(1.5),
                  decoration: const BoxDecoration(
                    color: Color(0xff0b171b),
                    shape: BoxShape.circle,
                  ),
                  child: Icon(
                    fouled
                        ? Icons.close
                        : ready
                        ? Icons.check
                        : Icons.hourglass_bottom,
                    size: 11,
                    color: fouled
                        ? const Color(0xffff8a80)
                        : ready
                        ? const Color(0xff9effc9)
                        : const Color(0xffffdc91),
                  ),
                ),
              ),
            ],
          ),
          Text(
            name,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: const TextStyle(
              color: Colors.white,
              fontSize: 9.5,
              fontWeight: FontWeight.bold,
            ),
          ),
          if (seat['bot'] != true)
            Text('${shanPointLabel(_memberPoints(seat['user_id']))} point',
              style: const TextStyle(color: Color(0xffffdc91), fontSize: 9, fontWeight: FontWeight.bold)),
          if (seat['auto_arranged'] == true)
            const Text(
              'အော်တို စီ',
              style: TextStyle(color: Colors.white38, fontSize: 8.5),
            ),
        ],
      ),
    );
  }

  int _memberPoints(Object? id) {
    for (final member in members) {
      if (member is Map && member['id'] == id && member['points'] is num) {
        return (member['points'] as num).toInt();
      }
    }
    return 0;
  }

  // Somebody else's thirteen, backs only: a count can be seen and the cards cannot.
  Widget _backs({required double height}) => SizedBox(
    width: height * .69 + 28,
    height: height,
    child: Stack(
      children: [
        for (var i = 0; i < 5; i += 1)
          Positioned(
            left: i * 7,
            child: PlayingCardBack(height: height),
          ),
        Positioned(
          right: 0,
          bottom: 0,
          child: Text(
            '$russianHandSize',
            style: const TextStyle(
              color: Color(0xffffdc91),
              fontSize: 8.5,
              fontWeight: FontWeight.bold,
            ),
          ),
        ),
      ],
    ),
  );

  // ---------------------------------------------------------------- the showdown

  // The status stays at the center; revealed hands are drawn beside their seats.
  Widget _showdown(double railCard) {
    return Column(
      mainAxisAlignment: MainAxisAlignment.center,
      mainAxisSize: MainAxisSize.min,
      children: [
        Row(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            const Icon(Icons.visibility, size: 13, color: Color(0xffffdc91)),
            const SizedBox(width: 4),
            const Text(
              'ဖဲဖွင့်ပြီ',
              style: TextStyle(
                color: Color(0xffffdc91),
                fontSize: 12,
                fontWeight: FontWeight.bold,
              ),
            ),
            if (game?['lock_reason'] == 'timeout')
              const Text(
                ' · ချိန်ပြည့်သည်',
                style: TextStyle(color: Colors.white70, fontSize: 10),
              ),
            // What the table was played for stays on the felt while the money is being read.
            if (_rates != null) ...[
              const SizedBox(width: 6),
              _chip(
                '${_rates!['top']}/${_rates!['middle']}/${_rates!['bottom']}',
              ),
            ],
            if (seconds != null) ...[
              const SizedBox(width: 6),
              _chip('${seconds}s'),
            ],
          ],
        ),
      ],
    );
  }

  Widget _showdownSeat(Map seat, double card) {
    final mine = seat['user_id'] == userId;
    final fouled = seat['fouled'] == true;
    return Container(
      key: ValueKey('revealed-seat-${seat['user_id']}'),
      margin: const EdgeInsets.only(right: 6),
      padding: const EdgeInsets.fromLTRB(6, 3, 6, 4),
      decoration: BoxDecoration(
        color: mine ? const Color(0x4412543f) : const Color(0x33000000),
        borderRadius: BorderRadius.circular(9),
        border: Border.all(
          color: fouled
              ? const Color(0xffff8a80)
              : mine
              ? const Color(0xffffdc91)
              : const Color(0x33ffdc91),
          width: mine ? 1.6 : 1,
        ),
      ),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              CircleAvatar(
                radius: 9,
                backgroundColor: mine ? const Color(0xffffdc91) : const Color(0xff8ecdb7),
                child: Icon(seat['bot'] == true ? Icons.smart_toy : Icons.person,
                    size: 12, color: const Color(0xff142d29)),
              ),
              const SizedBox(width: 4),
              Text(
                shanPlayerName(
                  members,
                  seat['user_id'],
                  isBot: seat['bot'] == true,
                  userId: userId,
                ),
                style: TextStyle(
                  color: mine ? const Color(0xffffdc91) : Colors.white,
                  fontSize: 10.5,
                  fontWeight: FontWeight.bold,
                ),
              ),
              if (seat['auto_arranged'] == true)
                const Text(
                  ' · အော်တို',
                  style: TextStyle(color: Colors.white38, fontSize: 8.5),
                ),
              if (fouled) ...[
                const SizedBox(width: 5),
                const Text(
                  'ဖဲပျက်',
                  style: TextStyle(
                    color: Color(0xffff8a80),
                    fontSize: 9.5,
                    fontWeight: FontWeight.bold,
                  ),
                ),
              ],
            ],
          ),
          // What the game came to for this seat, and what the house took of a win. A table played for
          // nothing has nothing to say here.
          if (seat['delta'] is num && _rates != null)
            Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                Text(
                  '${(seat['delta'] as num) >= 0 ? '+' : '−'}${shanPointLabel((seat['delta'] as num).abs())}',
                  style: TextStyle(
                    color: (seat['delta'] as num) > 0
                        ? const Color(0xff9effc9)
                        : (seat['delta'] as num) < 0
                        ? const Color(0xffff8a80)
                        : Colors.white54,
                    fontSize: 11,
                    fontWeight: FontWeight.w800,
                  ),
                ),
                if ((seat['fee'] as num?) != null && (seat['fee'] as num) > 0)
                  Text(
                    '  အကောက် ${shanPointLabel(seat['fee'] as num)}',
                    style: const TextStyle(
                      color: Colors.white38,
                      fontSize: 8.5,
                    ),
                  ),
              ],
            ),
          const SizedBox(height: 2),
          Row(mainAxisSize: MainAxisSize.min, children: [
            _stackedHands({for (final row in russianTiers)
              row.tier: ((seat[row.tier] as List?) ?? const []).cast<RussianCard>()}, card),
            const SizedBox(width: 4),
            Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
              for (final row in russianTiers)
                SizedBox(width: 75, child: Text(
                  '${(seat['categories'] as Map?)?[row.tier]?['label'] ?? ''}',
                  maxLines: 1, overflow: TextOverflow.ellipsis,
                  style: const TextStyle(color: Color(0xffbfe6c9), fontSize: 9, fontWeight: FontWeight.bold),
                )),
            ]),
          ]),
        ],
      ),
    );
  }

  // ---------------------------------------------------------------- one card

  Widget _card(
    RussianCard card, {
    required double height,
    bool lifted = false,
    bool deal = false,
  }) {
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
        child: Transform.translate(
          offset: Offset(0, 26 * (1 - value)),
          child: child,
        ),
      ),
      child: face,
    );
  }

  Widget _face(
    RussianCard card, {
    required double height,
    bool lifted = false,
  }) {
    return PlayingCardView(card: card, height: height, lifted: lifted,
      pipAlignment: const Alignment(.9, .9));
  }
}
