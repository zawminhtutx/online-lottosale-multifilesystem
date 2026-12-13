import 'package:flutter/material.dart';

import 'shan_palette.dart';

/// Code-drawn Shan card face/back. Optional PNG path can replace paint later
/// without changing call sites (`assetPath` / `backAssetPath`).
class ShanCardFace extends StatelessWidget {
  const ShanCardFace({
    super.key,
    required this.card,
    required this.height,
    this.lifted = false,
    this.assetPath,
  });

  /// `null` draws the card back.
  final Map? card;
  final double height;
  final bool lifted;
  final String? assetPath;

  static const suits = {
    'spades': '♠',
    'hearts': '♥',
    'diamonds': '♦',
    'clubs': '♣',
  };

  double get width => height * .72;

  @override
  Widget build(BuildContext context) {
    if (card == null) {
      return ShanCardBack(height: height, assetPath: assetPath);
    }
    if (assetPath != null) {
      return _framed(
        child: Image.asset(assetPath!, fit: BoxFit.cover, errorBuilder: (_, __, ___) => _paintedFace()),
      );
    }
    return _framed(child: _paintedFace());
  }

  Widget _framed({required Widget child}) {
    final radius = BorderRadius.circular(height * .055);
    return AnimatedContainer(
      duration: const Duration(milliseconds: 120),
      width: width,
      height: height,
      transform: Matrix4.translationValues(0, lifted ? -8 : 0, 0),
      decoration: BoxDecoration(
        borderRadius: radius,
        border: Border.all(
          color: lifted ? ShanPalette.gold : const Color(0xffd4c49a),
          width: lifted ? 2.2 : 1.2,
        ),
        boxShadow: [
          BoxShadow(
            color: lifted ? const Color(0x997a451b) : Colors.black54,
            blurRadius: lifted ? 8 : 4,
            offset: const Offset(1, 2),
          ),
        ],
      ),
      child: ClipRRect(borderRadius: radius, child: child),
    );
  }

  Widget _paintedFace() {
    final suit = suits['${card!['suit']}'] ?? '';
    final joker = card!['joker'] == true || '${card!['rank']}'.toUpperCase() == 'JOKER';
    final red = suit == '♥' || suit == '♦' || (joker && card!['color'] == 'red');
    final ink = red ? ShanPalette.crimson : ShanPalette.ink;
    final rank = joker ? 'JK' : '${card!['rank']}';
    return ColoredBox(
      color: ShanPalette.cream,
      child: Stack(
        children: [
          // Subtle gold edge inset
          Positioned.fill(
            child: DecoratedBox(
              decoration: BoxDecoration(
                border: Border.all(color: ShanPalette.goldSoft.withValues(alpha: .35), width: 1),
              ),
            ),
          ),
          Positioned(
            left: height * .07,
            top: height * .045,
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Text(
                  rank,
                  style: TextStyle(
                    color: ink,
                    fontSize: height * .28,
                    height: .9,
                    fontWeight: FontWeight.w900,
                  ),
                ),
                if (suit.isNotEmpty)
                  Text(
                    suit,
                    style: TextStyle(
                      color: ink,
                      fontSize: height * .18,
                      height: .9,
                      fontWeight: FontWeight.w800,
                    ),
                  ),
              ],
            ),
          ),
          Align(
            alignment: const Alignment(0.05, 0.35),
            child: joker
                ? RotatedBox(
                    quarterTurns: 3,
                    child: Text(
                      'JOKER',
                      style: TextStyle(
                        color: ink,
                        fontSize: height * .16,
                        fontWeight: FontWeight.w900,
                      ),
                    ),
                  )
                : Text(
                    suit,
                    style: TextStyle(
                      color: ink,
                      fontSize: height * .5,
                      height: 1,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
          ),
        ],
      ),
    );
  }
}

