import 'package:flutter/material.dart';

import 'shan_assets.dart';
import 'shan_palette.dart';

/// Green oval felt with wood + gold rail + generated felt texture.
class ShanFelt extends StatelessWidget {
  const ShanFelt({
    super.key,
    required this.width,
    required this.height,
    this.child,
    this.assetPath = ShanAssets.felt,
  });

  final double width;
  final double height;
  final Widget? child;
  final String? assetPath;

  static BoxDecoration decoration(double width, double height) => BoxDecoration(
        image: const DecorationImage(
          image: AssetImage(ShanAssets.felt),
          fit: BoxFit.cover,
          alignment: Alignment.center,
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
        gradient: RadialGradient(
          center: const Alignment(0, .1),
          radius: 1.15,
          colors: [
            Colors.transparent,
            ShanPalette.feltDeep.withValues(alpha: .35),
          ],
        ),
      ),
      child: ClipRRect(
        borderRadius: radius,
        child: Stack(
          fit: StackFit.expand,
          children: [
            if (child != null) child!,
          ],
        ),
      ),
    );
  }
}
