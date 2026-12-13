import 'package:flutter/material.dart';

import '../screens/game_assets.dart';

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
    // The reference card has a broad, uncluttered face: one rank/suit index at the top left and
    // a single large suit mark in the middle. Keeping that layout at every size makes compressed
    // hands easier to read on phones.
    final width = height * .72;
    if (card == null) return PlayingCardBack(height: height);
    final suit = _suits['${card!['suit']}'] ?? '';
    final joker =
        card!['joker'] == true || '${card!['rank']}'.toUpperCase() == 'JOKER';
    final red =
        suit == '♥' || suit == '♦' || (joker && card!['color'] == 'red');
    final ink = red ? const Color(0xffc5263a) : const Color(0xff17202e);
    final rank = joker ? 'JK' : '${card!['rank']}';
    return AnimatedContainer(
      duration: const Duration(milliseconds: 130),
      transform: Matrix4.translationValues(0, lifted ? -10 : 0, 0),
      width: width,
      height: height,
      decoration: BoxDecoration(
        color: const Color(0xfff5f5f3),
        borderRadius: BorderRadius.circular(height * .045),
        border: Border.all(
          color: lifted ? const Color(0xffffc84d) : const Color(0xffb9b8b1),
          width: lifted ? 2.5 : 1.1,
        ),
        boxShadow: [
          BoxShadow(
            color: lifted ? const Color(0x997a451b) : Colors.black45,
            blurRadius: lifted ? 7 : 3,
            offset: const Offset(1, 2),
          ),
        ],
      ),
      child: Stack(
        children: [
          if (joker && rummyJokerArtwork)
            Positioned.fill(child: _RummyJokerArtwork(red: red, height: height))
          else ...[
          Positioned(
            left: height * .075,
            top: height * .055,
            child: _corner(rank, suit, ink, height),
          ),
          Align(
            // Keep the pip below the corner index. Centering a large Unicode suit glyph vertically
            // makes its upper edge collide with the rank on short cards in a fanned hand.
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
    .2126, .7152, .0722, 0, 0,
    .2126, .7152, .0722, 0, 0,
    .2126, .7152, .0722, 0, 0,
    0, 0, 0, 1, 0,
  ]);

  @override
  Widget build(BuildContext context) => Semantics(
    label: red ? 'Red Joker' : 'Black Joker',
    child: ClipRRect(
      borderRadius: BorderRadius.circular(height * .035),
      child: LayoutBuilder(builder: (context, constraints) {
        final width = constraints.maxWidth, cardHeight = constraints.maxHeight;
        final imageWidth = width * 1152 / 375;
        final imageHeight = cardHeight * 864 / 533;
        Widget artwork = ClipRect(child: OverflowBox(
          alignment: Alignment.topLeft,
          minWidth: imageWidth, maxWidth: imageWidth,
          minHeight: imageHeight, maxHeight: imageHeight,
          child: Transform.translate(
            offset: Offset(-width * 388 / 375, -cardHeight * 165 / 533),
            child: gameAsset('assets/rummy/joker.jpeg', width: imageWidth, height: imageHeight, fit: BoxFit.fill),
          ),
        ));
        if (!red) artwork = ColorFiltered(colorFilter: _monochrome, child: artwork);
        return Stack(fit: StackFit.expand, children: [
          artwork,
          Positioned(top: height * .035, right: height * .035, child: Container(
            key: ValueKey(red ? 'rummy-red-joker' : 'rummy-black-joker'),
            width: height * .18, height: height * .18,
            decoration: BoxDecoration(color: red ? const Color(0xffc5263a) : const Color(0xff17202e),
              shape: BoxShape.circle, border: Border.all(color: Colors.white, width: .7)),
            alignment: Alignment.center,
            child: Text('J', style: TextStyle(color: Colors.white, fontSize: height * .12, height: 1, fontWeight: FontWeight.bold)),
          )),
        ]);
      }),
    ),
  );
}

class PlayingCardBack extends StatelessWidget {
  const PlayingCardBack({super.key, required this.height});
  final double height;

  @override
  Widget build(BuildContext context) => Container(
    width: height * .72,
    height: height,
    padding: EdgeInsets.all(height * .045),
    decoration: BoxDecoration(
      color: const Color(0xfff4efe4),
      borderRadius: BorderRadius.circular(height * .065),
      boxShadow: const [
        BoxShadow(color: Colors.black45, blurRadius: 3, offset: Offset(1, 2)),
      ],
    ),
    child: Container(
      decoration: BoxDecoration(
        gradient: const LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: [Color(0xffa63e50), Color(0xff762b3d)],
        ),
        borderRadius: BorderRadius.circular(height * .045),
        border: Border.all(
          color: const Color(0xffe2b7a8),
          width: height * .018,
        ),
      ),
      child: Center(
        child: Stack(
          alignment: Alignment.center,
          children: [
            Icon(
              Icons.auto_awesome,
              color: const Color(0x55ffe4c3),
              size: height * .48,
            ),
            Text(
              '♠',
              style: TextStyle(
                color: const Color(0xfff4d7b6),
                fontSize: height * .36,
                shadows: const [
                  Shadow(color: Color(0xff4b1725), blurRadius: 2),
                ],
              ),
            ),
          ],
        ),
      ),
    ),
  );
}
