import 'package:flutter/material.dart';

import '../widgets/playing_card.dart';
import 'game_table_style.dart';
import 'big2_plays.dart' show big2CardValue;
import 'player_avatars.dart';
import 'shan_seats.dart'
    show shanPlayerName, shanPlayerPoints, shanPointLabel, shanSeatPosition;

// The ဘစ်ဂျူး (Big 2) table, in the same felt and gold as the ရှမ်းကိုးမီး one (shan_table.dart) so
// that the two games look like two tables of one house. It renders only what the player's own view
// of the game supplied: their thirteen cards, everybody else's count, and the play that has to be
// beaten.
//
// Nothing here talks to the server. The screen around it polls, plays and passes
// (big2_table_screen.dart).

class Big2Table extends StatelessWidget {
  const Big2Table({
    super.key,
    required this.room,
    required this.game,
    required this.members,
    required this.userId,
    required this.selected,
    required this.onToggle,
    this.lastResult,
    this.seconds,
    this.myPoints,
  });

  final Map room;
  final Map? game;
  final List members;
  final Object? userId;
  final Set<int> selected;
  final void Function(Map card) onToggle;
  final Map? lastResult;
  final int? seconds;

  /// This player's own game point balance, shown on the felt beside what the table costs.
  final int? myPoints;

  @override
  Widget build(BuildContext context) {
    final players = (game?['players'] as List? ?? const []).cast<Map>();
    final mine = (game?['my_cards'] as List? ?? const []).cast<Map>();
    final onTable = game?['table'] as Map?;
    final turn = game?['turn_user_id'];
    final myTurn = game?['my_turn'] == true;
    // Everybody but the viewer, in the order they were dealt in, around the felt.
    final seats = players
        .where((player) => player['user_id'] != userId)
        .toList();

    return Container(
      decoration: GameTableStyle.backgroundFor(GameTableKind.big2),
      child: Padding(
        padding: const EdgeInsets.fromLTRB(12, 46, 12, 8),
        child: LayoutBuilder(
          builder: (context, constraints) {
            final cardHeight = ((constraints.maxHeight - 60) * .3).clamp(
              46.0,
              96.0,
            );
            final backHeight = (cardHeight * .62).clamp(30.0, 56.0);
            return Stack(
              children: [
                // The felt itself, with what is on the table in the middle of it.
                Positioned.fill(
                  left: constraints.maxWidth * .13,
                  right: constraints.maxWidth * .13,
                  child: Container(
                    decoration: GameTableStyle.felt(
                      GameTableKind.big2,
                      constraints.maxWidth,
                      constraints.maxHeight,
                    ),
                    child: Padding(
                      padding: EdgeInsets.only(bottom: cardHeight * .9),
                      child: Column(
                        mainAxisAlignment: MainAxisAlignment.center,
                        children: [
                          _header(),
                          const SizedBox(height: 6),
                          if (onTable != null) ...[
                            Text(
                              '${shanPlayerName(members, onTable['user_id'], userId: userId)} ချထားသည်',
                              style: const TextStyle(
                                color: Color(0xffffdc91),
                                fontSize: 11,
                                fontWeight: FontWeight.bold,
                              ),
                            ),
                            const SizedBox(height: 4),
                            _trick(
                              height: cardHeight * .78,
                              width: constraints.maxWidth * .72,
                            ),
                          ] else if (game != null)
                            Text(
                              myTurn
                                  ? 'စားပွဲပေါ် ဖဲမရှိ — ဘာမဆို ချနိုင်သည်'
                                  : 'စားပွဲပေါ် ဖဲမရှိ',
                              style: const TextStyle(
                                color: Colors.white70,
                                fontSize: 12,
                              ),
                            )
                          else
                            _between(),
                        ],
                      ),
                    ),
                  ),
                ),

                // The other seats, round the table.
                for (var i = 0; i < seats.length && i < 6; i += 1) ...[
                  Align(
                    alignment: shanSeatPosition(i, seats.length),
                    child: _seat(seats[i], turn),
                  ),
                  Align(
                    alignment: shanSeatPosition(i, seats.length, cards: true),
                    child: _backs(
                      (seats[i]['cards_left'] as num?)?.toInt() ?? 0,
                      height: backHeight,
                    ),
                  ),
                ],

                // The player's own hand, along the bottom: tap to lift a card, tap again to put it back.
                if (mine.isNotEmpty)
                  Align(
                    alignment: Alignment.bottomCenter,
                    child: SizedBox(
                      height: cardHeight + 10,
                      child: SingleChildScrollView(
                        scrollDirection: Axis.horizontal,
                        padding: const EdgeInsets.symmetric(horizontal: 8),
                        child: Row(
                          crossAxisAlignment: CrossAxisAlignment.end,
                          children: [
                            for (var i = 0; i < mine.length; i++)
                              () {
                                final card = mine[i];
                                return TweenAnimationBuilder<double>(
                                  key: ValueKey(
                                    'hand-${game?['id']}-${big2CardValue(card)}',
                                  ),
                                  tween: Tween(begin: 0, end: 1),
                                  duration: Duration(
                                    milliseconds: 520 + i * 70,
                                  ),
                                  curve: Curves.easeOutBack,
                                  builder: (context, value, child) {
                                    final start = (i * 70) / (520 + i * 70);
                                    final local =
                                        ((value - start) / (1 - start)).clamp(
                                          0.0,
                                          1.0,
                                        );
                                    final fly = Curves.easeOutCubic.transform(
                                      local,
                                    );
                                    return Opacity(
                                      opacity: local <= 0.02 ? 0 : 1,
                                      child: Transform.translate(
                                        offset: Offset(0, -70 * (1 - fly)),
                                        child: Transform.scale(
                                          scale: .7 + .3 * fly,
                                          child: child,
                                        ),
                                      ),
                                    );
                                  },
                                  child: GestureDetector(
                                    onTap: () => onToggle(card),
                                    child: Padding(
                                      padding: const EdgeInsets.only(right: 3),
                                      child: _card(
                                        card,
                                        height: cardHeight,
                                        lifted: selected.contains(
                                          big2CardValue(card),
                                        ),
                                      ),
                                    ),
                                  ),
                                );
                              }(),
                          ],
                        ),
                      ),
                    ),
                  ),
              ],
            );
          },
        ),
      ),
    );
  }

