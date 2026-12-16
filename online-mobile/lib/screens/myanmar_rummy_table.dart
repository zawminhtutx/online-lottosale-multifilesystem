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
  final n = seats.length;
  for (var offset = 1; result.length < n - 1; offset++) {
    // Dart `%` keeps the sign of the dividend, so a left-hand seat must wrap positively.
    final left = seats[(index - offset + n * offset) % n];
    if (left != userId && !result.contains(left)) result.add(left);
    final right = seats[(index + offset) % n];
    if (right != userId && !result.contains(right)) result.add(right);
  }
  return result;
}

Alignment rummyOpponentPosition(int index, int count, {bool cards = false}) =>
    tableOpponentSeat(index, count, cards: cards);

/// ပစ်ဖဲတန်း sits on the open felt, inside the avatar and points chips.
/// The viewer's row is above the points chip and clear of the arranged hand.
Alignment rummyDiscardFan(Object? id, Object userId, List opponents) {
  if ('$id' == '$userId') return const Alignment(0, .16);
  final index = opponents.indexOf(id);
  if (index < 0) return Alignment.center;
  final seat = rummyOpponentPosition(index, opponents.length);
  return Alignment(seat.x * .40, seat.y * .22);
}

/// Renders the server's private player view. Actions are supplied by the screen;
/// this widget never deals cards, decides a win, or changes a wallet.
class MyanmarRummyTable extends StatefulWidget {
  const MyanmarRummyTable({
    super.key,
    required this.game,
    required this.members,
    required this.userId,
    required this.selectedId,
    required this.onSelect,
    required this.onDraw,
    required this.onReorder,
    this.seconds,
    this.gameFee,
    this.loneRate,
    this.groupStarts = const {},
    this.leaving = const [],
    this.outgoingFrom = const Alignment(0, .92),
  });

  final Map game;
  final List members;
  final Object userId;
  final String? selectedId;
  final ValueChanged<String> onSelect;
  final ValueChanged<String> onDraw;
  final void Function(String from, String to) onReorder;
  final int? seconds, gameFee, loneRate;
  final Set<String> groupStarts;

  /// Cards the player just threw. They leave the arranged hand immediately
  /// and fly to the discard fan without waiting for the server.
  final List<Map> leaving;
  final Alignment outgoingFrom;

  @override
  State<MyanmarRummyTable> createState() => _MyanmarRummyTableState();
}

enum _FlightKind { drawStock, eatDiscard, discard, opponentDraw }

