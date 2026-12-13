import 'package:flutter/material.dart';

import 'shan_palette.dart';

/// Full-felt win/lose plate shown over the table after settlement.
class ShanWinBanner extends StatelessWidget {
  const ShanWinBanner({
    super.key,
    required this.won,
    required this.title,
    this.subtitle,
  });

  final bool won;
  final String title;
  final String? subtitle;

  @override
  Widget build(BuildContext context) => TweenAnimationBuilder<double>(
        tween: Tween(begin: 0, end: 1),
        duration: const Duration(milliseconds: 700),
        curve: Curves.easeOutBack,
        builder: (context, t, child) => Opacity(
          opacity: t.clamp(0.0, 1.0),
          child: Transform.scale(scale: .75 + .25 * t, child: child),
        ),
        child: Container(
          margin: const EdgeInsets.symmetric(horizontal: 28),
          padding: const EdgeInsets.symmetric(horizontal: 22, vertical: 14),
          decoration: BoxDecoration(
            gradient: LinearGradient(
              begin: Alignment.topLeft,
              end: Alignment.bottomRight,
              colors: won
                  ? const [Color(0xf01a5c34), ShanPalette.bannerWin]
                  : const [Color(0xf07a2222), ShanPalette.bannerLose],
            ),
            borderRadius: BorderRadius.circular(18),
            border: Border.all(
              color: won ? ShanPalette.gold : const Color(0xffff8a80),
              width: 1.8,
            ),
            boxShadow: [
              BoxShadow(
                color: (won ? ShanPalette.gold : const Color(0xffff5252)).withValues(alpha: .35),
                blurRadius: 22,
              ),
              const BoxShadow(color: Colors.black54, blurRadius: 12, offset: Offset(0, 6)),
            ],
          ),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(
                won ? Icons.emoji_events : Icons.sentiment_dissatisfied,
                color: won ? ShanPalette.gold : const Color(0xffffb4a9),
                size: 28,
              ),
              const SizedBox(height: 4),
              Text(
                title,
                textAlign: TextAlign.center,
                style: TextStyle(
                  color: won ? ShanPalette.gold : Colors.white,
                  fontSize: 20,
                  fontWeight: FontWeight.w900,
                ),
              ),
              if (subtitle != null) ...[
                const SizedBox(height: 4),
                Text(
                  subtitle!,
                  textAlign: TextAlign.center,
                  style: const TextStyle(color: Colors.white70, fontSize: 12),
                ),
              ],
            ],
          ),
        ),
      );
}
