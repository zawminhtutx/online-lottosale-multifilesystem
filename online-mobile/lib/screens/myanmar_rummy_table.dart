import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../services/sound_service.dart';
import '../widgets/playing_card.dart';
import 'game_assets.dart';
import 'game_table_style.dart';
import 'player_avatars.dart';
import 'shan_seats.dart' show shanPlayerName, shanPlayerPoints, shanPointLabel;
import 'table_seat_layout.dart';

/// `players` is the server's turn order. The predecessor is the only seat whose discard this
/// viewer can eat, so it must be drawn on the viewer's left on every device.
List<Object> rummyOpponentOrder(List players, Object userId) {
  final seats = players.whereType<Object>().toSet().toList();
  final index = seats.indexOf(userId);
  if (index < 0) return seats.where((id) => id != userId).toList();
  final result = <Object>[];
  for (var offset = 1; result.length < seats.length - 1; offset++) {
    final left = seats[(index - offset) % seats.length];
    if (left != userId && !result.contains(left)) result.add(left);
    final right = seats[(index + offset) % seats.length];
    if (right != userId && !result.contains(right)) result.add(right);
  }
  return result;
}

Alignment rummyOpponentPosition(int index, int count, {bool cards = false}) =>
    tableOpponentSeat(index, count, cards: cards);

/// Renders the server's private player view. Actions are supplied by the screen;
/// this widget never deals cards, decides a win, or changes a wallet.
class MyanmarRummyTable extends StatefulWidget {
  const MyanmarRummyTable({super.key, required this.game, required this.members,
    required this.userId, required this.selectedId, required this.onSelect,
    required this.onDraw, required this.onReorder, this.seconds, this.gameFee, this.loneRate,
    this.groupStarts = const {}});

  final Map game;
  final List members;
  final Object userId;
  final String? selectedId;
  final ValueChanged<String> onSelect;
  final ValueChanged<String> onDraw;
  final void Function(String from, String to) onReorder;
  final int? seconds, gameFee, loneRate;
  final Set<String> groupStarts;

  @override
  State<MyanmarRummyTable> createState() => _MyanmarRummyTableState();
}

enum _FlightKind { drawStock, eatDiscard, discard, opponentDraw }

class _MyanmarRummyTableState extends State<MyanmarRummyTable> with SingleTickerProviderStateMixin {
  late final AnimationController _flight;
  Map? _flightCard;
  bool _hasFlight = false;
  _FlightKind _flightKind = _FlightKind.drawStock;
  Alignment _flightFrom = Alignment.center, _flightTo = Alignment.center;

  @override
  void initState() {
    super.initState();
    _flight = AnimationController(vsync: this, duration: const Duration(milliseconds: 620))
      ..addStatusListener((status) {
        if (status == AnimationStatus.completed && mounted) {
          unawaited(SoundService.instance.cardDrop());
          setState(() => _hasFlight = false);
        }
      });
  }

  void _startFlight({
    required Map? card,
    required Alignment from,
    required Alignment to,
    required _FlightKind kind,
  }) {
    unawaited(SoundService.instance.flipCard());
    setState(() {
      _flightCard = card;
      _flightFrom = from;
      _flightTo = to;
      _flightKind = kind;
      _hasFlight = true;
    });
    _flight
      ..duration = Duration(milliseconds: kind == _FlightKind.discard ? 700 : 560)
      ..forward(from: 0);
  }