class _MyanmarRummyTableState extends State<MyanmarRummyTable>
    with SingleTickerProviderStateMixin {
  late final AnimationController _flight;
  Map? _flightCard;
  bool _hasFlight = false;
  _FlightKind _flightKind = _FlightKind.drawStock;
  Alignment _flightFrom = Alignment.center, _flightTo = Alignment.center;

  /// Card id kept off the felt until the flight lands, so it is not in the hand
  /// and on the pile at the same time.
  String? _hiddenCardId;

  /// Opponent whose hand count waits until their draw arrives.
  Object? _arriveSeat;

  /// Local throw already in the air, so the later server snapshot does not
  /// send the same card back through the hand.
  String? _localThrowId;

  @override
  void initState() {
    super.initState();
    _flight =
        AnimationController(
          vsync: this,
          duration: const Duration(milliseconds: 620),
        )..addStatusListener((status) {
          if (status == AnimationStatus.completed && mounted) {
            unawaited(SoundService.instance.cardDrop());
            setState(() {
              _hasFlight = false;
              _hiddenCardId = null;
              _arriveSeat = null;
            });
          }
        });
  }

  void _startFlight({
    required Map? card,
    required Alignment from,
    required Alignment to,
    required _FlightKind kind,
    Object? arriveSeat,
  }) {
    unawaited(SoundService.instance.flipCard());
    setState(() {
      _flightCard = card;
      _flightFrom = from;
      _flightTo = to;
      _flightKind = kind;
      _hasFlight = true;
      _hiddenCardId = card == null ? null : '${card['id']}';
      _arriveSeat = arriveSeat;
    });
    _flight
      ..duration = Duration(
        milliseconds: kind == _FlightKind.discard ? 320 : 480,
      )
      ..forward(from: 0);
  }

  @override
  void didUpdateWidget(covariant MyanmarRummyTable oldWidget) {
    super.didUpdateWidget(oldWidget);
    final old = oldWidget.game, next = widget.game;
    final opponents = rummyOpponentOrder(
      (next['players'] as List?) ?? (old['players'] as List?) ?? const [],
      widget.userId,
    );
    if (widget.leaving.isNotEmpty && oldWidget.leaving.isEmpty) {
      final card = widget.leaving.last;
      _localThrowId = '${card['id']}';
      _startFlight(
        card: card,
        from: widget.outgoingFrom,
        to: rummyDiscardFan(widget.userId, widget.userId, opponents),
        kind: _FlightKind.discard,
      );
    } else if (widget.leaving.isEmpty && !_flight.isAnimating) {
      _localThrowId = null;
    }
    if (old['id'] == null ||
        old['id'] != next['id'] ||
        old['revision'] == next['revision'])
      return;
    final oldIds = (old['myHand'] as List? ?? const [])
        .whereType<Map>()
        .map((card) => card['id'])
        .toSet();
    final added = (next['myHand'] as List? ?? const [])
        .whereType<Map>()
        .where((card) => !oldIds.contains(card['id']))
        .toList();
    Alignment discardPosition(Object? id) =>
        rummyDiscardFan(id, widget.userId, opponents);
    if (added.length == 1) {
      final ate =
          old['hasPlayerDiscard'] == true && next['hasPlayerDiscard'] != true;
      _startFlight(
        card: added.single,
        from: ate ? discardPosition(old['lastDiscardBy']) : Alignment.center,
        to: const Alignment(0, .9),
        kind: ate ? _FlightKind.eatDiscard : _FlightKind.drawStock,
      );
    } else if (next['hasPlayerDiscard'] == true &&
        ((old['discardTop'] as Map?)?['id'] !=
                (next['discardTop'] as Map?)?['id'] ||
            old['lastDiscardBy'] != next['lastDiscardBy'] ||
            old['lastPairDiscardBy'] != next['lastPairDiscardBy'])) {
      final owner = next['lastDiscardBy'] ?? next['lastPairDiscardBy'];
      final index = opponents.indexOf(owner);
      final pairCards = (next['seatDiscards'] as Map?)?['$owner'];
      final card = pairCards is List && pairCards.isNotEmpty
          ? pairCards.last as Map?
          : next['discardTop'] as Map?;
      final throwId = '${card?['id']}';
      if (_localThrowId != null && _localThrowId == throwId) return;
      _startFlight(
        card: card,
        from: owner == widget.userId
            ? widget.outgoingFrom
            : index < 0
            ? Alignment.center
            : rummyOpponentPosition(index, opponents.length),
        to: discardPosition(owner),
        kind: _FlightKind.discard,
      );
    } else {
      final oldCounts = old['handCounts'] as Map? ?? const {};
      final newCounts = next['handCounts'] as Map? ?? const {};
      final drew = opponents
          .where(
            (id) =>
                (newCounts['$id'] as num? ?? 0) ==
                (oldCounts['$id'] as num? ?? 0) + 1,
          )
          .toList();
      if (drew.length == 1) {
        final eater = drew.single;
        final oldEaten =
            ((old['eatenCards'] as Map?)?['$eater'] as List?)?.length ?? 0;
        final newEaten =
            ((next['eatenCards'] as Map?)?['$eater'] as List?)?.length ?? 0;
        final discardShrunk =
            ((old['discardCount'] as num?)?.toInt() ?? 0) >
            ((next['discardCount'] as num?)?.toInt() ?? 0);
        final ate =
            newEaten > oldEaten ||
            (old['hasPlayerDiscard'] == true &&
                next['hasPlayerDiscard'] != true) ||
            discardShrunk;
        final fromOwner = old['lastDiscardBy'] ?? old['lastPairDiscardBy'];
        Map? eatenCard;
        if (ate) {
          final eatenList = (next['eatenCards'] as Map?)?['$eater'];
          if (eatenList is List && eatenList.isNotEmpty)
            eatenCard = eatenList.last as Map?;
          eatenCard ??= old['discardTop'] as Map?;
        }
        _startFlight(
          card: eatenCard,
          from: ate ? discardPosition(fromOwner) : Alignment.center,
          to: rummyOpponentPosition(opponents.indexOf(eater), opponents.length),
          kind: ate ? _FlightKind.eatDiscard : _FlightKind.opponentDraw,
          arriveSeat: eater,
        );
      }
    }
  }

  @override
  void dispose() {
    _flight.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final game = widget.game, userId = widget.userId, members = widget.members;
    final onDraw = widget.onDraw,
        onSelect = widget.onSelect,
        onReorder = widget.onReorder;
    final selectedId = widget.selectedId, groupStarts = widget.groupStarts;
    final seconds = widget.seconds;
    final leavingIds = {for (final card in widget.leaving) '${card['id']}'};
    bool concealed(Map? card) =>
        card != null &&
        _hasFlight &&
        ('${card['id']}' == _hiddenCardId ||
            leavingIds.contains('${card['id']}'));
    final mine = (game['myHand'] as List? ?? const [])
        .whereType<Map>()
        .where(
          (card) => !leavingIds.contains('${card['id']}') && !concealed(card),
        )
        .toList();
    final waiting = game['phase'] == null || game['phase'] == 'settled';
    final memberIds = members
        .whereType<Map>()
        .map((member) => member['id'])
        .where((id) => id != null)
        .toList();
    final players = waiting
        ? memberIds
        : (game['players'] as List? ?? memberIds);
    final opponents = rummyOpponentOrder(players, userId);
    final turn = game['turnUserId'];
    final canDraw = game['phase'] == 'turn_draw' && turn == userId;
    final canTakeDiscard = canDraw && game['canTakeDiscard'] == true;
    final opening = game['revision'] == 0;
    final showDiscard = game['hasPlayerDiscard'] == true;
    final seatDiscards = Map<String, dynamic>.from(
      game['seatDiscards'] as Map? ?? const {},
    );
    final eatenBySeat = Map<String, dynamic>.from(
      game['eatenCards'] as Map? ?? const {},
    );
    final discards = Map<String, dynamic>.from(
      game['playerDiscards'] as Map? ?? const {},
    );
    if (showDiscard &&
        game['discardTop'] != null &&
        game['lastDiscardBy'] != null) {
      discards['${game['lastDiscardBy']}'] = game['discardTop'];
    }
    final counts = game['handCounts'] as Map? ?? const {};
    final indicators = game['indicators'] as Map?;
    List<Map> cardsForSeat(Object? id) {
      final events = game['discardEvents'];
      final trackEvents = events is List;
      bool thrown(Map card) {
        if (!trackEvents) return true;
        return events.whereType<Map>().any(
          (event) =>
              '${event['userId']}' == '$id' &&
              '${(event['card'] as Map?)?['id']}' == '${card['id']}',
        );
      }

      final raw = seatDiscards['$id'];
      final cards = <Map>[];
      if (raw is List) {
        cards.addAll(raw.whereType<Map>().where(thrown));
      } else {
        final single = discards['$id'];
        if (single is Map && thrown(single)) cards.add(single);
      }
      if ('$id' == '$userId') {
        for (final card in widget.leaving) {
          if (!cards.any((held) => '${held['id']}' == '${card['id']}'))
            cards.add(card);
        }
      }
      return cards.where((card) => !concealed(card)).toList();
    }

    List<Map> eatenForSeat(Object? id) {
      final raw = eatenBySeat['$id'];
      return raw is List
          ? raw.whereType<Map>().where((card) => !concealed(card)).toList()
          : const [];
    }

    return Container(
      decoration: GameTableStyle.backgroundFor(GameTableKind.rummy),
      child: Padding(
        padding: const EdgeInsets.fromLTRB(12, 46, 12, 8),
        child: LayoutBuilder(
          builder: (context, constraints) {
            final cardHeight = math
                .min(
                  constraints.maxHeight * .30,
                  constraints.maxWidth * .74 / 13 / .69,
                )
                .clamp(48.0, 94.0)
                .toDouble();
            // Stock / indicators / discard share one size so the deck matches open cards.
            final boardCardH = (constraints.maxHeight * .22)
                .clamp(46.0, 72.0)
                .toDouble();
            // Tight overlap so a 13-card hand reads as one row, the way the table does.
            final faceWidth = cardHeight * .72;
            // Keep each card's center uncovered so a tap still selects that card.
            final step = faceWidth * .64;
            final gaps =
                mine.where((card) => groupStarts.contains(card['id'])).length *
                12.0;
            final span = mine.isEmpty
                ? 0.0
                : faceWidth + math.max(0, mine.length - 1) * step + gaps;
            final handWidth = math.max(constraints.maxWidth, span);
            final start = (handWidth - span) / 2;
            return Stack(
              children: [
                Positioned.fill(
                  left: constraints.maxWidth * .10,
                  right: constraints.maxWidth * .10,
                  top: 2,
                  bottom: cardHeight * .55,
                  child: Container(
                    decoration: GameTableStyle.felt(
                      GameTableKind.rummy,
                      constraints.maxWidth * .72,
                      constraints.maxHeight * .70,
                    ),
                    child: Padding(
                      padding: const EdgeInsets.fromLTRB(10, 6, 10, 6),
                      child: Column(
                        mainAxisAlignment: MainAxisAlignment.center,
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          if (seconds != null)
                            Padding(
                              padding: const EdgeInsets.only(bottom: 6),
                              child: _Chip(
                                '${turn == userId ? 'သင့်အလှည့်' : 'အချိန်'} ${seconds}s',
                              ),
                            ),
                          if (game['phase'] == null)
                            const Text(
                              'ပွဲစရန် စောင့်နေသည်',
                              style: TextStyle(color: Colors.white70),
                            )
                          else ...[
                            Row(
                              mainAxisAlignment: MainAxisAlignment.center,
                              crossAxisAlignment: CrossAxisAlignment.end,
                              children: [
                                if (indicators != null) ...[
                                  _Indicator(
                                    label: 'အထက်ဖဲ',
                                    card: indicators['upper'] as Map?,
                                    height: boardCardH,
                                    onTap:
                                        opening &&
                                            canTakeDiscard &&
                                            game['discardTop'] != null
                                        ? () => onDraw('discard')
                                        : null,
                                  ),
                                  const SizedBox(width: 8),
                                ],
                                _Pile(
                                  label: '',
                                  keyId: 'ဖဲအုပ် ${game['stockCount'] ?? 0}',
                                  card: null,
                                  enabled:
                                      canDraw &&
                                      (game['stockCount'] as num? ?? 0) > 0,
                                  onTap: () => onDraw('stock'),
                                  height: boardCardH,
                                  badge: '${game['stockCount'] ?? 0}',
                                ),
                                if (showDiscard) ...[
                                  const SizedBox(width: 6),
                                  _Pile(
                                    label: '',
                                    card: !concealed(game['discardTop'] as Map?)
                                        ? game['discardTop'] as Map?
                                        : null,
                                    enabled:
                                        canTakeDiscard &&
                                        game['discardTop'] != null,
                                    onTap: () => onDraw('discard'),
                                    height: boardCardH,
                                    keyId: 'live-discard',
                                  ),
                                ],
                                if (indicators != null) ...[
                                  const SizedBox(width: 8),
                                  _Indicator(
                                    label: 'အောက်ဖဲ',
                                    card: indicators['lower'] as Map?,
                                    height: boardCardH,
                                  ),
                                ],
                              ],
                            ),
                          ],
                        ],
                      ),
                    ),
                  ),
                ),
                if (game['phase'] != null)
                  Align(
                    alignment: const Alignment(0, -.98),
                    child: IgnorePointer(
                      child: Container(
                        width: 36,
                        height: 36,
                        decoration: BoxDecoration(
                          shape: BoxShape.circle,
                          border: Border.all(
                            color: const Color(0xffffd783),
                            width: 2,
                          ),
                          boxShadow: const [
                            BoxShadow(color: Colors.black54, blurRadius: 8),
                          ],
                        ),
                        child: ClipOval(
                          child: gameAsset(
                            'assets/shan/dealer.png',
                            fit: BoxFit.cover,
                          ),
                        ),
                      ),
                    ),
                  ),
                for (var i = 0; i < opponents.length && i < 4; i++)
                  Align(
                    alignment: rummyOpponentPosition(i, opponents.length),
                    child: _Seat(
                      userId: opponents[i],
                      name: shanPlayerName(
                        members,
                        opponents[i],
                        userId: userId,
                      ),
                      points: shanPlayerPoints(members, opponents[i]),
                      count: () {
                        final count = (counts['${opponents[i]}'] as num?)
                            ?.toInt();
                        if (_hasFlight &&
                            _arriveSeat == opponents[i] &&
                            count != null &&
                            count > 0)
                          return count - 1;
                        return count;
                      }(),
                      active: turn == opponents[i],
                    ),
                  ),
                Align(
                  alignment: const Alignment(.86, .20),
                  child: players.contains(userId)
                      ? _PointsChip(
                          points: shanPlayerPoints(members, userId) ?? 0,
                        )
                      : const SizedBox.shrink(),
                ),
                for (final id in players.whereType<Object>())
                  if (cardsForSeat(id).isNotEmpty ||
                      eatenForSeat(id).isNotEmpty)
                    Align(
                      alignment: rummyDiscardFan(id, userId, opponents),
                      child: _DiscardFan(
                        discarded: cardsForSeat(id),
                        eaten: eatenForSeat(id),
                        height: boardCardH * .72,
                        take:
                            canTakeDiscard &&
                            '${game['lastDiscardBy']}' == '$id',
                        onTake: () => onDraw('discard'),
                        ownerKey: 'discard-owner-$id',
                      ),
                    ),
                if (waiting && players.contains(userId))
                  Align(
                    alignment: Alignment.bottomCenter,
                    child: _Seat(
                      userId: userId,
                      name: shanPlayerName(members, userId, userId: userId),
                      points: shanPlayerPoints(members, userId),
                      count: null,
                      active: false,
                    ),
                  ),
                Align(
                  alignment: Alignment.bottomCenter,
                  child: SizedBox(
                    width: constraints.maxWidth,
                    height: cardHeight + 34,
                    child: SingleChildScrollView(
                      scrollDirection: Axis.horizontal,
                      child: SizedBox(
                        width: handWidth,
                        height: cardHeight + 34,
                        child: Stack(
                          clipBehavior: Clip.none,
                          children: [
                            for (var i = 0; i < mine.length; i++)
                              AnimatedPositioned(
                                key: ValueKey('hand-position-${mine[i]['id']}'),
                                duration: const Duration(milliseconds: 260),
                                curve: Curves.easeInOutCubic,
                                bottom: 0,
                                left:
                                    start +
                                    i * step +
                                    mine
                                            .take(i + 1)
                                            .where(
                                              (card) => groupStarts.contains(
                                                card['id'],
                                              ),
                                            )
                                            .length *
                                        12,
                                child: _DraggableCard(
                                  card: mine[i],
                                  height: cardHeight,
                                  selected: mine[i]['id'] == selectedId,
                                  onSelect: onSelect,
                                  onReorder: onReorder,
                                ),
                              ),
                          ],
                        ),
                      ),
                    ),
                  ),
                ),
                if (_hasFlight)
                  IgnorePointer(
                    child: AnimatedBuilder(
                      key: const ValueKey('card-flight'),
                      animation: _flight,
                      builder: (context, child) {
                        if (!_flight.isAnimating && _flight.value == 0)
                          return const SizedBox.shrink();
                        final raw = _flight.value;
                        final t = Curves.easeInOutCubic.transform(
                          raw.clamp(0.0, 1.0),
                        );
                        final base = Alignment.lerp(_flightFrom, _flightTo, t)!;
                        // Arc over the felt so draw / eat / discard read as a throw, not a slide.
                        final lift =
                            math.sin(math.pi * t) *
                            (_flightKind == _FlightKind.discard ? .22 : .16);
                        final point = Alignment(
                          base.x,
                          (base.y - lift).clamp(-1.15, 1.15),
                        );
                        final spin =
                            (_flightKind == _FlightKind.discard ? .55 : .28) *
                            (1 - t) *
                            (_flightFrom.x <= _flightTo.x ? 1 : -1);
                        final land = _flightKind == _FlightKind.discard
                            ? 1 +
                                  .12 *
                                      math.sin(
                                        math.pi *
                                            ((raw - .72) / .28).clamp(0.0, 1.0),
                                      )
                            : .88 + .12 * t;
                        final reveal =
                            _flightKind == _FlightKind.drawStock ||
                            _flightKind == _FlightKind.eatDiscard;
                        final flip = reveal
                            ? ((t - .58) / .42).clamp(0.0, 1.0)
                            : 1.0;
                        final showFace =
                            _flightKind != _FlightKind.opponentDraw &&
                            (!reveal || flip >= .5);
                        final scaleX = reveal
                            ? ((flip - .5).abs() * 2).clamp(0.06, 1.0)
                            : 1.0;
                        return Align(
                          alignment: point,
                          child: Transform.rotate(
                            angle: spin,
                            child: Transform.scale(
                              scale: land,
                              child: Transform(
                                alignment: Alignment.center,
                                transform: Matrix4.diagonal3Values(
                                  scaleX,
                                  1,
                                  1,
                                ),
                                child: _Card(
                                  card: showFace ? _flightCard : null,
                                  height:
                                      boardCardH *
                                      (_flightKind == _FlightKind.eatDiscard
                                          ? 1.08
                                          : 1),
                                ),
                              ),
                            ),
                          ),
                        );
                      },
                    ),
                  ),
              ],
            );
          },
        ),
      ),
    );
  }
}