  // What the game is played for, and the clock on whoever has the move.
  Widget _header() {
    final chips = <Widget>[
      _chip('ကဒ်တစ်ချပ် ${shanPointLabel((room['per_card'] as num?) ?? 0)}'),
      if (((room['base_stake'] as num?)?.toInt() ?? 0) > 0)
        _chip('ပွဲဝင် ${shanPointLabel(room['base_stake'] as num)}'),
      _chip(room['settle_all'] == true ? 'ပတ်လှည့်ရှင်း' : 'နိုင်သူသာ ရှင်း'),
      if (myPoints != null) _chip('ကိုယ်ပိုင် ${shanPointLabel(myPoints!)}'),
      if (game != null && seconds != null)
        _chip(
          game?['my_turn'] == true ? 'သင့်အလှည့် ${seconds}s' : '${seconds}s',
          warn: game?['my_turn'] == true && seconds! <= 5,
        ),
    ];
    return Wrap(
      spacing: 5,
      runSpacing: 4,
      alignment: WrapAlignment.center,
      children: chips,
    );
  }

  Widget _chip(String text, {bool warn = false}) => Container(
    padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
    decoration: BoxDecoration(
      color: const Color(0xcc0d2420),
      borderRadius: BorderRadius.circular(10),
      border: Border.all(
        color: warn ? const Color(0xffff8a80) : const Color(0x66ffdc91),
      ),
    ),
    child: Text(
      text,
      style: TextStyle(
        color: warn ? const Color(0xffff8a80) : const Color(0xffffdc91),
        fontSize: 11,
        fontWeight: FontWeight.bold,
      ),
    ),
  );