  @override
  void didUpdateWidget(covariant MyanmarRummyTable oldWidget) {
    super.didUpdateWidget(oldWidget);
    final old = oldWidget.game, next = widget.game;
    if (old['id'] == null || old['id'] != next['id'] || old['revision'] == next['revision']) return;
    final oldIds = (old['myHand'] as List? ?? const []).whereType<Map>().map((card) => card['id']).toSet();
    final added = (next['myHand'] as List? ?? const []).whereType<Map>().where((card) => !oldIds.contains(card['id'])).toList();
    final opponents = rummyOpponentOrder(next['players'] as List? ?? const [], widget.userId);
    Alignment discardPosition(Object? id) {
      if (id == widget.userId) return const Alignment(0, .52);
      final index = id == null ? -1 : opponents.indexOf(id);
      return rummyOpponentPosition(index, opponents.length, cards: true);
    }
    if (added.length == 1) {
      final ate = old['hasPlayerDiscard'] == true && next['hasPlayerDiscard'] != true;
      _startFlight(
        card: added.single,
        from: ate ? discardPosition(old['lastDiscardBy']) : Alignment.center,
        to: const Alignment(0, .9),
        kind: ate ? _FlightKind.eatDiscard : _FlightKind.drawStock,
      );
    } else if (next['hasPlayerDiscard'] == true &&
        ((old['discardTop'] as Map?)?['id'] != (next['discardTop'] as Map?)?['id'] ||
            old['lastDiscardBy'] != next['lastDiscardBy'] ||
            old['lastPairDiscardBy'] != next['lastPairDiscardBy'])) {
      final owner = next['lastDiscardBy'] ?? next['lastPairDiscardBy'];
      final index = opponents.indexOf(owner);
      final pairCards = (next['seatDiscards'] as Map?)?['$owner'];
      final card = pairCards is List && pairCards.isNotEmpty
          ? pairCards.last as Map?
          : next['discardTop'] as Map?;
      _startFlight(
        card: card,
        from: owner == widget.userId ? const Alignment(0, .9)
          : index < 0 ? Alignment.center : rummyOpponentPosition(index, opponents.length),
        to: discardPosition(owner),
        kind: _FlightKind.discard,
      );
    } else {
      final oldCounts = old['handCounts'] as Map? ?? const {};
      final newCounts = next['handCounts'] as Map? ?? const {};
      final drew = opponents.where((id) => (newCounts['$id'] as num? ?? 0) == (oldCounts['$id'] as num? ?? 0) + 1).toList();
      if (drew.length == 1) {
        final eater = drew.single;
        final oldEaten = ((old['eatenCards'] as Map?)?['$eater'] as List?)?.length ?? 0;
        final newEaten = ((next['eatenCards'] as Map?)?['$eater'] as List?)?.length ?? 0;
        final discardShrunk = ((old['discardCount'] as num?)?.toInt() ?? 0) > ((next['discardCount'] as num?)?.toInt() ?? 0);
        final ate = newEaten > oldEaten ||
            (old['hasPlayerDiscard'] == true && next['hasPlayerDiscard'] != true) ||
            discardShrunk;
        final fromOwner = old['lastDiscardBy'] ?? old['lastPairDiscardBy'];
        Map? eatenCard;
        if (ate) {
          final eatenList = (next['eatenCards'] as Map?)?['$eater'];
          if (eatenList is List && eatenList.isNotEmpty) eatenCard = eatenList.last as Map?;
          eatenCard ??= old['discardTop'] as Map?;
        }
        _startFlight(
          card: eatenCard,
          from: ate ? discardPosition(fromOwner) : Alignment.center,
          to: rummyOpponentPosition(opponents.indexOf(eater), opponents.length),
          kind: ate ? _FlightKind.eatDiscard : _FlightKind.opponentDraw,
        );
      }
    }
  }

  @override
  void dispose() { _flight.dispose(); super.dispose(); }