class _Indicator extends StatelessWidget {
  const _Indicator({
    required this.label,
    required this.card,
    required this.height,
    this.onTap,
  });
  final String label;
  final Map? card;
  final double height;
  final VoidCallback? onTap;
  @override
  Widget build(BuildContext context) => Column(
    mainAxisSize: MainAxisSize.min,
    children: [
      InkWell(
        key: ValueKey('indicator-$label'),
        onTap: onTap,
        child: _Card(card: card, height: height),
      ),
      const SizedBox(height: 2),
      Text(
        label,
        style: const TextStyle(
          color: Color(0xffffdc91),
          fontSize: 10,
          fontWeight: FontWeight.bold,
        ),
      ),
    ],
  );
}

class _Chip extends StatelessWidget {
  const _Chip(this.text);
  final String text;
  @override
  Widget build(BuildContext context) => Container(
    padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
    decoration: BoxDecoration(
      color: const Color(0xcc0d2420),
      borderRadius: BorderRadius.circular(10),
      border: Border.all(color: const Color(0x66ffdc91)),
    ),
    child: Text(
      text,
      style: const TextStyle(
        color: Color(0xffffdc91),
        fontSize: 11,
        fontWeight: FontWeight.bold,
      ),
    ),
  );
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
      style: const TextStyle(
        color: Color(0xffffdc91),
        fontSize: 9,
        fontWeight: FontWeight.w800,
      ),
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
  });
  final Object? userId;
  final String name;
  final int? points;
  final int? count;
  final bool active;

  @override
  Widget build(BuildContext context) => SizedBox(
    width: 96,
    child: Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        if (count != null && count! > 0)
          SizedBox(
            width: 42,
            height: 23,
            child: Stack(
              alignment: Alignment.center,
              children: [
                Positioned(
                  left: 5,
                  child: Transform.rotate(
                    angle: -.18,
                    child: const PlayingCardView(card: null, height: 23),
                  ),
                ),
                Positioned(
                  right: 5,
                  child: Transform.rotate(
                    angle: .18,
                    child: const PlayingCardView(card: null, height: 23),
                  ),
                ),
              ],
            ),
          ),
        AnimatedContainer(
          duration: const Duration(milliseconds: 240),
          padding: const EdgeInsets.all(2),
          decoration: BoxDecoration(
            shape: BoxShape.circle,
            gradient: LinearGradient(
              colors: active
                  ? [const Color(0xffffebaa), const Color(0xffe4a32c)]
                  : [const Color(0xffd0bb90), const Color(0xff806344)],
            ),
            boxShadow: [
              if (active)
                const BoxShadow(
                  color: Color(0xaaffc440),
                  blurRadius: 13,
                  spreadRadius: 2,
                ),
            ],
          ),
          child: PlayerAvatar(
            userId: userId,
            radius: 16,
            backgroundColor: const Color(0xff192c4c),
          ),
        ),
        Container(
          padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 1),
          decoration: BoxDecoration(
            color: const Color(0xdd101b31),
            borderRadius: BorderRadius.circular(8),
          ),
          child: Text(
            name,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: const TextStyle(color: Colors.white, fontSize: 10),
          ),
        ),
        _PointsChip(points: points ?? 0),
        if (count != null)
          Text(
            '$count ချပ်',
            style: const TextStyle(color: Color(0xffffdfa5), fontSize: 10),
          ),
      ],
    ),
  );
}

