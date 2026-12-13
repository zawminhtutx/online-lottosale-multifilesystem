import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../services/sound_service.dart';
import '../widgets/playing_card.dart';
import 'myanmar_rummy_table.dart';

/// Deals thirteen card-backs to every seat from the middle of the felt, with the
/// same flick + slap the other tables use. The server already holds the real cards.
class MyanmarRummyDealAnimation extends StatefulWidget {
  const MyanmarRummyDealAnimation({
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
  State<MyanmarRummyDealAnimation> createState() => _MyanmarRummyDealAnimationState();
}

class _MyanmarRummyDealAnimationState extends State<MyanmarRummyDealAnimation>
    with SingleTickerProviderStateMixin {
  static const _cardsPerSeat = 13;
  static const _gapMs = 52.0;
  static const _flightMs = 360.0;

  late final int _seatCount = math.max(1, widget.seatUserIds.length).toInt();
  late final AnimationController _controller;
  int _lastSoundIndex = -1;

  @override
  void initState() {
    super.initState();
    final total = _seatCount * _cardsPerSeat;
    _controller = AnimationController(
      vsync: this,
      duration: Duration(milliseconds: ((total - 1) * _gapMs + _flightMs).round()),
    )
      ..addListener(_tickSound)
      ..addStatusListener((status) {
        if (status == AnimationStatus.completed) widget.onDone();
      })
      ..forward();
    if (widget.sound) unawaited(SoundService.instance.cardShuffle());
  }

  void _tickSound() {
    if (!widget.sound) return;
    final elapsed = _controller.value * _controller.duration!.inMilliseconds;
    final index = (elapsed / _gapMs).floor();
    if (index == _lastSoundIndex || index < 0) return;
    _lastSoundIndex = index;
    if (index % 3 == 0) unawaited(SoundService.instance.dealCards());
  }

  @override
  void dispose() {
    if (widget.sound && !_controller.isCompleted) unawaited(SoundService.instance.stopShuffle());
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
          builder: (context, _) => LayoutBuilder(builder: (context, bounds) {
            final elapsed = _controller.value * _controller.duration!.inMilliseconds;
            final width = bounds.maxWidth;
            final height = bounds.maxHeight;
            final others = widget.seatUserIds.where((id) => id != widget.userId).toList();
            final total = _seatCount * _cardsPerSeat;
            final cards = <Widget>[];
            for (var sequence = 0; sequence < total; sequence++) {
              final progress = ((elapsed - sequence * _gapMs) / _flightMs).clamp(0.0, 1.0);
              if (progress <= 0 || progress >= 1) continue;
              final seat = sequence % _seatCount;
              final seatId = widget.seatUserIds[seat];
              final destination = seatId == widget.userId
                  ? Offset(width * .5 + ((sequence ~/ _seatCount) - 6) * math.min(18.0, width * .028), height * .88)
                  : _opponentTarget(others.indexOf(seatId), others.length, width, height);
              final eased = Curves.easeInOutCubic.transform(progress);
              final lift = math.sin(math.pi * eased) * height * .08;
              final point = Offset.lerp(Offset(width * .5, height * .42), destination, eased)!;
              cards.add(Positioned(
                left: point.dx - 14,
                top: point.dy - 20 - lift,
                child: Transform.rotate(
                  angle: (1 - progress) * (seat.isEven ? -.2 : .2),
                  child: Transform.scale(
                    scale: .85 + .15 * eased,
                    child: const PlayingCardView(card: null, height: 40),
                  ),
                ),
              ));
            }
            return Stack(clipBehavior: Clip.none, children: [
              Positioned.fill(child: ColoredBox(color: Colors.black.withValues(alpha: .28))),
              ...cards,
              Positioned(
                left: 0, right: 0, top: height * .36,
                child: const Text('ဖဲဝေနေသည်…', textAlign: TextAlign.center,
                    style: TextStyle(color: Color(0xffffdc91), fontWeight: FontWeight.w800, fontSize: 14)),
              ),
            ]);
          }),
        ),
      ),
    );
  }

  Offset _opponentTarget(int index, int count, double width, double height) {
    final alignment = rummyOpponentPosition(index, count);
    return Offset(
      width * (alignment.x + 1) / 2,
      height * (alignment.y + 1) / 2,
    );
  }
}