  @override
  Widget build(BuildContext context) {
    final game = widget.game, userId = widget.userId, members = widget.members;
    final onDraw = widget.onDraw, onSelect = widget.onSelect, onReorder = widget.onReorder;
    final selectedId = widget.selectedId, groupStarts = widget.groupStarts;
    final seconds = widget.seconds, gameFee = widget.gameFee, loneRate = widget.loneRate;
    final mine = (game['myHand'] as List? ?? const []).whereType<Map>().toList();
    final waiting = game['phase'] == null || game['phase'] == 'settled';
    final memberIds = members.whereType<Map>().map((member) => member['id']).where((id) => id != null).toList();
    final players = waiting ? memberIds : (game['players'] as List? ?? memberIds);
    final opponents = rummyOpponentOrder(players, userId);
    final turn = game['turnUserId'];
    final canDraw = game['phase'] == 'turn_draw' && turn == userId;
    final canTakeDiscard = canDraw && game['canTakeDiscard'] == true;
    final opening = game['revision'] == 0;
    final showDiscard = game['hasPlayerDiscard'] == true;
    final seatDiscards = Map<String, dynamic>.from(game['seatDiscards'] as Map? ?? const {});
    final eatenBySeat = Map<String, dynamic>.from(game['eatenCards'] as Map? ?? const {});
    final discards = Map<String, dynamic>.from(game['playerDiscards'] as Map? ?? const {});
    if (showDiscard && game['discardTop'] != null && game['lastDiscardBy'] != null) {
      discards['${game['lastDiscardBy']}'] = game['discardTop'];
    }
    final counts = game['handCounts'] as Map? ?? const {};
    final indicators = game['indicators'] as Map?;
    List<Map> cardsForSeat(Object? id) {
      final raw = seatDiscards['$id'];
      if (raw is List) return raw.whereType<Map>().toList();
      final single = discards['$id'];
      return single is Map ? [single] : const [];
    }
    List<Map> eatenForSeat(Object? id) {
      final raw = eatenBySeat['$id'];
      return raw is List ? raw.whereType<Map>().toList() : const [];
    }
    return Container(
      decoration: GameTableStyle.backgroundFor(GameTableKind.rummy),
      child: Padding(padding: const EdgeInsets.fromLTRB(12, 46, 12, 8), child: LayoutBuilder(
        builder: (context, constraints) {
          final cardHeight = math.min(constraints.maxHeight * .30,
            constraints.maxWidth * .74 / 13 / .69).clamp(48.0, 94.0).toDouble();
          final pileHeight = (constraints.maxHeight * .23).clamp(48.0, 70.0).toDouble();
          final cardWidth = cardHeight * .72 + 3;
          final gaps = mine.where((card) => groupStarts.contains(card['id'])).length * 12.0;
          final handWidth = math.max(constraints.maxWidth, mine.length * cardWidth + gaps);
          final start = (handWidth - mine.length * cardWidth - gaps) / 2;
          return Stack(children: [
            Positioned.fill(left: constraints.maxWidth * .12, right: constraints.maxWidth * .12,
              top: 5, bottom: cardHeight * .62,
              child: Container(decoration: GameTableStyle.felt(GameTableKind.rummy, constraints.maxWidth * .68, constraints.maxHeight * .64),
                child: Padding(padding: const EdgeInsets.fromLTRB(12, 9, 12, 8),
                child: Column(mainAxisAlignment: MainAxisAlignment.center, mainAxisSize: MainAxisSize.min, children: [
                  Wrap(alignment: WrapAlignment.center, spacing: 6, children: [
                    const _Chip('♠  ပိုကာ • ၁၃ ချပ်  ♥'),
                    if (gameFee != null) _Chip('ဂိမ်းကြေး ${shanPointLabel(gameFee)}'),
                    if (loneRate != null) _Chip('လုံးဖဲ ${shanPointLabel(loneRate)}'),
                    if (seconds != null) _Chip('${turn == userId ? 'သင့်အလှည့်' : 'အချိန်'} ${seconds}s'),
                  ]),
                  const SizedBox(height: 6),
                  if (indicators != null) Row(mainAxisAlignment: MainAxisAlignment.center, children: [
                    _Indicator(label: 'အထက်ဖဲ', card: indicators['upper'] as Map?, height: pileHeight * .48,
                      onTap: opening && canTakeDiscard && game['discardTop'] != null ? () => onDraw('discard') : null),
                    const SizedBox(width: 10),
                    _Indicator(label: 'အောက်ဖဲ', card: indicators['lower'] as Map?, height: pileHeight * .48),
                  ]),
                  const SizedBox(height: 5),
                  if (game['phase'] == null)
                    const Text('ပွဲစရန် စောင့်နေသည်', style: TextStyle(color: Colors.white70))
                  else ...[
                  Container(
                    width: math.min(230.0, constraints.maxWidth * .46).toDouble(),
                    padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
                    decoration: BoxDecoration(color: const Color(0x66112146), borderRadius: BorderRadius.circular(16),
                      border: Border.all(color: const Color(0x66b4c8eb))),
                    child: Row(mainAxisAlignment: MainAxisAlignment.spaceEvenly, children: [
                      _Pile(label: 'ဖဲအုပ် ${game['stockCount'] ?? 0}', card: null, enabled: canDraw &&
                        (game['stockCount'] as num? ?? 0) > 0,
                        onTap: () => onDraw('stock'), height: pileHeight),
                    ]),
                  ),
                  Text(opening ? 'ပွဲစသူသည် အထက်ဖဲကို နှိပ်၍ ယူနိုင်သည်' : 'ကိုယ့်အလှည့်တွင် နောက်ဆုံးပစ်ဖဲကို နှိပ်၍ စားနိုင်သည်',
                    textAlign: TextAlign.center, style: TextStyle(color: Colors.white70, fontSize: 9)),
                  ],
                ])),
              )),
            if (game['phase'] != null)
              Align(alignment: const Alignment(0, -.98), child: IgnorePointer(child: Container(
                width: 36, height: 36, decoration: BoxDecoration(shape: BoxShape.circle,
                  border: Border.all(color: const Color(0xffffd783), width: 2),
                  boxShadow: const [BoxShadow(color: Colors.black54, blurRadius: 8)]),
                child: ClipOval(child: gameAsset('assets/shan/dealer.png', fit: BoxFit.cover))))),
            for (var i = 0; i < opponents.length && i < 4; i++)
              Align(alignment: rummyOpponentPosition(i, opponents.length), child: _Seat(
                userId: opponents[i],
                name: shanPlayerName(members, opponents[i], userId: userId),
                points: shanPlayerPoints(members, opponents[i]),
                count: (counts['${opponents[i]}'] as num?)?.toInt(),
                active: turn == opponents[i],
                discarded: cardsForSeat(opponents[i]),
                eaten: eatenForSeat(opponents[i]),
                canTakeDiscard: canTakeDiscard &&
                    '${game['lastDiscardBy']}' == '${opponents[i]}',
                onTakeDiscard: () => onDraw('discard'),
              )),
            Align(
              alignment: const Alignment(0, .42),
              child: Column(mainAxisSize: MainAxisSize.min, children: [
                if (players.contains(userId))
                  _PointsChip(points: shanPlayerPoints(members, userId) ?? 0),
                _SeatExtras(
                  discarded: cardsForSeat(userId),
                  eaten: eatenForSeat(userId),
                  canTakeDiscard: canTakeDiscard && '${game['lastDiscardBy']}' == '$userId',
                  onTakeDiscard: () => onDraw('discard'),
                  compact: true,
                ),
              ]),
            ),
            if (waiting && players.contains(userId))
              Align(alignment: Alignment.bottomCenter, child: _Seat(
                userId: userId,
                name: shanPlayerName(members, userId, userId: userId),
                points: shanPlayerPoints(members, userId),
                count: null, active: false)),
            if (showDiscard && cardsForSeat(game['lastDiscardBy'] ?? game['lastPairDiscardBy']).isEmpty &&
                discards.isEmpty && game['discardTop'] != null)
              Align(alignment: const Alignment(.58, .45), child: _Pile(label: 'ပစ်ဖဲ',
                card: game['discardTop'] as Map?, enabled: canTakeDiscard,
                onTap: () => onDraw('discard'), height: pileHeight)),
            Align(alignment: Alignment.bottomCenter, child: SizedBox(width: constraints.maxWidth, height: cardHeight + 14,
              child: SingleChildScrollView(scrollDirection: Axis.horizontal, child: SizedBox(width: handWidth, height: cardHeight + 14,
                child: Stack(clipBehavior: Clip.none, children: [
                  for (var i = 0; i < mine.length; i++)
                    AnimatedPositioned(key: ValueKey('hand-position-${mine[i]['id']}'), duration: const Duration(milliseconds: 260),
                      curve: Curves.easeInOutCubic, bottom: 0,
                      left: start + i * cardWidth + mine.take(i + 1).where((card) => groupStarts.contains(card['id'])).length * 12,
                      child: _DraggableCard(card: mine[i], height: cardHeight,
                        selected: mine[i]['id'] == selectedId, onSelect: onSelect, onReorder: onReorder)),
                ]))))),
            if (_hasFlight) IgnorePointer(child: AnimatedBuilder(
              key: const ValueKey('card-flight'),
              animation: _flight,
              builder: (context, child) {
                if (!_flight.isAnimating && _flight.value == 0) return const SizedBox.shrink();
                final raw = _flight.value;
                final t = Curves.easeInOutCubic.transform(raw.clamp(0.0, 1.0));
                final base = Alignment.lerp(_flightFrom, _flightTo, t)!;
                // Arc over the felt so draw / eat / discard read as a throw, not a slide.
                final lift = math.sin(math.pi * t) * (_flightKind == _FlightKind.discard ? .22 : .16);
                final point = Alignment(base.x, (base.y - lift).clamp(-1.15, 1.15));
                final spin = (_flightKind == _FlightKind.discard ? .55 : .28) * (1 - t) *
                    (_flightFrom.x <= _flightTo.x ? 1 : -1);
                final land = _flightKind == _FlightKind.discard
                    ? 1 + .12 * math.sin(math.pi * ((raw - .72) / .28).clamp(0.0, 1.0))
                    : .88 + .12 * t;
                final fade = raw < .9 ? 1.0 : (1 - raw) / .1;
                return Align(
                  alignment: point,
                  child: Transform.rotate(
                    angle: spin,
                    child: Transform.scale(
                      scale: land,
                      child: Opacity(opacity: fade.clamp(0.0, 1.0), child: child),
                    ),
                  ),
                );
              },
              child: _Card(
                card: _flightKind == _FlightKind.opponentDraw && _flightCard == null ? null : _flightCard,
                height: pileHeight * (_flightKind == _FlightKind.eatDiscard ? 1.08 : 1),
              ),
            )),
          ]);
        },
      )),
    );
  }
}

