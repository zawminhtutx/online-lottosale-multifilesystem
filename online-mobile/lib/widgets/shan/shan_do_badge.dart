import 'dart:math' as math;

import 'package:flutter/material.dart';

import 'shan_palette.dart';

/// Scale + glow punch for ဒိုပြီ.
class ShanDoBadge extends StatelessWidget {
  const ShanDoBadge({super.key, required this.label});
  final String label;

  @override
  Widget build(BuildContext context) => TweenAnimationBuilder<double>(
        tween: Tween(begin: 0, end: 1),
        duration: const Duration(milliseconds: 2600),
        builder: (context, t, child) {
          final pulse = math.sin(math.pi * t).clamp(0.0, 1.0);
          final punch = Curves.easeOutBack.transform((t * 2.6).clamp(0.0, 1.0));
          return Opacity(
            opacity: pulse,
            child: Transform.scale(
              scale: .55 + .55 * punch,
              child: child,
            ),
          );
        },
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 22, vertical: 8),
          decoration: BoxDecoration(
            gradient: const LinearGradient(
              colors: [Color(0xee5a3d0a), Color(0xee3e2d0b)],
            ),
            borderRadius: BorderRadius.circular(22),
            border: Border.all(color: ShanPalette.gold, width: 1.6),
            boxShadow: [
              BoxShadow(
                color: ShanPalette.gold.withValues(alpha: .45),
                blurRadius: 18,
              ),
              const BoxShadow(
                color: Colors.black54,
                blurRadius: 10,
                offset: Offset(0, 4),
              ),
            ],
          ),
          child: Text(
            label,
            style: const TextStyle(
              color: ShanPalette.gold,
              fontSize: 24,
              fontWeight: FontWeight.w900,
              letterSpacing: 1.2,
            ),
          ),
        ),
      );
}
