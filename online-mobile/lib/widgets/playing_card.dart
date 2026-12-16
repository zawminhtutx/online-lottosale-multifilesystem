import 'package:flutter/material.dart';

import '../screens/game_assets.dart';
import 'shan/shan_assets.dart';
import 'shan/shan_palette.dart';

/// The common face and back used by every card game in the mobile app.
class PlayingCardView extends StatelessWidget {
  const PlayingCardView({
    super.key,
    required this.card,
    required this.height,
    this.lifted = false,
    this.pipAlignment = const Alignment(0.04, 0.38),
    this.rummyJokerArtwork = false,
  });

  /// `null` draws the card back; otherwise the server's rank/suit object is drawn face up.
  final Map? card;
  final double height;
  final bool lifted;
  final AlignmentGeometry pipAlignment;
  final bool rummyJokerArtwork;

  static const _suits = {
    'spades': '♠',
    'hearts': '♥',
    'diamonds': '♦',
    'clubs': '♣',
  };

  @override
  Widget build(BuildContext context) {
    // Cream face + gold edge — shared StudioAMK-style look across all five tables.
    final width = height * .72;
    if (card == null) return PlayingCardBack(height: height);
    final suit = _suits['${card!['suit']}'] ?? '';
    final joker =
        card!['joker'] == true || '${card!['rank']}'.toUpperCase() == 'JOKER';
    final red =
        suit == '♥' || suit == '♦' || (joker && card!['color'] == 'red');
    final ink = red ? ShanPalette.crimson : ShanPalette.ink;
    final rank = joker ? 'JK' : '${card!['rank']}';
    final radius = BorderRadius.circular(height * .055);
    return AnimatedContainer(
      duration: const Duration(milliseconds: 130),
      transform: Matrix4.translationValues(0, lifted ? -10 : 0, 0),
      width: width,
      height: height,
      decoration: BoxDecoration(
        color: ShanPalette.cream,
        borderRadius: radius,
        border: Border.all(
          color: lifted ? ShanPalette.gold : const Color(0xffd4c49a),
          width: lifted ? 2.4 : 1.2,
        ),
        boxShadow: [
          BoxShadow(
            color: lifted ? const Color(0x997a451b) : Colors.black54,
            blurRadius: lifted ? 8 : 4,
            offset: const Offset(1, 2),
          ),
        ],
      ),
      child: ClipRRect(
        borderRadius: radius,
        child: Stack(
          children: [
            Positioned.fill(
              child: DecoratedBox(
                decoration: BoxDecoration(
                  border: Border.all(
                    color: ShanPalette.goldSoft.withValues(alpha: .35),
                    width: 1,
                  ),
                ),
              ),
            ),
            if (joker && rummyJokerArtwork)
              Positioned.fill(
                child: _RummyJokerArtwork(red: red, height: height),
              )
            else ...[
              Positioned(
                left: height * .075,
                top: height * .055,
                child: _corner(rank, suit, ink, height),
              ),
              Align(
                alignment: pipAlignment,
                child: joker
                    ? RotatedBox(
                        quarterTurns: 3,
                        child: Text(
                          'JOKER',
                          style: TextStyle(
                            color: ink,
                            fontSize: height * .17,
                            fontWeight: FontWeight.w900,
                            letterSpacing: 1,
                          ),
                        ),
                      )
                    : Text(
                        suit,
                        style: TextStyle(
                          color: ink,
                          fontSize: height * .53,
                          height: 1,
                          fontWeight: FontWeight.w700,
                        ),
                      ),
              ),
            ],
          ],
        ),
      ),
    );
  }

  Widget _corner(String rank, String suit, Color ink, double height) => Column(
    mainAxisSize: MainAxisSize.min,
    children: [
      Text(
        rank,
        style: TextStyle(
          color: ink,
          fontSize: height * .30,
          height: .9,
          fontWeight: FontWeight.w900,
        ),
      ),
      if (suit.isNotEmpty)
        Text(
          suit,
          style: TextStyle(
            color: ink,
            fontSize: height * .20,
            height: .9,
            fontWeight: FontWeight.w800,
          ),
        ),
    ],
  );
}

/// The supplied photograph contains the whole card on a green table. The image is clipped at
/// display time so the original artwork stays intact and both colours use the same picture.
class _RummyJokerArtwork extends StatelessWidget {
  const _RummyJokerArtwork({required this.red, required this.height});
  final bool red;
  final double height;

  static const _monochrome = ColorFilter.matrix(<double>[
    .2126,
    .7152,
    .0722,
    0,
    0,
    .2126,
    .7152,
    .0722,
    0,
    0,
    .2126,
    .7152,
    .0722,
    0,
    0,
    0,
    0,
    0,
    1,
    0,
  ]);

  @override
  Widget build(BuildContext context) => Semantics(
    label: red ? 'Red Joker' : 'Black Joker',
    child: ClipRRect(
      borderRadius: BorderRadius.circular(height * .035),
      child: LayoutBuilder(
        builder: (context, constraints) {
          final width = constraints.maxWidth,
              cardHeight = constraints.maxHeight;
          final imageWidth = width * 1152 / 375;
          final imageHeight = cardHeight * 864 / 533;
          Widget artwork = ClipRect(
            child: OverflowBox(
              alignment: Alignment.topLeft,
              minWidth: imageWidth,
              maxWidth: imageWidth,
              minHeight: imageHeight,
              maxHeight: imageHeight,
              child: Transform.translate(
                offset: Offset(-width * 388 / 375, -cardHeight * 165 / 533),
                child: gameAsset(
                  'assets/rummy/joker.jpeg',
                  width: imageWidth,
                  height: imageHeight,
                  fit: BoxFit.fill,
                ),
              ),
            ),
          );
          if (!red)
            artwork = ColorFiltered(colorFilter: _monochrome, child: artwork);
          return Stack(
            fit: StackFit.expand,
            children: [
              artwork,
              Positioned(
                top: height * .035,
                right: height * .035,
                child: Container(
                  key: ValueKey(red ? 'rummy-red-joker' : 'rummy-black-joker'),
                  width: height * .18,
                  height: height * .18,
                  decoration: BoxDecoration(
                    color: red
                        ? const Color(0xffc5263a)
                        : const Color(0xff17202e),
                    shape: BoxShape.circle,
                    border: Border.all(color: Colors.white, width: .7),
                  ),
                  alignment: Alignment.center,
                  child: Text(
                    'J',
                    style: TextStyle(
                      color: Colors.white,
                      fontSize: height * .12,
                      height: 1,
                      fontWeight: FontWeight.bold,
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

class PlayingCardBack extends StatelessWidget {
  const PlayingCardBack({super.key, required this.height});
  final double height;

  @override
  Widget build(BuildContext context) {
    final radius = BorderRadius.circular(height * .055);
    final width = height * .72;
    return Container(
      width: width,
      height: height,
      decoration: BoxDecoration(
        borderRadius: radius,
        border: Border.all(color: ShanPalette.goldSoft, width: 1.4),
        boxShadow: const [
          BoxShadow(color: Colors.black54, blurRadius: 4, offset: Offset(1, 2)),
        ],
      ),
      child: ClipRRect(
        borderRadius: radius,
        child: Image.asset(
          ShanAssets.cardBack,
          package: gameAssetPackage,
          fit: BoxFit.cover,
          errorBuilder: (_, _, _) => ColoredBox(
            color: ShanPalette.backRedDark,
            child: Center(
              child: Text(
                '♠',
                style: TextStyle(
                  color: ShanPalette.gold,
                  fontSize: height * .34,
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