/// One seat's ပစ်ဖဲ, overlapping in a short row on the felt beside that player.
/// The newest card sits on top at the right. စားဖဲ sits just under it.
class _DiscardFan extends StatelessWidget {
  const _DiscardFan({
    required this.discarded,
    required this.eaten,
    required this.height,
    required this.take,
    required this.onTake,
    required this.ownerKey,
  });

  final List<Map> discarded;
  final List<Map> eaten;
  final double height;
  final bool take;
  final VoidCallback onTake;
  final String ownerKey;

  @override
  Widget build(BuildContext context) {
    final shown = discarded.length > 6
        ? discarded.sublist(discarded.length - 6)
        : discarded;
    final eatenShown = eaten.length > 4
        ? eaten.sublist(eaten.length - 4)
        : eaten;
    final step = height * .42;
    final width = height * .72;
    Widget fan(List<Map> cards, double cardHeight) {
      if (cards.isEmpty) return const SizedBox.shrink();
      return SizedBox(
        width: width + step * (cards.length - 1),
        height: cardHeight,
        child: Stack(
          clipBehavior: Clip.none,
          children: [
            for (var i = 0; i < cards.length; i++)
              Positioned(
                left: i * step,
                child: PlayingCardView(
                  card: cards[i],
                  height: cardHeight,
                  rummyJokerArtwork: true,
                ),
              ),
          ],
        ),
      );
    }

    return InkWell(
      key: ValueKey(ownerKey),
      onTap: take ? onTake : null,
      child: Container(
        padding: const EdgeInsets.all(2),
        decoration: take
            ? BoxDecoration(
                borderRadius: BorderRadius.circular(8),
                border: Border.all(color: const Color(0xffffdc91), width: 1.4),
              )
            : null,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            fan(shown, height),
            if (eatenShown.isNotEmpty) ...[
              const SizedBox(height: 2),
              fan(eatenShown, height * .82),
            ],
          ],
        ),
      ),
    );
  }
}