  // Between games: what the last one did, or what the table is waiting for.
  Widget _between() {
    final seats = (lastResult?['seats'] as List? ?? const []).cast<Map>();
    if (seats.isEmpty) {
      return const Text(
        'ပွဲ စောင့်ဆိုင်းနေသည် — ပွဲစမည် ကို နှိပ်ပါ',
        style: TextStyle(color: Colors.white70, fontSize: 12),
      );
    }
    return Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        const Text(
          'ပြီးခဲ့သော ပွဲ',
          style: TextStyle(
            color: Color(0xffffdc91),
            fontSize: 11,
            fontWeight: FontWeight.bold,
          ),
        ),
        const SizedBox(height: 2),
        for (final seat in seats.take(4))
          Text(
            '${shanPlayerName(members, seat['user_id'], userId: userId)}'
            ' · ${shanPointLabel(shanPlayerPoints(members, seat['user_id']) ?? 0)} pt'
            ' · ကျန် ${seat['cards_left']}'
            ' · ${((seat['delta'] as num?)?.toInt() ?? 0) >= 0 ? '+' : '−'}${shanPointLabel(((seat['delta'] as num?)?.toInt() ?? 0).abs())}',
            style: TextStyle(
              color: ((seat['delta'] as num?)?.toInt() ?? 0) > 0
                  ? const Color(0xff9effc9)
                  : Colors.white70,
              fontSize: 11,
              fontWeight: ((seat['cards_left'] as num?)?.toInt() ?? 1) == 0
                  ? FontWeight.bold
                  : FontWeight.normal,
            ),
          ),
      ],
    );
  }

  String? _username(Object? id) {
    for (final m in members) {
      if (m is Map && (m['id'] == id || m['user_id'] == id))
        return '${m['username'] ?? ''}';
    }
    return null;
  }

  Widget _seat(Map player, Object? turn) {
    final itsTurn = player['user_id'] == turn;
    final passed = player['passed'] == true;
    return Container(
      width: 92,
      padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 3),
      decoration: BoxDecoration(
        color: itsTurn ? const Color(0xcc1d5c4c) : const Color(0x99101f24),
        borderRadius: BorderRadius.circular(10),
        border: Border.all(
          color: itsTurn ? const Color(0xffffdc91) : const Color(0x44ffdc91),
          width: itsTurn ? 2 : 1,
        ),
      ),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          PlayerAvatar(
            userId: player['user_id'],
            username: _username(player['user_id']),
            isBot: player['bot'] == true || player['bot_played'] == true,
            radius: 14,
            backgroundColor: itsTurn
                ? const Color(0xffffdc91)
                : const Color(0xffbfe6c9),
          ),
          Text(
            shanPlayerName(members, player['user_id'], userId: userId),
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: const TextStyle(
              color: Colors.white,
              fontSize: 10,
              fontWeight: FontWeight.bold,
            ),
          ),
          Container(
            margin: const EdgeInsets.only(top: 2),
            padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 1),
            decoration: BoxDecoration(
              color: const Color(0xdd071d35),
              borderRadius: BorderRadius.circular(10),
              border: Border.all(color: const Color(0x88ffdc91)),
            ),
            child: Text(
              '${shanPointLabel(shanPlayerPoints(members, player['user_id']) ?? 0)} pt',
              style: const TextStyle(
                color: Color(0xffffdc91),
                fontSize: 9,
                fontWeight: FontWeight.w800,
              ),
            ),
          ),
          Text(
            player['bot_played'] == true
                ? 'Bot ကစားပေးနေ'
                : passed
                ? 'Pass ထားသည်'
                : 'ဖဲ ${player['cards_left']} ချပ်',
            style: TextStyle(
              color: player['bot_played'] == true
                  ? const Color(0xffffdc91)
                  : passed
                  ? const Color(0xffffc9a3)
                  : const Color(0xffbfe6c9),
              fontSize: 9,
            ),
          ),
        ],
      ),
    );
  }

  // This trick, play beside play in the order they were made: the one that has to be beaten is the
  // last of them, drawn full size and ringed, and the plays before it stay on the table smaller and
  // dimmer rather than being covered over. Each new play slides in rather than appearing.
  Widget _trick({required double height, required double width}) {
    // A server that does not send the trick yet (an app updated ahead of it) still sends the play
    // that has to be beaten, which is a trick of one.
    final onTable = game?['table'] as Map?;
    final sent = (game?['trick'] as List? ?? const []).cast<Map>();
    final plays = sent.isEmpty && onTable != null ? [onTable] : sent;
    final shown = plays.length > 4 ? plays.sublist(plays.length - 4) : plays;
    if (shown.isEmpty) return SizedBox(height: height);
    return SizedBox(
      width: width,
      height: height + 14,
      child: SingleChildScrollView(
        scrollDirection: Axis.horizontal,
        reverse: true, // the newest play is the one worth keeping in view
        child: Row(
          mainAxisAlignment: MainAxisAlignment.center,
          crossAxisAlignment: CrossAxisAlignment.end,
          children: [
            for (var i = 0; i < shown.length; i += 1)
              TweenAnimationBuilder<double>(
                key: ValueKey(
                  '${game?['id']}-${plays.length - shown.length + i}',
                ),
                tween: Tween(begin: 0, end: 1),
                duration: const Duration(milliseconds: 380),
                curve: Curves.easeOutCubic,
                builder: (context, value, child) => Opacity(
                  opacity: value,
                  child: Transform.translate(
                    offset: Offset(
                      shown[i]['user_id'] == userId
                          ? 0
                          : (seatsIndex(shown[i]['user_id']).isEven
                                    ? -55
                                    : 55) *
                                (1 - value),
                      (shown[i]['user_id'] == userId ? 36 : -18) * (1 - value),
                    ),
                    child: Transform.scale(
                      scale: .85 + .15 * value,
                      child: child,
                    ),
                  ),
                ),
                child: Padding(
                  padding: const EdgeInsets.only(left: 8),
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Opacity(
                        opacity: i == shown.length - 1 ? 1 : .55,
                        child: _row(
                          (shown[i]['cards'] as List).cast<Map>(),
                          height: i == shown.length - 1 ? height : height * .78,
                        ),
                      ),
                      Text(
                        shanPlayerName(
                          members,
                          shown[i]['user_id'],
                          userId: userId,
                        ),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                          color: i == shown.length - 1
                              ? const Color(0xffffdc91)
                              : Colors.white38,
                          fontSize: 9,
                          fontWeight: i == shown.length - 1
                              ? FontWeight.bold
                              : FontWeight.normal,
                        ),
                      ),
                    ],
                  ),
                ),
              ),
          ],
        ),
      ),
    );
  }

  int seatsIndex(Object? id) {
    final seats = (game?['players'] as List? ?? const [])
        .whereType<Map>()
        .where((player) => player['user_id'] != userId)
        .toList();
    final index = seats.indexWhere((player) => player['user_id'] == id);
    return index < 0 ? 0 : index;
  }

  Widget _row(List<Map> cards, {required double height}) => Wrap(
    spacing: 3,
    alignment: WrapAlignment.center,
    children: [for (final card in cards) _card(card, height: height)],
  );

  // Somebody else's hand: backs only, so a count can be seen and the cards cannot.
  Widget _backs(int count, {required double height}) {
    if (count <= 0) return const SizedBox.shrink();
    final show = count > 5 ? 5 : count;
    return SizedBox(
      width: height * .69 + show * 7,
      height: height,
      child: Stack(
        children: [
          for (var i = 0; i < show; i += 1)
            Positioned(
              left: i * 7,
              child: PlayingCardBack(height: height),
            ),
          if (count > show)
            Positioned(
              right: 0,
              bottom: 0,
              child: Text(
                '$count',
                style: const TextStyle(
                  color: Color(0xffffdc91),
                  fontSize: 9,
                  fontWeight: FontWeight.bold,
                ),
              ),
            ),
        ],
      ),
    );
  }

  Widget _card(Map card, {required double height, bool lifted = false}) {
    return PlayingCardView(card: card, height: height, lifted: lifted);
  }
}