class _Indicator extends StatelessWidget {
  const _Indicator({required this.label, required this.card, required this.height, this.onTap});
  final String label;
  final Map? card;
  final double height;
  final VoidCallback? onTap;
  @override
  Widget build(BuildContext context) => Padding(padding: const EdgeInsets.symmetric(horizontal: 3), child: Row(mainAxisSize: MainAxisSize.min, children: [
    Text(label, style: const TextStyle(color: Color(0xffffdc91), fontSize: 10, fontWeight: FontWeight.bold)),
    const SizedBox(width: 4), InkWell(key: ValueKey('indicator-$label'), onTap: onTap, child: _Card(card: card, height: height)),
  ]));
}

class _Chip extends StatelessWidget {
  const _Chip(this.text);
  final String text;
  @override
  Widget build(BuildContext context) => Container(padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
    decoration: BoxDecoration(color: const Color(0xcc0d2420), borderRadius: BorderRadius.circular(10), border: Border.all(color: const Color(0x66ffdc91))),
    child: Text(text, style: const TextStyle(color: Color(0xffffdc91), fontSize: 11, fontWeight: FontWeight.bold)));
}

class _PointsChip extends StatelessWidget {
  const _PointsChip({required this.points});
  final int points;

  @override
  Widget build(BuildContext context) => Container(
    margin: const EdgeInsets.only(top: 2, bottom: 2),
    padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 1),
    decoration: BoxDecoration(
      color: const Color(0xdd071d35),
      borderRadius: BorderRadius.circular(10),
      border: Border.all(color: const Color(0x88ffdc91)),
    ),
    child: Text(
      '${shanPointLabel(points)} pt',
      style: const TextStyle(color: Color(0xffffdc91), fontSize: 9, fontWeight: FontWeight.w800),
    ),
  );
}

