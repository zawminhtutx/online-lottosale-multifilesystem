import 'package:flutter/material.dart';

import '../widgets/shan/shan_felt.dart';
import '../widgets/shan/shan_palette.dart';

/// Shared visual treatment only. Game state, cards and actions stay with each game.
/// All five card games (Shan / Big2 / Boogyi / Russian / Rummy) share the green felt language.
abstract final class GameTableStyle {
  static const background = ShanPalette.background;

  static BoxDecoration felt(double width, double height) => ShanFelt.decoration(width, height);

  /// Alias kept for Shan call sites.
  static BoxDecoration shanFelt(double width, double height) => felt(width, height);

  static const shanBackground = ShanPalette.background;
}