class _Pile extends StatelessWidget {
  const _Pile({
    required this.label,
    required this.card,
    required this.enabled,
    required this.onTap,
    required this.height,
    this.keyId,
    this.badge,
  });
  final String label;
  final String? keyId;
  final String? badge;
  final Map? card;
  final bool enabled;
  final VoidCallback onTap;
  final double height;
  @override
  Widget build(BuildContext context) => Column(
    mainAxisSize: MainAxisSize.min,
    children: [
      InkWell(
        key: ValueKey('pile-${keyId ?? label}'),
        onTap: enabled ? onTap : null,
        child: Stack(
          clipBehavior: Clip.none,
          alignment: Alignment.center,
          children: [
            _Card(card: card, height: height),
            if (badge != null)
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 1),
                decoration: BoxDecoration(
                  color: const Color(0xee1a2744),
                  borderRadius: BorderRadius.circular(8),
                  border: Border.all(color: const Color(0xffffdc91)),
                ),
                child: Text(
                  badge!,
                  style: const TextStyle(
                    color: Colors.white,
                    fontSize: 11,
                    fontWeight: FontWeight.w800,
                  ),
                ),
              ),
          ],
        ),
      ),
      if (label.isNotEmpty)
        Text(
          label,
          style: TextStyle(
            color: enabled ? const Color(0xffffdc91) : Colors.white70,
            fontSize: 10,
          ),
        ),
    ],
  );
}

