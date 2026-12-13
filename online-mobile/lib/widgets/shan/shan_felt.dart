import 'package:flutter/material.dart';

import 'shan_palette.dart';

/// Green oval felt with wood + gold rail. Image asset can replace later.
class ShanFelt extends StatelessWidget {
  const ShanFelt({
    super.key,
    required this.width,
    required this.height,
    this.child,
    this.assetPath,
  });

  final double width;
  final double height;
  final Widget? child;
  final String? assetPath;

  static BoxDecoration decoration(double width, double height) => BoxDecoration(
        gradient: const RadialGradient(
          center: Alignment(0, -.28),
          radius: 1.05,
          colors: [ShanPalette.feltLight, ShanPalette.feltMid, ShanPalette.feltDeep],
        ),
        borderRadius: BorderRadius.all(Radius.elliptical(width * .5, height * .5)),
        border: Border.all(color: ShanPalette.rail, width: 7),
        boxShadow: const [
          BoxShadow(color: ShanPalette.wood, spreadRadius: 5),
          BoxShadow(color: Colors.black87, blurRadius: 22, offset: Offset(0, 8)),
        ],
      );

  @override
  Widget build(BuildContext context) {
    final radius = BorderRadius.all(Radius.elliptical(width * .5, height * .5));
    return Container(
      decoration: decoration(width, height),
      foregroundDecoration: BoxDecoration(
        borderRadius: radius,
        border: Border.all(color: ShanPalette.railDark.withValues(alpha: .45), width: 2),
      ),
      child: ClipRRect(
        borderRadius: radius,
        child: Stack(
          fit: StackFit.expand,
          children: [
            if (assetPath != null)
              Image.asset(
                assetPath!,
                fit: BoxFit.cover,
                errorBuilder: (_, __, ___) => const SizedBox.shrink(),
              ),
            // Soft vignette
            const DecoratedBox(
              decoration: BoxDecoration(
                gradient: RadialGradient(
                  center: Alignment(0, .15),
                  radius: 1.1,
                  colors: [Colors.transparent, Color(0x44000000)],
                ),
              ),
            ),
            if (child != null) child!,
          ],
        ),
      ),
    );
  }
}
