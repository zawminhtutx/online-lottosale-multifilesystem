import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../services/sound_service.dart';
import '../widgets/playing_card.dart';
import 'table_seat_layout.dart';

/// Deals a hand around the table a card at a time, starting at the middle of the felt.
/// The actual cards are already held by the server; these backs are only the dealing animation.
class RussianDealAnimation extends StatefulWidget {
  const RussianDealAnimation({
    super.key,
    required this.seatUserIds,
    required this.userId,
    required this.onDone,
    this.sound = true,
  });

  final List seatUserIds;
  final Object? userId;
  final VoidCallback onDone;
  final bool sound;

  @override
  State<RussianDealAnimation> createState() => _RussianDealAnimationState();
}

class _RussianDealAnimationState extends State<RussianDealAnimation>
    with SingleTickerProviderStateMixin {
  static const _cardsPerSeat = 13;
  static const _gap = 18.0;
  static const _flight = 160.0;
  late final int _seatCount = math.max(1, widget.seatUserIds.length).toInt();
  late final AnimationController _controller = AnimationController(
    vsync: this,
    duration: Duration(
      milliseconds: ((_seatCount * _cardsPerSeat - 1) * _gap + _flight).round(),
    ),
  );
  int _lastSoundIndex = -1;

  @override
  void initState() {
    super.initState();
    _controller
      ..addStatusListener((status) {
        if (status == AnimationStatus.completed) widget.onDone();
      })
      ..addListener(_tickSound)
      ..forward();
  }

  void _tickSound() {
    if (!widget.sound) return;
    final elapsed = _controller.value * _controller.duration!.inMilliseconds;
    final index = (elapsed / _gap).floor();
    if (index == _lastSoundIndex || index < 0) return;
    _lastSoundIndex = index;
    // One flick+drop every few cards so a full table deal stays audible without clipping.
    if (index % 4 == 0) unawaited(SoundService.instance.dealCards());
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    if (widget.seatUserIds.isEmpty) return const SizedBox.shrink();
    return Positioned.fill(
      child: IgnorePointer(
        child: AnimatedBuilder(
          animation: _controller,
          builder: (context, _) => LayoutBuilder(
            builder: (context, bounds) {
              final elapsed =
                  _controller.value * _controller.duration!.inMilliseconds;
              final width = bounds.maxWidth;
              final height = bounds.maxHeight;
              final others = widget.seatUserIds
                  .where((id) => id != widget.userId)
                  .toList();
              final total = _seatCount * _cardsPerSeat;
              final cards = <Widget>[];
              for (var sequence = 0; sequence < total; sequence++) {
                final progress = ((elapsed - sequence * _gap) / _flight).clamp(
                  0.0,
                  1.0,
                );
                if (progress <= 0 || progress >= 1) continue;
                final seat = sequence % _seatCount;
                final destination = widget.seatUserIds[seat] == widget.userId
                    ? _ownTierTarget(sequence ~/ _seatCount, width, height)
                    : _opponentTarget(
                        others.indexOf(widget.seatUserIds[seat]),
                        others.length,
                        width,
                        height,
                      );
                final eased = Curves.easeInOutCubic.transform(progress);
                final point = Offset.lerp(
                  Offset(width * .5, height * .47),
                  destination,
                  eased,
                )!;
                cards.add(
                  Positioned(
                    left: point.dx - 13,
                    top: point.dy - 18,
                    child: Transform.rotate(
                      angle: (1 - progress) * (seat.isEven ? -.16 : .16),
                      child: _cardBack(),
                    ),
                  ),
                );
              }
              return Stack(clipBehavior: Clip.none, children: cards);
            },
          ),
        ),
      ),
    );
  }

  // Deal the local hand directly into the same three lanes the player will arrange, rather than
  // piling all thirteen animated cards on one point at the foot of the table.
  Offset _ownTierTarget(int ordinal, double width, double height) {
    final tier = ordinal < 3
        ? 0
        : ordinal < 8
        ? 1
        : 2;
    final index = tier == 0
        ? ordinal
        : tier == 1
        ? ordinal - 3
        : ordinal - 8;
    final count = tier == 0 ? 3 : 5;
    final step = math.min(28.0, width * .055);
    final spot = cardsBesideAvatar(
      Alignment.bottomCenter,
      viewer: true,
      close: true,
    );
    final x = (spot.x + 1) * width / 2 + (index - (count - 1) / 2) * step;
    final y = (spot.y + 1) * height / 2 + (tier - 1) * height * .035;
    return Offset(x, y);
  }

  Offset _opponentTarget(int index, int count, double width, double height) {
    final rim = tableOpponentSeat(index, count);
    final felt = cardsBesideAvatar(rim, close: true);
    return Offset((felt.x + 1) * width / 2, (felt.y + 1) * height / 2);
  }

  Widget _cardBack() => const PlayingCardBack(height: 36);
}