class _DraggableCard extends StatelessWidget {
  const _DraggableCard({
    required this.card,
    required this.height,
    required this.selected,
    required this.onSelect,
    required this.onReorder,
  });
  final Map card;
  final double height;
  final bool selected;
  final ValueChanged<String> onSelect;
  final void Function(String, String) onReorder;
  @override
  Widget build(BuildContext context) {
    final id = card['id'] as String;
    final tile = AnimatedPadding(
      duration: const Duration(milliseconds: 180),
      curve: Curves.easeOut,
      padding: EdgeInsets.only(right: 3, bottom: selected ? 26 : 0),
      child: _Card(card: card, height: height, lifted: selected),
    );
    return DragTarget<String>(
      onWillAcceptWithDetails: (details) => details.data != id,
      onAcceptWithDetails: (details) => onReorder(details.data, id),
      builder: (context, candidates, rejects) => Draggable<String>(
        data: id,
        feedback: Material(color: Colors.transparent, child: tile),
        childWhenDragging: Opacity(opacity: .35, child: tile),
        child: GestureDetector(
          key: ValueKey('card-$id'),
          onTap: () => onSelect(id),
          child: tile,
        ),
      ),
    );
  }
}

class _Card extends StatelessWidget {
  const _Card({required this.card, required this.height, this.lifted = false});
  final Map? card;
  final double height;
  final bool lifted;
  @override
  Widget build(BuildContext context) => PlayingCardView(
    card: card,
    height: height,
    lifted: lifted,
    rummyJokerArtwork: true,
  );
}
