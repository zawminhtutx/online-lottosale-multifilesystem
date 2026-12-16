import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../widgets/playing_card.dart';
import '../services/sound_service.dart';
import 'game_assets.dart';

// The bot dealer working the deck, over the felt, as a player comes to the table — both tables use
// it, ရှမ်းကိုးမီး (shan_room_detail_screen.dart) and ဘစ်ဂျူး (big2_table_screen.dart), so sitting
// down at either one looks and sounds the same.
//
// The deck riffles: card backs peel off alternate sides of the stack, ripple past each other and
// square up again, three times over, and then the whole stack settles and fades. It renders only
// what it is given and tells the screen when it is finished — nothing here reads or writes a game.
// The sound is assets/sounds/card-shuffle.mp3, played once at the start (services/sound_service.dart).

class CardShuffleAnimation extends StatefulWidget {
  const CardShuffleAnimation({
    super.key,
    required this.onDone,
    this.sound = true,
    this.label = 'ဒိုင် ဖဲဝှေ့နေသည်',
  });

  /// Called once the shuffle has played out, so the screen can take it off the felt.
  final VoidCallback onDone;

  /// Whether to play card-shuffle.mp3 with it — the table's own အသံပိတ် switch.
  final bool sound;

  /// What the felt says under the deck while the dealer works.
  final String label;

  /// The deck riffles and clears. It used to run the full length of card-shuffle.mp3, which
  /// left the table looking unstarted after ပွဲစမည်. The clip is stopped with the overlay.
  static const duration = Duration(milliseconds: 900);

  @override
  State<CardShuffleAnimation> createState() => _CardShuffleAnimationState();
}

class _CardShuffleAnimationState extends State<CardShuffleAnimation>
    with SingleTickerProviderStateMixin {
  // How many backs are drawn, and how many times they riffle through one another.
  static const _cards = 16;
  static const _riffles = 5.0;

  late final AnimationController _run = AnimationController(
    duration: CardShuffleAnimation.duration,
    vsync: this,
  );

  @override
  void initState() {
    super.initState();
    if (widget.sound) unawaited(SoundService.instance.cardShuffle());
    _run
      ..addStatusListener((status) {
        if (status == AnimationStatus.completed) widget.onDone();
      })
      ..forward();
  }

  @override
  void dispose() {
    if (widget.sound) unawaited(SoundService.instance.stopShuffle());
    _run.dispose();
    super.dispose();
  }

  // How far card `i` is out of the stack right now: nought in the deck, one at the far side of its
  // swing. Each card is a little behind the one under it, so the deck ripples rather than flapping
  // as one block.
  double _peel(double t, int i) {
    final phase = (t * _riffles - i / _cards) % 1.0;
    return phase < 0 ? 0 : math.sin(math.pi * phase);
  }

  @override
  Widget build(BuildContext context) => Positioned.fill(
    child: IgnorePointer(
      child: AnimatedBuilder(
        animation: _run,
        builder: (context, _) {
          final t = _run.value;
          // In at the start, out at the end: the deck is never cut off mid-swing.
          final entry = Curves.easeOutBack.transform((t / .12).clamp(0.0, 1.0));
          final exit = 1 - ((t - .86) / .14).clamp(0.0, 1.0);
          return Opacity(
            opacity: exit,
            child: ColoredBox(
              color: const Color(0x66061110),
              child: Center(
                child: Transform.scale(
                  scale: .82 + .18 * entry,
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          CircleAvatar(
                            radius: 16,
                            backgroundImage: gameAssetImage(
                              'assets/shan/dealer.png',
                            ),
                          ),
                          const SizedBox(width: 8),
                          Text(
                            widget.label,
                            style: const TextStyle(
                              color: Color(0xffffdc91),
                              fontSize: 13,
                              fontWeight: FontWeight.bold,
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: 10),
                      SizedBox(
                        width: 190,
                        height: 96,
                        child: Stack(
                          alignment: Alignment.center,
                          clipBehavior: Clip.none,
                          children: [
                            // The felt's own glow under the deck, breathing with the riffle.
                            Container(
                              width: 150,
                              height: 66,
                              decoration: BoxDecoration(
                                borderRadius: BorderRadius.circular(40),
                                boxShadow: [
                                  BoxShadow(
                                    color: const Color(0x5500100c),
                                    blurRadius: 18 + 8 * _peel(t, 0),
                                    spreadRadius: 2,
                                  ),
                                ],
                              ),
                            ),
                            for (var i = 0; i < _cards; i += 1) _back(t, i),
                          ],
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            ),
          );
        },
      ),
    ),
  );

  // One card back, peeled off its own side of the stack and on its way home.
  Widget _back(double t, int i) {
    final out = _peel(t, i);
    final left =
        i.isEven; // the deck is split in two and the halves riffle together
    final side = left ? -1.0 : 1.0;
    return Transform.translate(
      // Up the stack as well as out to the side, so the deck keeps its depth while it works.
      offset: Offset(side * 52 * out, -i * 1.3 - 10 * out),
      child: Transform.rotate(
        angle: side * .3 * out,
        child: const PlayingCardBack(height: 54),
      ),
    );
  }
}
