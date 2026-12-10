import 'package:flutter/material.dart';
import 'dart:math' as math;

import '../widgets/playing_card.dart';
import 'shan_seats.dart';

/// The table only renders information supplied by the player's game view.
class ShanTable extends StatelessWidget {
  const ShanTable({
    super.key,
    required this.game,
    required this.userId,
    required this.members,
    this.showCaughtCards = false,
    this.hideSettlementCards = false,
  });
  final Map game;
  final Object? userId;
  final List members;
  final bool showCaughtCards;
  final bool hideSettlementCards;

  @override
  Widget build(BuildContext context) {
    final turn = game['turn'] as Map?;
    final hand = game['hand'] as Map?;
    final bet = hand?['my_bet'] as Map?;
    final result = bet?['status'] == 'settled' ? bet : null;
    final banker =
        turn != null &&
        turn['banker_is_bot'] != true &&
        turn['banker_user_id'] == userId;
    final earlyCaught = hand?['status'] == 'playing' && result != null;
    final catchComplete =
        hand?['single_catch_complete'] == true ||
        hand?['multi_catch_complete'] == true ||
        hideSettlementCards;
    final ownCards =
        catchComplete || (earlyCaught && !banker && !showCaughtCards)
        ? const []
        : (hand?['own_cards'] as List? ?? const []);
    final bankerCards = banker || catchComplete
        ? const []
        : (earlyCaught
              ? const []
              : (result?['banker_cards'] as List? ?? const []));
    final playerCards = ownCards;
    final opponents = (hand?['players'] as List? ?? const [])
        .where((p) => p['user_id'] != userId)
        .toList();
    final playing = hand?['status'] == 'playing';
    final bets = (hand?['bets'] as List? ?? const [])
        .where((bet) => bet['status'] == 'held')
        .toList();
    final actions = hand?['available_actions'] as List? ?? const [];
    final caught =
        playing &&
        (hand?['players'] as List? ?? const []).any(
          (player) => player['user_id'] == userId && player['caught'] == true,
        );
    final seats = shanSeats(
      members,
      hand?['players'] as List? ?? const [],
      userId,
      turn?['banker_is_bot'] == true ? null : turn?['banker_user_id'],
    );
    final lastResult = game['last_result'] as Map?;
    final previousResult =
        hand?['status'] == 'betting' && lastResult?['hand_id'] != hand?['id']
        ? lastResult
        : null;
    final ownDo =
        hand?['own_do'] == true || previousResult?['player_do'] == true;
    final bankerDo =
        !banker &&
        (result?['banker_do'] == true || previousResult?['banker_do'] == true);
    final doFromCurrent =
        hand?['own_do'] == true || result?['banker_do'] == true;
    final doHandId = doFromCurrent
        ? (hand == null ? null : hand['id'])
        : (previousResult == null ? null : previousResult['hand_id']);

    return Container(
      decoration: const BoxDecoration(
        gradient: RadialGradient(
          colors: [Color(0xff12345c), Color(0xff071522)],
        ),
      ),
      child: Padding(
        padding: const EdgeInsets.fromLTRB(12, 52, 12, 12),
        child: LayoutBuilder(
          builder: (context, constraints) {
            final cardHeight = ((constraints.maxHeight - 80) * .20).clamp(
              38.0,
              78.0,
            );
            return Stack(
              children: [
                Positioned.fill(
                  left: constraints.maxWidth * .12,
                  right: constraints.maxWidth * .12,
                  child: Container(
                    decoration: BoxDecoration(
                      gradient: const RadialGradient(
                        colors: [
                          Color(0xff3689cc),
                          Color(0xff1763a5),
                          Color(0xff104578),
                        ],
                      ),
                      borderRadius: BorderRadius.all(
                        Radius.elliptical(
                          constraints.maxWidth / 2,
                          constraints.maxHeight / 2,
                        ),
                      ),
                      border: Border.all(
                        color: const Color(0xffdfb76d),
                        width: 7,
                      ),
                      boxShadow: const [
                        BoxShadow(
                          color: Colors.black54,
                          blurRadius: 14,
                          offset: Offset(0, 5),
                        ),
                      ],
                    ),
                    child: Padding(
                      padding: const EdgeInsets.only(bottom: 80),
                      child: Column(
                        mainAxisAlignment: MainAxisAlignment.spaceEvenly,
                        children: [
                          Row(
                            mainAxisAlignment: MainAxisAlignment.center,
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              if (turn?['banker_is_bot'] == true)
                                const CircleAvatar(
                                  radius: 19,
                                  backgroundImage: AssetImage(
                                    'assets/shan/dealer.png',
                                  ),
                                ),
                              if (turn?['banker_is_bot'] == true)
                                const SizedBox(width: 8),
                              Text(
                                turn == null
                                    ? 'ရှမ်းကိုးမီး'
                                    : 'ဒိုင် • ${shanPlayerName(members, turn['banker_user_id'], isBot: turn['banker_is_bot'] == true, userId: userId)}',
                                style: const TextStyle(
                                  color: Color(0xffffdc91),
                                  fontWeight: FontWeight.bold,
                                ),
                              ),
                              if (turn != null &&
                                  turn['banker_is_bot'] != true &&
                                  shanPlayerPoints(
                                        members,
                                        turn['banker_user_id'],
                                      ) !=
                                      null)
                                Text(
                                  '  •  ${shanPointLabel(shanPlayerPoints(members, turn['banker_user_id'])!)} point',
                                  style: const TextStyle(
                                    color: Color(0xffbfe6c9),
                                    fontSize: 10,
                                    fontWeight: FontWeight.bold,
                                  ),
                                ),
                              if (turn != null)
                                Container(
                                  margin: const EdgeInsets.only(left: 8),
                                  padding: const EdgeInsets.symmetric(
                                    horizontal: 8,
                                    vertical: 2,
                                  ),
                                  decoration: BoxDecoration(
                                    color: const Color(0xcc0d2420),
                                    borderRadius: BorderRadius.circular(10),
                                    border: Border.all(
                                      color: const Color(0x66ffdc91),
                                    ),
                                  ),
                                  child: Text(
                                    'လက် ${hand?['number'] ?? (turn['hands_played'] as num? ?? 0).toInt()} / ၅',
                                    style: const TextStyle(
                                      color: Color(0xffffdc91),
                                      fontSize: 11,
                                      fontWeight: FontWeight.bold,
                                    ),
                                  ),
                                ),
                              // What the banker has left to pay with — the bot's bankroll or the player's, the
                              // same figure the turn ends on when it can no longer cover the minimum bet.
                              if (turn?['remaining_bankroll'] is num)
                                Container(
                                  margin: const EdgeInsets.only(left: 6),
                                  padding: const EdgeInsets.symmetric(
                                    horizontal: 8,
                                    vertical: 2,
                                  ),
                                  decoration: BoxDecoration(
                                    color: const Color(0xcc0d2420),
                                    borderRadius: BorderRadius.circular(10),
                                    border: Border.all(
                                      color: const Color(0x66bfe6c9),
                                    ),
                                  ),
                                  child: Text(
                                    'မတည်ကျန် ${shanPointLabel(turn!['remaining_bankroll'] as num)}',
                                    style: const TextStyle(
                                      color: Color(0xffbfe6c9),
                                      fontSize: 11,
                                      fontWeight: FontWeight.bold,
                                    ),
                                  ),
                                ),
                              if (turn?['player_win_fee_percent'] != null)
                                Text(
                                  '  •  အနိုင် ${turn!['player_win_fee_percent']}%  ဒိုင်အမြတ် ${turn['banker_profit_fee_percent']}%',
                                  style: const TextStyle(
                                    color: Colors.white70,
                                    fontSize: 10,
                                  ),
                                ),
                              if (turn?['player_win_target'] != null)
                                Text(
                                  '  •  ရည်မှန်း ${turn!['player_win_target']}% (အာမမခံ)',
                                  style: const TextStyle(
                                    color: Colors.white70,
                                    fontSize: 10,
                                  ),
                                ),
                              // The betting window the admin set: it counts down to the deal, and for a seat that
                              // has not staked yet it is the time left to do so — a lone player who lets it run out
                              // loses the seat (src/services/shan-idle-bettors.js).
                              if (hand?['auto_deal_at'] is num)
                                Builder(
                                  builder: (_) {
                                    final left =
                                        (((hand!['auto_deal_at'] as num)
                                                        .toInt() -
                                                    DateTime.now()
                                                        .millisecondsSinceEpoch) /
                                                1000)
                                            .ceil()
                                            .clamp(0, 180);
                                    final mine =
                                        bet != null && bet['status'] == 'held';
                                    return Text(
                                      '  •  ${mine ? 'ဖဲဝေရန်' : 'လောင်းရန်'} $left စက္ကန့်',
                                      style: TextStyle(
                                        color: mine
                                            ? Colors.white70
                                            : const Color(0xffffc9a3),
                                        fontSize: 10,
                                        fontWeight: mine
                                            ? FontWeight.normal
                                            : FontWeight.bold,
                                      ),
                                    );
                                  },
                                ),
                            ],
                          ),
                          _CardRow(
                            cards: bankerCards,
                            hiddenCount:
                                !banker && playing && bankerCards.isEmpty
                                ? 2
                                : 0,
                            height: cardHeight,
                            handId: hand?['id'],
                            label: 'ဒိုင်ဖဲ',
                            dealOffset: 1,
                          ),
                          if (bets.isNotEmpty)
                            SizedBox(
                              height: 53,
                              child: SingleChildScrollView(
                                scrollDirection: Axis.horizontal,
                                child: Row(
                                  mainAxisAlignment: MainAxisAlignment.center,
                                  children: [
                                    ...bets.map(
                                      (bet) => _BetChips(
                                        key: ValueKey(
                                          '${hand?['id']}-${bet['user_id']}-${bet['stake']}',
                                        ),
                                        stake: bet['stake'] as int,
                                        label: shanPlayerName(
                                          members,
                                          bet['user_id'],
                                          isBot: bet['is_bot'] == true,
                                          userId: userId,
                                        ),
                                        points: bet['is_bot'] == true
                                            ? null
                                            : shanPlayerPoints(
                                                members,
                                                bet['user_id'],
                                              ),
                                      ),
                                    ),
                                  ],
                                ),
                              ),
                            )
                          else
                            Row(
                              mainAxisAlignment: MainAxisAlignment.center,
                              children: [
                                if (opponents.isNotEmpty)
                                  ...opponents
                                      .take(3)
                                      .map(
                                        (player) => Padding(
                                          padding: const EdgeInsets.symmetric(
                                            horizontal: 5,
                                          ),
                                          child: Column(
                                            mainAxisSize: MainAxisSize.min,
                                            children: [
                                              const Icon(
                                                Icons.account_circle,
                                                color: Color(0xffffd38c),
                                                size: 22,
                                              ),
                                              Text(
                                                '${shanPlayerName(members, player['user_id'], isBot: player['is_bot'] == true, userId: userId)} • ${player['card_count']} ချပ်',
                                                style: const TextStyle(
                                                  color: Colors.white70,
                                                  fontSize: 10,
                                                ),
                                              ),
                                              if (player['is_bot'] != true &&
                                                  shanPlayerPoints(
                                                        members,
                                                        player['user_id'],
                                                      ) !=
                                                      null)
                                                Text(
                                                  '${shanPointLabel(shanPlayerPoints(members, player['user_id'])!)} point',
                                                  style: const TextStyle(
                                                    color: Color(0xffbfe6c9),
                                                    fontSize: 9,
                                                  ),
                                                ),
                                            ],
                                          ),
                                        ),
                                      ),
                                if (opponents.isEmpty)
                                  Text(
                                    turn == null
                                        ? 'ပွဲအသစ် စောင့်ဆိုင်းနေသည်'
                                        : hand == null
                                        ? 'လက်အသစ် စောင့်ဆိုင်းနေသည်'
                                        : (hand['status'] == 'settled' &&
                                                  (turn['hands_played']
                                                                  as num? ??
                                                              0)
                                                          .toInt() >=
                                                      5
                                              ? 'ပွဲပြီးပါပြီ — ပွဲအသစ် စတင်မည်'
                                              : 'လက် ${hand['number']} / ၅'),
                                    style: const TextStyle(
                                      color: Colors.white70,
                                      fontSize: 12,
                                    ),
                                  ),
                              ],
                            ),
                          _CardRow(
                            cards: playerCards,
                            hiddenCount: 0,
                            height: cardHeight,
                            handId: hand?['id'],
                            label: banker ? 'ဒိုင် (သင့်ဖဲ)' : 'ကိုယ့်ဖဲ',
                          ),
                          Text(
                            banker
                                ? 'ဒိုင် • သင့်ဖဲ'
                                : caught
                                ? 'ဒိုင်ဖမ်းထားသည် • အခြားအိမ်များကို စောင့်ပါ'
                                : actions.contains('draw')
                                ? 'ဖဲဆက်ဆွဲမလား?'
                                : 'သင့်ဖဲ',
                            style: const TextStyle(
                              color: Colors.white,
                              fontWeight: FontWeight.bold,
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
                for (var i = 0; i < seats.length; i++) ...[
                  Align(
                    alignment: shanSeatPosition(i),
                    child: _SeatAvatar(member: seats[i]),
                  ),
                  if (playing && !hideSettlementCards)
                    for (final player in opponents.where(
                      (p) => p['user_id'] == seats[i]['id'],
                    ))
                      Align(
                        alignment: shanSeatPosition(i, cards: true),
                        child: _CardRow(
                          cards: const [],
                          hiddenCount:
                              (player['card_count'] as num?)?.toInt() ?? 0,
                          height: cardHeight,
                          handId: hand?['id'],
                          label: '',
                        ),
                      ),
                ],
                if (seats.length > 6)
                  Positioned(
                    right: 4,
                    bottom: 0,
                    child: Text(
                      '+${seats.length - 6}',
                      style: const TextStyle(color: Colors.white),
                    ),
                  ),
                if (!hideSettlementCards && (ownDo || bankerDo))
                  Positioned.fill(
                    child: IgnorePointer(
                      child: Center(
                        child: _DoBadge(
                          key: ValueKey(
                            'do-$doHandId-$userId-$ownDo-$bankerDo',
                          ),
                          label: ownDo && bankerDo
                              ? 'ဒိုင် / သင် ဒိုပြီ'
                              : bankerDo
                              ? 'ဒိုင် ဒိုပြီ'
                              : 'ဒိုပြီ',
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
}

class _DoBadge extends StatelessWidget {
  const _DoBadge({super.key, required this.label});
  final String label;
  @override
  Widget build(BuildContext context) => TweenAnimationBuilder<double>(
    tween: Tween(begin: 0, end: 1),
    duration: const Duration(milliseconds: 2400),
    builder: (context, t, child) => Opacity(
      opacity: math.sin(math.pi * t).clamp(0.0, 1.0),
      child: Transform.scale(
        scale: .7 + .3 * Curves.easeOutBack.transform((t * 3).clamp(0.0, 1.0)),
        child: child,
      ),
    ),
    child: Container(
      padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 6),
      decoration: BoxDecoration(
        color: const Color(0xee3e2d0b),
        borderRadius: BorderRadius.circular(20),
        boxShadow: const [BoxShadow(color: Colors.black45, blurRadius: 8)],
      ),
      child: Text(
        label,
        style: const TextStyle(
          color: Color(0xffffdd83),
          fontSize: 22,
          fontWeight: FontWeight.bold,
        ),
      ),
    ),
  );
}

class _SeatAvatar extends StatelessWidget {
  const _SeatAvatar({required this.member});
  final Map member;

  @override
  Widget build(BuildContext context) {
    final bot = member['is_bot'] == true;
    final name = bot
        ? 'Bot'
        : '${member['name_mm'] ?? member['name'] ?? member['username'] ?? 'Player'}';
    final points = bot
        ? null
        : member['points'] is num
        ? (member['points'] as num).toInt()
        : null;
    final username = '${member['username'] ?? ''}';
    return SizedBox(
      width: 78,
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          CircleAvatar(
            radius: 17,
            backgroundColor: const Color(0xffd0a75f),
            child: Text(
              name.isEmpty ? '?' : name.characters.first.toUpperCase(),
              style: const TextStyle(color: Color(0xff142d29)),
            ),
          ),
          Text(
            name.isEmpty ? 'Player' : name,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: const TextStyle(color: Colors.white, fontSize: 10),
          ),
          if (!bot && username.isNotEmpty)
            Text(
              '@$username',
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: const TextStyle(color: Colors.white54, fontSize: 8),
            ),
          if (points != null)
            Container(
              margin: const EdgeInsets.only(top: 1),
              padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 1),
              decoration: BoxDecoration(
                color: const Color(0xcc0d2420),
                borderRadius: BorderRadius.circular(8),
                border: Border.all(color: const Color(0x66ffdc91)),
              ),
              child: Text(
                '${shanPointLabel(points)} point',
                maxLines: 1,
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
}

class _BetChips extends StatelessWidget {
  const _BetChips({
    super.key,
    required this.stake,
    required this.label,
    this.points,
  });
  final int stake;
  final String label;
  final int? points;

  @override
  Widget build(BuildContext context) => TweenAnimationBuilder<double>(
    tween: Tween(begin: 0, end: 1),
    duration: const Duration(milliseconds: 450),
    curve: Curves.easeOutBack,
    builder: (context, value, child) =>
        Transform.translate(offset: Offset(0, 20 * (1 - value)), child: child),
    child: Padding(
      padding: const EdgeInsets.symmetric(horizontal: 10),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          SizedBox(
            width: 55,
            height: 28,
            child: Stack(
              alignment: Alignment.center,
              children: [
                for (var i = 0; i < 3; i++)
                  Positioned(
                    left: i * 13.0,
                    child: Container(
                      width: 27,
                      height: 27,
                      decoration: BoxDecoration(
                        color: [
                          const Color(0xffd04143),
                          const Color(0xff2469b3),
                          const Color(0xffe3b351),
                        ][i],
                        shape: BoxShape.circle,
                        border: Border.all(color: Colors.white, width: 2),
                        boxShadow: const [
                          BoxShadow(
                            color: Colors.black45,
                            blurRadius: 3,
                            offset: Offset(0, 2),
                          ),
                        ],
                      ),
                      child: Center(
                        child: Container(
                          width: 12,
                          height: 12,
                          decoration: BoxDecoration(
                            shape: BoxShape.circle,
                            border: Border.all(color: Colors.white70),
                          ),
                        ),
                      ),
                    ),
                  ),
              ],
            ),
          ),
          Text(
            '$label • ထိုးငွေ $stake',
            style: const TextStyle(
              color: Color(0xffffdc91),
              fontSize: 10,
              fontWeight: FontWeight.bold,
            ),
          ),
          if (points != null)
            Text(
              '${shanPointLabel(points!)} point',
              style: const TextStyle(color: Color(0xffbfe6c9), fontSize: 9),
            ),
        ],
      ),
    ),
  );
}

class _CardRow extends StatelessWidget {
  const _CardRow({
    required this.cards,
    required this.hiddenCount,
    required this.height,
    required this.handId,
    required this.label,
    this.dealOffset = 0,
  });
  final List cards;
  final int hiddenCount;
  final double height;
  final Object? handId;
  final String label;
  final int dealOffset;

  @override
  Widget build(BuildContext context) {
    if (cards.isEmpty && hiddenCount == 0)
      return SizedBox(
        height: height,
        child: Center(
          child: Text(label, style: const TextStyle(color: Colors.white38)),
        ),
      );
    return SizedBox(
      height: height,
      child: Row(
        mainAxisSize: MainAxisSize.min,
        mainAxisAlignment: MainAxisAlignment.center,
        children: [
          for (
            var i = 0;
            i < (cards.isNotEmpty ? cards.length : hiddenCount);
            i++
          )
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 3),
              child: _PlayingCard(
                key: ValueKey(
                  '$handId-$label-$i-${cards.isEmpty ? 'back' : cards[i]}',
                ),
                card: cards.isEmpty ? null : cards[i] as Map,
                height: height,
                delay: i * 2 + dealOffset,
              ),
            ),
        ],
      ),
    );
  }
}

class _PlayingCard extends StatelessWidget {
  const _PlayingCard({
    super.key,
    required this.card,
    required this.height,
    required this.delay,
  });
  final Map? card;
  final double height;
  final int delay;

  @override
  Widget build(BuildContext context) {
    return TweenAnimationBuilder<double>(
      tween: Tween(begin: 0, end: 1),
      duration: Duration(milliseconds: 550 + delay * 300),
      builder: (context, value, child) {
        final start = delay * 300 / (550 + delay * 300);
        final progress = Curves.easeOutCubic.transform(
          ((value - start) / (1 - start)).clamp(0.0, 1.0),
        );
        return Opacity(
          opacity: progress == 0 ? 0 : 1,
          child: Transform.translate(
            offset: Offset(0, -70 * (1 - progress)),
            child: Stack(
              clipBehavior: Clip.none,
              children: [
                child!,
                if (progress > 0 && progress < .8)
                  Positioned(
                    right: -14,
                    top: -18,
                    child: Transform.rotate(
                      angle: -.5,
                      child: const Icon(
                        Icons.back_hand,
                        color: Color(0xffe4b994),
                        size: 25,
                      ),
                    ),
                  ),
              ],
            ),
          ),
        );
      },
      child: PlayingCardView(card: card, height: height),
    );
  }
}
