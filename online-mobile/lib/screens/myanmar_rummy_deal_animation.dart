import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../services/sound_service.dart';
import '../widgets/playing_card.dart';
import 'myanmar_rummy_table.dart';

/// Deals thirteen cards around the table the way a casino Shan table does:
/// one back at a time off the deck, a growing stack at each opponent, then the
/// viewer's own cards flip face-up. The server already holds the real cards.
class MyanmarRummyDealAnimation extends StatefulWidget {
  const MyanmarRummyDealAnimation({
    super.key,
    required this.seatUserIds,
    required this.userId,
    required this.onDone,
    this.myHand = const [],
    this.sound = true,
  });

  final List seatUserIds;
  final Object? userId;
  final List myHand;
  final VoidCallback onDone;
  final bool sound;

  @override
  State<MyanmarRummyDealAnimation> createState() =>
      _MyanmarRummyDealAnimationState();
}

class _MyanmarRummyDealAnimationState extends State<MyanmarRummyDealAnimation>
    with SingleTickerProviderStateMixin {
  static const _cardsPerSeat = 13;
  static const _gapMs = 18.0;
  static const _flightMs = 160.0;
  static const _flipMs = 220.0;

  late final int _seatCount = math.max(1, widget.seatUserIds.length).toInt();
  late final double _dealMs =
      (_seatCount * _cardsPerSeat - 1) * _gapMs + _flightMs;
  late final AnimationController _controller;
  int _lastSoundIndex = -1;
  bool _flipped = false;

  @override
  void initState() {
    super.initState();
    _controller =
        AnimationController(
            vsync: this,
            duration: Duration(milliseconds: (_dealMs + _flipMs).round()),
          )
          ..addListener(_tick)
          ..addStatusListener((status) {
            if (status == AnimationStatus.completed) widget.onDone();
          })
          ..forward();
  }

  void _tick() {
    if (!widget.sound) return;
    final elapsed = _controller.value * _controller.duration!.inMilliseconds;
    if (!_flipped && elapsed >= _dealMs) {
      _flipped = true;
      unawaited(SoundService.instance.flipCard());
      return;
    }
    final index = (elapsed / _gapMs).floor();
    if (index == _lastSoundIndex || index < 0 || elapsed >= _dealMs) return;
    _lastSoundIndex = index;
    if (index % 4 == 0) unawaited(SoundService.instance.dealCards());
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  double _progress(double elapsed, int sequence) =>
      ((elapsed - sequence * _gapMs) / _flightMs).clamp(0.0, 1.0);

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
              final viewer = widget.seatUserIds.indexWhere(
                (id) => id == widget.userId,
              );
              final total = _seatCount * _cardsPerSeat;
              final dealt = List<int>.filled(_seatCount, 0);
              final cards = <Widget>[];
              final deck = Offset(width * .5, height * .40);

              for (var sequence = 0; sequence < total; sequence++) {
                final progress = _progress(elapsed, sequence);
                if (progress <= 0) continue;
                final seat = sequence % _seatCount;
                if (progress >= 1) {
                  dealt[seat] += 1;
                  continue;
                }
                final seatId = widget.seatUserIds[seat];
                final destination = seatId == widget.userId
                    ? _viewerSlot(sequence ~/ _seatCount, width, height)
                    : _opponentTarget(
                        others.indexOf(seatId),
                        others.length,
                        width,
                        height,
                      );
                final eased = Curves.easeOutCubic.transform(progress);
                final lift = math.sin(math.pi * eased) * height * .07;
                final point = Offset.lerp(deck, destination, eased)!;
                cards.add(
                  _back(
                    point.dx,
                    point.dy - lift,
                    height: 44,
                    angle: (1 - eased) * (seat.isEven ? -.35 : .35),
                    scale: .72 + .28 * eased,
                  ),
                );
              }

              if (elapsed < _dealMs) {
                for (var i = 0; i < 3; i++) {
                  cards.add(
                    _back(deck.dx + i * 2, deck.dy - i * 1.4, height: 50),
                  );
                }
              }

              for (var seat = 0; seat < _seatCount; seat++) {
                if (dealt[seat] == 0 || seat == viewer) continue;
                final seatId = widget.seatUserIds[seat];
                final at = _opponentTarget(
                  others.indexOf(seatId),
                  others.length,
                  width,
                  height,
                );
                final stack = math.min(3, dealt[seat]);
                for (var i = 0; i < stack; i++) {
                  cards.add(
                    _back(
                      at.dx + (i - 1) * 6,
                      at.dy,
                      height: 34,
                      angle: (i - 1) * .12,
                    ),
                  );
                }
                cards.add(
                  Positioned(
                    left: at.dx - 16,
                    top: at.dy + 22,
                    width: 32,
                    child: Text(
                      '${dealt[seat]}',
                      textAlign: TextAlign.center,
                      style: const TextStyle(
                        color: Color(0xffffdc91),
                        fontSize: 11,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                  ),
                );
              }

              if (viewer >= 0) {
                final flipT = ((elapsed - _dealMs) / _flipMs).clamp(0.0, 1.0);
                for (var i = 0; i < dealt[viewer]; i++) {
                  final at = _viewerSlot(i, width, height);
                  final start = dealt[viewer] <= 1
                      ? 0.0
                      : i / dealt[viewer] * .55;
                  final local = ((flipT - start) / .45).clamp(0.0, 1.0);
                  final face = local >= .5 && i < widget.myHand.length
                      ? widget.myHand[i] as Map?
                      : null;
                  final scaleX = ((local - .5).abs() * 2).clamp(0.06, 1.0);
                  cards.add(
                    Positioned(
                      left: at.dx - 22,
                      top: at.dy - 30,
                      child: Transform(
                        alignment: Alignment.center,
                        transform: Matrix4.diagonal3Values(
                          local == 0 ? 1 : scaleX,
                          1,
                          1,
                        ),
                        child: PlayingCardView(
                          card: face,
                          height: math.min(72, height * .2),
                          rummyJokerArtwork: true,
                        ),
                      ),
                    ),
                  );
                }
              }

              return Stack(
                clipBehavior: Clip.none,
                children: [
                  ...cards,
                  Positioned(
                    left: 0,
                    right: 0,
                    top: height * .08,
                    child: const Text(
                      'ဖဲဝေနေသည်…',
                      textAlign: TextAlign.center,
                      style: TextStyle(
                        color: Color(0xffffdc91),
                        fontWeight: FontWeight.w800,
                        fontSize: 14,
                        shadows: [Shadow(color: Colors.black87, blurRadius: 6)],
                      ),
                    ),
                  ),
                ],
              );
            },
          ),
        ),
      ),
    );
  }

  Widget _back(
    double x,
    double y, {
    required double height,
    double angle = 0,
    double scale = 1,
  }) => Positioned(
    left: x - height * .36,
    top: y - height * .5,
    child: Transform.rotate(
      angle: angle,
      child: Transform.scale(
        scale: scale,
        child: PlayingCardView(card: null, height: height),
      ),
    ),
  );

  Offset _viewerSlot(int index, double width, double height) {
    final cardW = math.min(46.0, (width * .88) / _cardsPerSeat);
    final left =
        (width - _cardsPerSeat * cardW) / 2 + index * cardW + cardW / 2;
    return Offset(left, height * .90);
  }

  Offset _opponentTarget(int index, int count, double width, double height) {
    if (index < 0 || count <= 0) return Offset(width * .5, height * .22);
    final alignment = rummyOpponentPosition(index, count);
    return Offset(
      width * (alignment.x + 1) / 2,
      height * (alignment.y + 1) / 2,
    );
  }
}
