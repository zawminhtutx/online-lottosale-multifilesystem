import 'package:flutter/material.dart';

import '../widgets/shan/shan_card.dart';
import '../widgets/shan/shan_chip_stack.dart';
import '../widgets/shan/shan_palette.dart';
import 'shan_seats.dart';

/// Visual replay of an already settled catch; never moves money itself.
class ShanCatchAnimation extends StatefulWidget {
  const ShanCatchAnimation({
    super.key,
    required this.event,
    required this.userId,
    required this.members,
    this.bankerId,
  });
  final Map event;
  final Object? userId;
  final List members;
  final Object? bankerId;
  static Duration durationFor(Map event) {
    final batch = event['batch'];
    if (batch is List && batch.isNotEmpty)
      return Duration(milliseconds: batch.length * 3500 + 16200);
    return event['single_opponent'] == true
        ? const Duration(seconds: 15)
        : const Duration(milliseconds: 5200);
  }

  @override
  State<ShanCatchAnimation> createState() => _ShanCatchAnimationState();
}

class _ShanCatchAnimationState extends State<ShanCatchAnimation>
    with SingleTickerProviderStateMixin {
  late final AnimationController _controller;

  @override
  void initState() {
    super.initState();
    _controller = AnimationController(
      vsync: this,
      duration: ShanCatchAnimation.durationFor(widget.event),
    )..forward();
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  Alignment _playerPosition(Map event) {
    final batch = widget.event['batch'];
    final players = batch is List ? batch : [event];
    final seats = shanSeats(
      widget.members,
      players,
      widget.userId,
      widget.bankerId,
    );
    return shanPlayerCardsPosition(event['user_id'], widget.userId, seats);
  }

  Widget _cardRow(List cards, {bool faceDown = false, double height = 68}) =>
      Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          for (final card in cards)
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 3),
              child: ShanCardFace(
                card: faceDown ? null : (card is Map ? card : null),
                height: height,
              ),
            ),
        ],
      );

  Widget _batchFrame(List batch, double t) {
    if (t >= 1) return const SizedBox.shrink();
    final totalMs = ShanCatchAnimation.durationFor(
      widget.event,
    ).inMilliseconds.toDouble();
    final elapsed = t * totalMs;
    final paymentMs = batch.length * 3500.0;
    final collecting = ((elapsed - paymentMs - 15000) / 1200).clamp(0.0, 1.0);
    final index = (elapsed ~/ 3500).clamp(0, batch.length - 1);
    final current = batch[index] as Map;
    final processing = elapsed < paymentMs;
    final within = ((elapsed - index * 3500) / 3500).clamp(0.0, 1.0);
    final progress = Curves.easeInOut.transform(
      ((within - .2) / .6).clamp(0.0, 1.0),
    );
    final banker = widget.bankerId == widget.userId
        ? const Alignment(0, .56)
        : const Alignment(0, -.60);
    final player = _playerPosition(current);
    final won = current['outcome'] == 'win';
    final chipPosition = Alignment.lerp(
      won ? banker : player,
      won ? player : banker,
      progress,
    )!;
    final amount = current['amount'];
    return Stack(
      children: [
        Align(
          alignment: banker,
          child: Opacity(
            opacity: 1 - collecting,
            child: Transform.translate(
              offset: Offset(0, -45 * collecting),
              child: _cardRow(current['banker_cards'] as List? ?? const []),
            ),
          ),
        ),
        for (final raw in batch)
          Align(
            alignment: _playerPosition(raw as Map),
            child: Opacity(
              opacity: 1 - collecting,
              child: Transform.translate(
                offset: Offset(0, -45 * collecting),
                child: _cardRow(raw['player_cards'] as List? ?? const []),
              ),
            ),
          ),
        if (processing)
          Align(
            alignment: chipPosition,
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                ShanChipStack(
                  stake: (amount as num?)?.toInt() ?? 100,
                  size: 24,
                ),
                const SizedBox(height: 4),
                Container(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 8,
                    vertical: 2,
                  ),
                  decoration: BoxDecoration(
                    color: const Color(0xdd172925),
                    borderRadius: BorderRadius.circular(12),
                  ),
                  child: Text(
                    '${won ? '+' : '-'}$amount',
                    style: const TextStyle(
                      color: ShanPalette.gold,
                      fontWeight: FontWeight.bold,
                    ),
                  ),
                ),
              ],
            ),
          ),
        if (collecting == 0)
          Align(
            alignment: const Alignment(0, -.10),
            child: Container(
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 4),
              decoration: BoxDecoration(
                color: const Color(0xdd172925),
                borderRadius: BorderRadius.circular(16),
                border: Border.all(
                  color: ShanPalette.gold.withValues(alpha: .35),
                ),
              ),
              child: Text(
                processing
                    ? '${current['caught'] == false ? 'လက်ရှင်း' : 'ဒိုင်ဖမ်း'} • #${current['user_id']} • ${won ? 'player နိုင်' : 'ဒိုင်နိုင်'}'
                    : 'ငွေရှင်းပြီး • ဖဲများကို ပြထားသည်',
                style: const TextStyle(
                  color: Colors.white,
                  fontWeight: FontWeight.bold,
                ),
              ),
            ),
          ),
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    final event = widget.event;
    final playerWins = event['outcome'] == 'win';
    final caught = event['caught'] != false;
    final banker = widget.bankerId == widget.userId
        ? const Alignment(0, .56)
        : const Alignment(0, -.55);
    final player = _playerPosition(event);
    final cards = event['banker_cards'] as List? ?? [];
    final playerCards = event['player_cards'] as List? ?? [];
    final single = event['single_opponent'] == true;
    return IgnorePointer(
      child: AnimatedBuilder(
        animation: _controller,
        builder: (context, _) {
          final t = _controller.value;
          final batch = event['batch'];
          if (batch is List && batch.isNotEmpty) return _batchFrame(batch, t);
          if (t >= 1) return const SizedBox.shrink();
          final flip = Curves.easeOut.transform(
            (t / (single ? .06 : .18)).clamp(0.0, 1.0),
          );
          final collectStart = single ? .9 : .82;
          final collect = Curves.easeIn.transform(
            ((t - collectStart) / (1 - collectStart)).clamp(0.0, 1.0),
          );
          final transfer = Curves.easeInOut.transform(
            ((t - (single ? .133 : .38)) / (single ? .1 : .36)).clamp(0.0, 1.0),
          );
          final chipPosition = Alignment.lerp(
            playerWins ? banker : player,
            playerWins ? player : banker,
            transfer,
          )!;
          final faceDown = flip < .5;
          final scaleX = ((flip - .5).abs() * 2).clamp(0.05, 1.0);
          return Stack(
            children: [
              Align(
                alignment: banker,
                child: Opacity(
                  opacity: 1 - collect,
                  child: Transform.translate(
                    offset: Offset(0, -45 * collect),
                    child: Transform(
                      alignment: Alignment.center,
                      transform: Matrix4.diagonal3Values(scaleX, 1, 1),
                      child: _cardRow(cards, faceDown: faceDown),
                    ),
                  ),
                ),
              ),
              if (single && playerCards.isNotEmpty)
                Align(
                  alignment: player,
                  child: Opacity(
                    opacity: 1 - collect,
                    child: Transform.translate(
                      offset: Offset(0, -45 * collect),
                      child: _cardRow(playerCards),
                    ),
                  ),
                ),
              if (t >= (single ? .12 : .32) && t < collectStart)
                Align(
                  alignment: chipPosition,
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      ShanChipStack(
                        stake: (event['amount'] as num?)?.toInt() ?? 100,
                        size: 24,
                      ),
                      const SizedBox(height: 4),
                      Container(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 8,
                          vertical: 2,
                        ),
                        decoration: BoxDecoration(
                          color: const Color(0xdd172925),
                          borderRadius: BorderRadius.circular(12),
                        ),
                        child: Text(
                          '${playerWins ? '+' : '-'}${event['amount']}',
                          style: const TextStyle(
                            color: ShanPalette.gold,
                            fontWeight: FontWeight.bold,
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
              if (t < collectStart)
                Align(
                  alignment: const Alignment(0, -.08),
                  child: Container(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 12,
                      vertical: 4,
                    ),
                    decoration: BoxDecoration(
                      color: const Color(0xdd172925),
                      borderRadius: BorderRadius.circular(16),
                      border: Border.all(
                        color: ShanPalette.gold.withValues(alpha: .35),
                      ),
                    ),
                    child: Text(
                      event['user_id'] == widget.userId
                          ? ('${caught ? 'ဒိုင်ဖမ်း' : 'လက်ရှင်း'} — ${playerWins ? 'သင်နိုင်သည်' : 'သင်ရှုံးသည်'}')
                          : '${caught ? 'ဒိုင်ဖမ်း' : 'လက်ရှင်း'} #${event['user_id']} • ${playerWins ? 'player နိုင်' : 'ဒိုင်နိုင်'}',
                      style: const TextStyle(
                        color: Colors.white,
                        fontWeight: FontWeight.bold,
                      ),
                    ),
                  ),
                ),
            ],
          );
        },
      ),
    );
  }
}
