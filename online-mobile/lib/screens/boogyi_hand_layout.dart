import 'package:flutter/material.dart';

import '../widgets/playing_card.dart';
import 'table_seat_layout.dart';

/// Overlapping ဘူကြီး hand: top row (1 or 2) behind bottom row of 3 — matches rashin.jpg.
class BoogyiHandLayout extends StatelessWidget {
  const BoogyiHandLayout({
    super.key,
    this.top = const [],
    this.bottom = const [],
    this.cardHeight = 52,
    this.faceDown = false,
    this.onTap,
    this.poke,
    this.handLabel,
    this.doubled = false,
    this.mult = 1,
    this.compact = false,
  });

  final List top;
  final List bottom;
  final double cardHeight;
  final bool faceDown;
  final VoidCallback? onTap;
  final int? poke;

  /// e.g. ဘူကြီး / ဘူးလေး — overrides "$poke ပေါက်" when set.
  final String? handLabel;
  final bool doubled;
  final int mult;
  final bool compact;

  @override
  Widget build(BuildContext context) {
    final topCards = top.whereType<Map>().toList();
    final bottomCards = bottom.whereType<Map>().toList();
    final overlap = cardHeight * .42;
    final width = cardHeight * .72 * 3.1;
    final showBadge = handLabel != null || poke != null || doubled || mult > 1;
    final height = cardHeight * 1.55 + (showBadge ? 22 : 0);
    final label = handLabel ?? (poke != null ? '$poke ပေါက်' : null);
    final multLabel = mult >= 5 ? 'x5' : (mult >= 2 || doubled ? 'x2' : null);
    return GestureDetector(
      onTap: onTap,
      child: SizedBox(
        width: width,
        height: height,
        child: Stack(
          alignment: Alignment.topCenter,
          clipBehavior: Clip.none,
          children: [
            if (topCards.isNotEmpty)
              Positioned(
                top: 0,
                child: _row(topCards, cardHeight * (compact ? .9 : 1)),
              ),
            if (bottomCards.isNotEmpty)
              Positioned(top: overlap, child: _row(bottomCards, cardHeight)),
            if (multLabel != null)
              Positioned(
                right: 0,
                top: overlap + cardHeight * .35,
                child: Container(
                  width: 28,
                  height: 28,
                  alignment: Alignment.center,
                  decoration: BoxDecoration(
                    shape: BoxShape.circle,
                    gradient: LinearGradient(
                      colors: mult >= 5
                          ? const [Color(0xffff6b7a), Color(0xffbe394d)]
                          : const [Color(0xffffb347), Color(0xffff7a18)],
                    ),
                    border: Border.all(color: Colors.white, width: 1.5),
                  ),
                  child: Text(
                    multLabel,
                    style: const TextStyle(
                      color: Colors.white,
                      fontSize: 11,
                      fontWeight: FontWeight.w900,
                    ),
                  ),
                ),
              ),
            if (label != null)
              Positioned(
                bottom: 0,
                child: Container(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 14,
                    vertical: 3,
                  ),
                  decoration: BoxDecoration(
                    borderRadius: BorderRadius.circular(16),
                    gradient: const LinearGradient(
                      colors: [Color(0xffe8c15a), Color(0xffc9942a)],
                    ),
                    border: Border.all(color: Colors.white70),
                  ),
                  child: Text(
                    label,
                    style: const TextStyle(
                      color: Colors.white,
                      fontWeight: FontWeight.w800,
                      fontSize: 12,
                    ),
                  ),
                ),
              ),
          ],
        ),
      ),
    );
  }

  Widget _row(List<Map> cards, double height) {
    final step = height * .52;
    final width = step * (cards.length - 1) + height * .72;
    return SizedBox(
      width: width,
      height: height,
      child: Stack(
        children: [
          for (var i = 0; i < cards.length; i++)
            Positioned(
              left: i * step,
              child: faceDown
                  ? PlayingCardView(card: null, height: height)
                  : PlayingCardView(card: cards[i], height: height),
            ),
        ],
      ),
    );
  }
}

/// Seats around the oval felt edge (viewer at bottom).
Alignment boogyiSeatPosition(int index, int count) =>
    tableOpponentSeat(index, count);