class ShanCardBack extends StatelessWidget {
  const ShanCardBack({super.key, required this.height, this.assetPath});
  final double height;
  final String? assetPath;

  @override
  Widget build(BuildContext context) {
    final width = height * .72;
    final radius = BorderRadius.circular(height * .055);
    if (assetPath != null) {
      return Container(
        width: width,
        height: height,
        decoration: BoxDecoration(
          borderRadius: radius,
          border: Border.all(color: ShanPalette.goldSoft, width: 1.4),
          boxShadow: const [BoxShadow(color: Colors.black54, blurRadius: 4, offset: Offset(1, 2))],
        ),
        child: ClipRRect(
          borderRadius: radius,
          child: Image.asset(assetPath!, fit: BoxFit.cover, errorBuilder: (_, __, ___) => _paint(width, height, radius)),
        ),
      );
    }
    return _paint(width, height, radius);
  }

  Widget _paint(double width, double height, BorderRadius radius) => Container(
        width: width,
        height: height,
        padding: EdgeInsets.all(height * .04),
        decoration: BoxDecoration(
          color: ShanPalette.cream,
          borderRadius: radius,
          boxShadow: const [BoxShadow(color: Colors.black54, blurRadius: 4, offset: Offset(1, 2))],
        ),
        child: DecoratedBox(
          decoration: BoxDecoration(
            gradient: const LinearGradient(
              begin: Alignment.topLeft,
              end: Alignment.bottomRight,
              colors: [ShanPalette.backRed, ShanPalette.backRedDark],
            ),
            borderRadius: BorderRadius.circular(height * .04),
            border: Border.all(color: ShanPalette.goldSoft, width: height * .018),
          ),
          child: Center(
            child: Stack(
              alignment: Alignment.center,
              children: [
                Icon(Icons.auto_awesome, color: ShanPalette.gold.withValues(alpha: .35), size: height * .45),
                Text(
                  '♠',
                  style: TextStyle(
                    color: ShanPalette.gold,
                    fontSize: height * .34,
                    shadows: const [Shadow(color: Color(0xff4b1725), blurRadius: 2)],
                  ),
                ),
              ],
            ),
          ),
        ),
      );
}

/// Deal-from-deck + optional flip on arrival.
class ShanDealCard extends StatelessWidget {
  const ShanDealCard({
    super.key,
    required this.card,
    required this.height,
    required this.delayIndex,
    this.fromDeck = true,
    this.flipToFace = true,
  });

  final Map? card;
  final double height;
  final int delayIndex;
  final bool fromDeck;
  final bool flipToFace;

  @override
  Widget build(BuildContext context) {
    final totalMs = 520 + delayIndex * 160;
    return TweenAnimationBuilder<double>(
      tween: Tween(begin: 0, end: 1),
      duration: Duration(milliseconds: totalMs),
      curve: Curves.easeOutCubic,
      builder: (context, value, child) {
        final start = (delayIndex * 160) / totalMs;
        final local = ((value - start) / (1 - start)).clamp(0.0, 1.0);
        final fly = Curves.easeOutCubic.transform(local);
        final flipT = flipToFace && card != null
            ? Curves.easeInOut.transform(((local - .55) / .45).clamp(0.0, 1.0))
            : 1.0;
        final showFace = flipT >= .5;
        final scaleX = ((flipT - .5).abs() * 2).clamp(0.05, 1.0);
        return Opacity(
          opacity: local <= 0.01 ? 0 : 1,
          child: Transform.translate(
            offset: fromDeck ? Offset(0, -90 * (1 - fly)) : Offset.zero,
            child: Transform.scale(
              scale: .82 + .18 * fly,
              child: Transform(
                alignment: Alignment.center,
                transform: Matrix4.diagonal3Values(scaleX, 1, 1),
                child: showFace
                    ? ShanCardFace(card: card, height: height)
                    : ShanCardBack(height: height),
              ),
            ),
          ),
        );
      },
    );
  }
}
