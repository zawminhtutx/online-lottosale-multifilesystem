import 'package:flutter/material.dart';

/// Shared visual treatment only. Game state, cards and actions stay with each game.
abstract final class GameTableStyle {
  static const background = BoxDecoration(
    gradient: RadialGradient(center: Alignment(0, -.4), radius: 1.25,
      colors: [Color(0xff333f5d), Color(0xff181a2a), Color(0xff090d19)]),
  );

  static BoxDecoration felt(double width, double height) => BoxDecoration(
    gradient: const RadialGradient(center: Alignment(0, -.28), radius: 1,
      colors: [Color(0xff4c9bd6), Color(0xff2365a7), Color(0xff12366e)]),
    borderRadius: BorderRadius.all(Radius.elliptical(width * .5, height * .5)),
    border: Border.all(color: const Color(0xffc99b56), width: 6),
    boxShadow: const [BoxShadow(color: Color(0xff211b26), spreadRadius: 4),
      BoxShadow(color: Colors.black87, blurRadius: 22, offset: Offset(0, 8))],
  );
}
