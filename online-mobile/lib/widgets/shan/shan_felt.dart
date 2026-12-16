import 'package:flutter/material.dart';

import '../../screens/game_table_style.dart';

/// Single table surface from the felt asset (wood + gold already in the PNG).
/// [kind] tints the cloth so each game reads differently without a second rail.
class ShanFelt extends StatelessWidget {
  const ShanFelt({
    super.key,
    required this.width,
    required this.height,
    this.child,
    this.kind = GameTableKind.shan,
  });

  final double width;
  final double height;
  final Widget? child;
  final GameTableKind kind;

  static BoxDecoration decoration(
    double width,
    double height, {
    GameTableKind kind = GameTableKind.shan,
  }) => GameTableStyle.felt(kind, width, height);

  @override
  Widget build(BuildContext context) {
    return Container(
      width: width,
      height: height,
      decoration: decoration(width, height, kind: kind),
      child: child == null
          ? null
          : Padding(
              padding: EdgeInsets.symmetric(
                horizontal: width * .08,
                vertical: height * .10,
              ),
              child: child,
            ),
    );
  }
}
