import 'package:flutter/material.dart';

import '../widgets/shan/shan_card.dart';
import '../widgets/shan/shan_chip_stack.dart';
import '../widgets/shan/shan_do_badge.dart';
import '../widgets/shan/shan_felt.dart';
import '../widgets/shan/shan_palette.dart';
import '../widgets/shan/shan_seat_frame.dart';
import '../widgets/shan/shan_win_banner.dart';
import 'game_table_style.dart';
import 'player_avatars.dart';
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
    final showBanner = result != null && !hideSettlementCards;
    final stakeByUser = <Object?, int>{
      for (final b in bets) b['user_id']: (b['stake'] as num?)?.toInt() ?? 0,
    };

    return Container(
      decoration: GameTableStyle.backgroundFor(GameTableKind.shan),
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
                  child: ShanFelt(
                    width: constraints.maxWidth * .76,
                    height: constraints.maxHeight,
                    child: Padding(
                      padding: const EdgeInsets.only(bottom: 80),
                      child: Column(
                        mainAxisAlignment: MainAxisAlignment.spaceEvenly,
                        children: [
                          _BankerHeader(
                            turn: turn,
                            hand: hand,
                            members: members,
                            userId: userId,
                            bet: bet,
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
                              height: 58,
                              child: SingleChildScrollView(
                                scrollDirection: Axis.horizontal,
                                child: Row(
                                  mainAxisAlignment: MainAxisAlignment.center,
                                  children: [
                                    for (final betRow in bets)
                                      _PotChip(
                                        key: ValueKey(
                                          '${hand?['id']}-${betRow['user_id']}-${betRow['stake']}',
                                        ),
                                        stake: betRow['stake'] as int,
                                        label: shanPlayerName(
                                          members,
                                          betRow['user_id'],
                                          isBot: betRow['is_bot'] == true,
                                          userId: userId,
                                        ),
                                        points: betRow['is_bot'] == true
                                            ? null
                                            : shanPlayerPoints(
                                                members,
                                                betRow['user_id'],
                                              ),
                                        from: _chipOrigin(
                                          betRow['user_id'],
                                          userId,
                                          seats,
                                          banker &&
                                              turn!['banker_user_id'] ==
                                                  betRow['user_id'],
                                        ),
                                      ),
                                  ],
                                ),
                              ),
                            )
                          else
                            _IdleHint(
                              turn: turn,
                              hand: hand,
                              opponents: opponents,
                              members: members,
                              userId: userId,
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
                    alignment: shanSeatPosition(i, seats.length),
                    child: ShanSeatFrame(
                      member: seats[i],
                      isBanker:
                          turn != null &&
                          turn['banker_is_bot'] != true &&
                          seats[i]['id'] == turn['banker_user_id'],
                      stake: stakeByUser[seats[i]['id']],
                    ),
                  ),
                  if (playing && !hideSettlementCards)
                    for (final player in opponents.where(
                      (p) => p['user_id'] == seats[i]['id'],
                    ))
                      Align(
                        alignment: shanSeatPosition(
                          i,
                          seats.length,
                          cards: true,
                        ),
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
                        child: ShanDoBadge(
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
                if (showBanner)
                  Positioned.fill(
                    child: IgnorePointer(
                      child: Center(
                        child: ShanWinBanner(
                          key: ValueKey(
                            'banner-${hand?['id']}-${result['outcome']}',
                          ),
                          won: result['outcome'] == 'win',
                          title: result['outcome'] == 'win'
                              ? 'နိုင်သည်'
                              : 'ရှုံးသည်',
                          subtitle: result['outcome'] == 'win'
                              ? '+${result['payout']} (အကောက် ${result['fee']})'
                              : '-${(result['stake'] as int) * (result['multiplier'] as int)}',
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

  Alignment _chipOrigin(
    Object? bettorId,
    Object? viewerId,
    List<Map> seats,
    bool isBankerSelf,
  ) {
    if (bettorId == viewerId) return const Alignment(0, .72);
    if (isBankerSelf) return const Alignment(0, -.55);
    final index = seats.indexWhere((s) => s['id'] == bettorId);
    if (index < 0) return const Alignment(0, .2);
    return shanSeatPosition(index, seats.length);
  }
}

class _BankerHeader extends StatelessWidget {
  const _BankerHeader({
    required this.turn,
    required this.hand,
    required this.members,
    required this.userId,
    required this.bet,
  });
  final Map? turn;
  final Map? hand;
  final List members;
  final Object? userId;
  final Map? bet;

  @override
  Widget build(BuildContext context) {
    return Row(
      mainAxisAlignment: MainAxisAlignment.center,
      mainAxisSize: MainAxisSize.min,
      children: [
        if (turn != null) ...[
          PlayerAvatar(
            userId: turn!['banker_user_id'],
            isBot: turn!['banker_is_bot'] == true,
            radius: 19,
            backgroundColor: const Color(0xffffd76a),
          ),
          const SizedBox(width: 8),
        ],
        Text(
          turn == null
              ? 'ရှမ်းကိုးမီး'
              : 'ဒိုင် • ${shanPlayerName(members, turn!['banker_user_id'], isBot: turn!['banker_is_bot'] == true, userId: userId)}',
          style: const TextStyle(
            color: ShanPalette.gold,
            fontWeight: FontWeight.bold,
          ),
        ),
        if (turn != null &&
            turn!['banker_is_bot'] != true &&
            shanPlayerPoints(members, turn!['banker_user_id']) != null)
          Text(
            '  •  ${shanPointLabel(shanPlayerPoints(members, turn!['banker_user_id'])!)} point',
            style: const TextStyle(
              color: Color(0xffbfe6c9),
              fontSize: 10,
              fontWeight: FontWeight.bold,
            ),
          ),
        if (turn != null)
          Container(
            margin: const EdgeInsets.only(left: 8),
            padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
            decoration: BoxDecoration(
              color: const Color(0xcc0d2420),
              borderRadius: BorderRadius.circular(10),
              border: Border.all(color: ShanPalette.gold.withValues(alpha: .4)),
            ),
            child: Text(
              'လက် ${hand?['number'] ?? (turn!['hands_played'] as num? ?? 0).toInt()} / ၅',
              style: const TextStyle(
                color: ShanPalette.gold,
                fontSize: 11,
                fontWeight: FontWeight.bold,
              ),
            ),
          ),
        if (turn?['remaining_bankroll'] is num)
          Container(
            margin: const EdgeInsets.only(left: 6),
            padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
            decoration: BoxDecoration(
              color: const Color(0xcc0d2420),
              borderRadius: BorderRadius.circular(10),
              border: Border.all(color: const Color(0x66bfe6c9)),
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
            '  •  အနိုင် ${turn!['player_win_fee_percent']}%  ဒိုင်အမြတ် ${turn!['banker_profit_fee_percent']}%',
            style: const TextStyle(color: Colors.white70, fontSize: 10),
          ),
        if (turn?['player_win_target'] != null)
          Text(
            '  •  ရည်မှန်း ${turn!['player_win_target']}% (အာမမခံ)',
            style: const TextStyle(color: Colors.white70, fontSize: 10),
          ),
        if (hand?['auto_deal_at'] is num)
          Builder(
            builder: (_) {
              final left =
                  (((hand!['auto_deal_at'] as num).toInt() -
                              DateTime.now().millisecondsSinceEpoch) /
                          1000)
                      .ceil()
                      .clamp(0, 180);
              final mine = bet != null && bet!['status'] == 'held';
              return Text(
                '  •  ${mine ? 'ဖဲဝေရန်' : 'လောင်းရန်'} $left စက္ကန့်',
                style: TextStyle(
                  color: mine ? Colors.white70 : const Color(0xffffc9a3),
                  fontSize: 10,
                  fontWeight: mine ? FontWeight.normal : FontWeight.bold,
                ),
              );
            },
          ),
      ],
    );
  }
}

class _IdleHint extends StatelessWidget {
  const _IdleHint({
    required this.turn,
    required this.hand,
    required this.opponents,
    required this.members,
    required this.userId,
  });
  final Map? turn;
  final Map? hand;
  final List opponents;
  final List members;
  final Object? userId;

  @override
  Widget build(BuildContext context) {
    return Row(
      mainAxisAlignment: MainAxisAlignment.center,
      children: [
        if (opponents.isNotEmpty)
          ...opponents
              .take(3)
              .map(
                (player) => Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 5),
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      PlayerAvatar(
                        userId: player['user_id'],
                        isBot: player['is_bot'] == true,
                        radius: 11,
                        backgroundColor: const Color(0xffffd38c),
                      ),
                      Text(
                        '${shanPlayerName(members, player['user_id'], isBot: player['is_bot'] == true, userId: userId)} • ${player['card_count']} ချပ်',
                        style: const TextStyle(
                          color: Colors.white70,
                          fontSize: 10,
                        ),
                      ),
                      if (player['is_bot'] != true &&
                          shanPlayerPoints(members, player['user_id']) != null)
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
                : (hand!['status'] == 'settled' &&
                          (turn!['hands_played'] as num? ?? 0).toInt() >= 5
                      ? 'ပွဲပြီးပါပြီ — ပွဲအသစ် စတင်မည်'
                      : 'လက် ${hand!['number']} / ၅'),
            style: const TextStyle(color: Colors.white70, fontSize: 12),
          ),
      ],
    );
  }
}

class _PotChip extends StatelessWidget {
  const _PotChip({
    super.key,
    required this.stake,
    required this.label,
    required this.from,
    this.points,
  });
  final int stake;
  final String label;
  final Alignment from;
  final int? points;

  @override
  Widget build(BuildContext context) => TweenAnimationBuilder<double>(
    tween: Tween(begin: 0, end: 1),
    duration: const Duration(milliseconds: 240),
    curve: Curves.easeOutCubic,
    builder: (context, t, child) {
      final ease = Curves.easeOutBack.transform(t);
      final dy = (from.y.clamp(-1.0, 1.0)) * 56 * (1 - ease);
      final dx = (from.x.clamp(-1.0, 1.0)) * 72 * (1 - ease);
      final lift = (1 - (2 * t - 1).abs()) * 8;
      return Transform.translate(
        offset: Offset(dx, dy - lift),
        child: Opacity(
          opacity: .3 + .7 * t,
          child: Transform.scale(scale: .55 + .45 * ease, child: child),
        ),
      );
    },
    child: Padding(
      padding: const EdgeInsets.symmetric(horizontal: 10),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          ShanChipStack(stake: stake, size: 26),
          Text(
            '$label • ထိုးငွေ $stake',
            style: const TextStyle(
              color: ShanPalette.gold,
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

String _cardSlot(List cards, int index) {
  if (index >= cards.length) return 'back-$index';
  final card = cards[index];
  if (card is! Map) return 'back-$index';
  if (card['pending'] == true) return 'pending-$index';
  return '$index-${card['rank']}-${card['suit']}';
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
    if (cards.isEmpty && hiddenCount == 0) {
      return SizedBox(
        height: height,
        child: Center(
          child: Text(label, style: const TextStyle(color: Colors.white38)),
        ),
      );
    }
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
              child: ShanDealCard(
                key: ValueKey('$handId-$label-${_cardSlot(cards, i)}'),
                card: cards.isEmpty ? null : cards[i] as Map,
                height: height,
                delayIndex: i + dealOffset,
                flipToFace: cards.isNotEmpty,
              ),
            ),
        ],
      ),
    );
  }
}
