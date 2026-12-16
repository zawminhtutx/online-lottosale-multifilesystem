import 'package:flutter/material.dart';

import 'shan_seats.dart' show shanPointLabel;

// What a game of ဘစ်ဂျူး did to the player who just played it: **WIN** or **LOSE** across the table,
// what it came to, and the chips going into or out of their wallet while the figure counts to what
// it is now.
//
// It renders only what it is given. The screen decides when to show it and what the wallet held
// before the game settled (big2_table_screen.dart); the settlement itself is the server's
// (src/services/big2-settlement.js).

class Big2ResultOverlay extends StatefulWidget {
  const Big2ResultOverlay({
    super.key,
    required this.won,
    required this.delta,
    required this.fee,
    required this.cardsLeft,
    required this.walletBefore,
    required this.walletAfter,
    required this.onClose,
  });

  /// Played their last card: the game is theirs.
  final bool won;

  /// What the game came to for this player, before the house's cut: + to them, − from them.
  final int delta;

  /// The house's cut of the pot, where they won one.
  final int fee;

  /// What they were left holding — nought for the winner.
  final int cardsLeft;
  final int walletBefore;
  final int walletAfter;
  final VoidCallback onClose;

  @override
  State<Big2ResultOverlay> createState() => _Big2ResultOverlayState();
}

class _Big2ResultOverlayState extends State<Big2ResultOverlay>
    with SingleTickerProviderStateMixin {
  late final AnimationController _run = AnimationController(
    duration: const Duration(milliseconds: 1400),
    vsync: this,
  )..forward();

  @override
  void dispose() {
    _run.dispose();
    super.dispose();
  }

  // One chip for each few hundred points, so the handful that moves looks like the size of the
  // win: never fewer than three, never more than eight — a pile, not a wall.
  int get _chips {
    final size = widget.delta.abs();
    if (size == 0) return 0;
    return (size / 500).ceil().clamp(3, 8);
  }

  @override
  Widget build(BuildContext context) {
    final paid = widget.delta - widget.fee; // what the wallet actually moved by
    final gold = const Color(0xffffdc91);
    final red = const Color(0xffff8a80);
    final tone = widget.won ? gold : red;
    return Positioned.fill(
      child: GestureDetector(
        onTap: widget.onClose,
        child: ColoredBox(
          color: const Color(0xcc06110f),
          child: Center(
            child: AnimatedBuilder(
              animation: _run,
              builder: (context, _) {
                final t = Curves.easeOutCubic.transform(_run.value);
                // The wallet counts from what it held to what it holds.
                final wallet =
                    widget.walletBefore +
                    ((widget.walletAfter - widget.walletBefore) * t).round();
                return Container(
                  padding: const EdgeInsets.fromLTRB(26, 18, 26, 14),
                  decoration: BoxDecoration(
                    gradient: const RadialGradient(
                      colors: [Color(0xff14463c), Color(0xff06201b)],
                    ),
                    borderRadius: BorderRadius.circular(18),
                    border: Border.all(color: tone, width: 2),
                    boxShadow: const [
                      BoxShadow(
                        color: Colors.black54,
                        blurRadius: 18,
                        offset: Offset(0, 6),
                      ),
                    ],
                  ),
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Transform.scale(
                        scale: 0.7 + 0.3 * t,
                        child: Text(
                          widget.won ? 'WIN' : 'LOSE',
                          style: TextStyle(
                            color: tone,
                            fontSize: 44,
                            fontWeight: FontWeight.w900,
                            letterSpacing: 3,
                          ),
                        ),
                      ),
                      Text(
                        widget.won
                            ? 'ဖဲ အရင်ကုန်ပါသည်'
                            : 'ကဒ်ကျန် ${widget.cardsLeft} ချပ်',
                        style: const TextStyle(
                          color: Colors.white70,
                          fontSize: 12,
                        ),
                      ),
                      const SizedBox(height: 10),
                      Text(
                        '${widget.delta >= 0 ? '+' : '−'}${shanPointLabel(widget.delta.abs())} point',
                        style: TextStyle(
                          color: tone,
                          fontSize: 24,
                          fontWeight: FontWeight.bold,
                        ),
                      ),
                      if (widget.fee > 0)
                        Text(
                          'အကောက် ${shanPointLabel(widget.fee)} — ပွဲဝင်ကြေးမှ',
                          style: const TextStyle(
                            color: Colors.white54,
                            fontSize: 11,
                          ),
                        ),
                      const SizedBox(height: 10),
                      // The chips, going up into the wallet or down out of it, one after another.
                      SizedBox(
                        height: 34,
                        child: Row(
                          mainAxisAlignment: MainAxisAlignment.center,
                          children: [
                            for (var i = 0; i < _chips; i += 1)
                              _chip(i, t, widget.won),
                          ],
                        ),
                      ),
                      const SizedBox(height: 6),
                      Text(
                        'Wallet: ${shanPointLabel(wallet)} point',
                        style: const TextStyle(
                          color: Colors.white,
                          fontSize: 15,
                          fontWeight: FontWeight.w800,
                        ),
                      ),
                      Text(
                        '${paid >= 0 ? 'ပေါင်းထည့်' : 'နုတ်ယူ'} ${shanPointLabel(paid.abs())} point',
                        style: TextStyle(
                          color: paid >= 0 ? const Color(0xff9effc9) : red,
                          fontSize: 12,
                        ),
                      ),
                      const SizedBox(height: 4),
                      TextButton(
                        onPressed: widget.onClose,
                        child: const Text('ပိတ်မည်'),
                      ),
                    ],
                  ),
                );
              },
            ),
          ),
        ),
      ),
    );
  }

  // A chip of the house's own: it slides towards the wallet (up on a win, down on a loss) and fades
  // as it lands, each one a little after the one before it.
  Widget _chip(int index, double t, bool won) {
    final start = index / (_chips + 1);
    final own = ((t - start) / (1 - start)).clamp(0.0, 1.0);
    final travel = (won ? -1 : 1) * 26 * own;
    return Opacity(
      opacity: own == 0 ? 0 : (1 - own * .55),
      child: Transform.translate(
        offset: Offset(0, travel),
        child: Container(
          margin: const EdgeInsets.symmetric(horizontal: 3),
          width: 22,
          height: 22,
          decoration: BoxDecoration(
            shape: BoxShape.circle,
            color: won ? const Color(0xffe4b43c) : const Color(0xffb14c4c),
            border: Border.all(color: Colors.white70, width: 2),
            boxShadow: const [
              BoxShadow(
                color: Colors.black38,
                blurRadius: 2,
                offset: Offset(0, 1),
              ),
            ],
          ),
          child: const Center(
            child: Icon(Icons.circle, size: 6, color: Colors.white70),
          ),
        ),
      ),
    );
  }
}