class _Seat extends StatelessWidget {
  const _Seat({
    required this.name,
    required this.count,
    required this.active,
    this.userId,
    this.points,
    this.discarded = const [],
    this.eaten = const [],
    this.canTakeDiscard = false,
    this.onTakeDiscard,
  });
  final Object? userId;
  final String name;
  final int? points;
  final int? count;
  final bool active;
  final List<Map> discarded;
  final List<Map> eaten;
  final bool canTakeDiscard;
  final VoidCallback? onTakeDiscard;

  @override
  Widget build(BuildContext context) => SizedBox(
    width: 110,
    child: Column(mainAxisSize: MainAxisSize.min, children: [
      if (count != null && count! > 0)
        SizedBox(width: 42, height: 23, child: Stack(alignment: Alignment.center, children: [
          Positioned(left: 5, child: Transform.rotate(angle: -.18, child: const PlayingCardView(card: null, height: 23))),
          Positioned(right: 5, child: Transform.rotate(angle: .18, child: const PlayingCardView(card: null, height: 23))),
        ])),
      AnimatedContainer(
        duration: const Duration(milliseconds: 240),
        padding: const EdgeInsets.all(2),
        decoration: BoxDecoration(
          shape: BoxShape.circle,
          gradient: LinearGradient(colors: active
              ? [const Color(0xffffebaa), const Color(0xffe4a32c)]
              : [const Color(0xffd0bb90), const Color(0xff806344)]),
          boxShadow: [if (active) const BoxShadow(color: Color(0xaaffc440), blurRadius: 13, spreadRadius: 2)],
        ),
        child: PlayerAvatar(userId: userId, radius: 16, backgroundColor: const Color(0xff192c4c)),
      ),
      Container(
        padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 1),
        decoration: BoxDecoration(color: const Color(0xdd101b31), borderRadius: BorderRadius.circular(8)),
        child: Text(name, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(color: Colors.white, fontSize: 10)),
      ),
      _PointsChip(points: points ?? 0),
      if (count != null) Text('$count ချပ်', style: const TextStyle(color: Color(0xffffdfa5), fontSize: 10)),
      _SeatExtras(
        discarded: discarded,
        eaten: eaten,
        canTakeDiscard: canTakeDiscard,
        onTakeDiscard: onTakeDiscard,
      ),
    ]),
  );
}

