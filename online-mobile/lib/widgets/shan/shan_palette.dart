import 'package:flutter/material.dart';

/// Shared StudioAMK-inspired palette for Shan table + lobby (code-drawn first).
abstract final class ShanPalette {
  static const feltLight = Color(0xff1f8f55);
  static const feltMid = Color(0xff0f6b3c);
  static const feltDeep = Color(0xff084528);
  static const rail = Color(0xffc9a227);
  static const railDark = Color(0xff8a6a12);
  static const wood = Color(0xff5c3a1e);
  static const gold = Color(0xffffdc91);
  static const goldSoft = Color(0xffe3b351);
  static const ink = Color(0xff17202e);
  static const crimson = Color(0xffc5263a);
  static const cream = Color(0xfff7f3e8);
  static const backRed = Color(0xff8b1e2d);
  static const backRedDark = Color(0xff5a1220);
  static const chipRed = Color(0xffd04143);
  static const chipBlue = Color(0xff2469b3);
  static const chipGold = Color(0xffe3b351);
  static const chipGreen = Color(0xff2e9b5a);
  static const chipBlack = Color(0xff2a2a2a);
  static const bannerWin = Color(0xee1a4d2e);
  static const bannerLose = Color(0xee5b1a1a);
  // Match felt.jpg outer void — near-black green so the table does not sit on a brighter plate.
  static const nightBg = Color(0xff050907);
  static const nightMid = Color(0xff0a140f);

  static const background = BoxDecoration(
    gradient: RadialGradient(
      center: Alignment(0, -.2),
      radius: 1.15,
      colors: [Color(0xff0d1a12), Color(0xff070e0a), Color(0xff030605)],
    ),
  );
}