class _SeatExtras extends StatelessWidget {
  const _SeatExtras({
    required this.discarded,
    required this.eaten,
    this.canTakeDiscard = false,
    this.onTakeDiscard,
    this.compact = false,
  });

  final List<Map> discarded;
  final List<Map> eaten;
  final bool canTakeDiscard;
  final VoidCallback? onTakeDiscard;
  final bool compact;

  @override
  Widget build(BuildContext context) {
    if (discarded.isEmpty && eaten.isEmpty) return const SizedBox.shrink();
    final cardH = compact ? 34.0 : 30.0;
    return Padding(
      padding: const EdgeInsets.only(top: 4),
      child: Column(mainAxisSize: MainAxisSize.min, children: [
        if (discarded.isNotEmpty) ...[
          Text('ပစ်ဖဲ', style: TextStyle(color: canTakeDiscard ? const Color(0xffffdc91) : Colors.white70, fontSize: 9)),
          const SizedBox(height: 2),
          GestureDetector(
            onTap: canTakeDiscard ? onTakeDiscard : null,
            child: Row(mainAxisSize: MainAxisSize.min, children: [
              for (var i = 0; i < discarded.length && i < 2; i++)
                Padding(
                  padding: EdgeInsets.only(left: i == 0 ? 0 : 3),
                  child: PlayingCardView(card: discarded[i], height: cardH, rummyJokerArtwork: true),
                ),
            ]),
          ),
        ],
        if (eaten.isNotEmpty) ...[
          const SizedBox(height: 3),
          const Text('စားဖဲ', style: TextStyle(color: Color(0xff9de7c2), fontSize: 9)),
          const SizedBox(height: 2),
          Wrap(
            spacing: 2,
            runSpacing: 2,
            alignment: WrapAlignment.center,
            children: [
              for (final card in eaten.take(6))
                PlayingCardView(card: card, height: cardH * .85, rummyJokerArtwork: true),
            ],
          ),
        ],
      ]),
    );
  }
}

class _Pile extends StatelessWidget {
  const _Pile({required this.label, required this.card, required this.enabled, required this.onTap, required this.height, this.keyId});
  final String label;
  final String? keyId;
  final Map? card;
  final bool enabled;
  final VoidCallback onTap;
  final double height;
  @override
  Widget build(BuildContext context) => Column(mainAxisSize: MainAxisSize.min, children: [
    InkWell(key: ValueKey('pile-${keyId ?? label}'), onTap: enabled ? onTap : null, child: _Card(card: card, height: height)),
    Text(label, style: TextStyle(color: enabled ? const Color(0xffffdc91) : Colors.white70, fontSize: 10)),
  ]);
}

class _DraggableCard extends StatelessWidget {
  const _DraggableCard({required this.card, required this.height, required this.selected, required this.onSelect, required this.onReorder});
  final Map card;
  final double height;
  final bool selected;
  final ValueChanged<String> onSelect;
  final void Function(String, String) onReorder;
  @override
  Widget build(BuildContext context) {
    final id = card['id'] as String;
    final tile = AnimatedPadding(duration: const Duration(milliseconds: 180), curve: Curves.easeOut,
      padding: EdgeInsets.only(right: 3, bottom: selected ? 10 : 0), child: _Card(card: card, height: height));
    return DragTarget<String>(onWillAcceptWithDetails: (details) => details.data != id,
      onAcceptWithDetails: (details) => onReorder(details.data, id), builder: (context, candidates, rejects) =>
        Draggable<String>(data: id, feedback: Material(color: Colors.transparent, child: tile),
          childWhenDragging: Opacity(opacity: .35, child: tile),
          child: GestureDetector(key: ValueKey('card-$id'), onTap: () => onSelect(id), child: tile)));
  }
}

class _Card extends StatelessWidget {
  const _Card({required this.card, required this.height});
  final Map? card;
  final double height;
  @override
  Widget build(BuildContext context) => PlayingCardView(card: card, height: height, rummyJokerArtwork: true);
}
