import 'package:flutter/material.dart';

import '../widgets/shan/shan_assets.dart';
import 'game_assets.dart';

/// Which house table this screen belongs to — each gets its own night plate + felt tint.
enum GameTableKind { shan, big2, boogyi, russian, rummy }

/// Per-game table chrome. Same wood/gold PNG, different backdrop and felt colour cast.
class GameTableTheme {
  const GameTableTheme({
    required this.nightBg,
    required this.nightMid,
    required this.background,
    this.feltTint,
  });

  final Color nightBg;
  final Color nightMid;
  final BoxDecoration background;
  /// Soft cast over the shared felt asset so games do not look identical.
  final Color? feltTint;

  ColorFilter? get feltFilter => feltTint == null
      ? null
      : ColorFilter.mode(feltTint!, BlendMode.softLight);
}

abstract final class GameTableStyle {
  static const shan = GameTableTheme(
    nightBg: Color(0xff050907),
    nightMid: Color(0xff0a140f),
    background: BoxDecoration(
      gradient: RadialGradient(
        center: Alignment(0, -.2),
        radius: 1.15,
        colors: [Color(0xff0d1a12), Color(0xff070e0a), Color(0xff030605)],
      ),
    ),
  );

  static const big2 = GameTableTheme(
    nightBg: Color(0xff041016),
    nightMid: Color(0xff0a1c24),
    background: BoxDecoration(
      gradient: RadialGradient(
        center: Alignment(0, -.2),
        radius: 1.15,
        colors: [Color(0xff0c2430), Color(0xff07141c), Color(0xff030a0e)],
      ),
    ),
    feltTint: Color(0xff3aa8c4),
  );

  static const boogyi = GameTableTheme(
    nightBg: Color(0xff060816),
    nightMid: Color(0xff10162a),
    background: BoxDecoration(
      gradient: RadialGradient(
        center: Alignment(0, -.2),
        radius: 1.15,
        colors: [Color(0xff1a2040), Color(0xff0c1022), Color(0xff05060e)],
      ),
    ),
    feltTint: Color(0xff5b6fd6),
  );

  static const russian = GameTableTheme(
    nightBg: Color(0xff10060a),
    nightMid: Color(0xff1c0c12),
    background: BoxDecoration(
      gradient: RadialGradient(
        center: Alignment(0, -.2),
        radius: 1.15,
        colors: [Color(0xff2a1218), Color(0xff14080c), Color(0xff080406)],
      ),
    ),
    feltTint: Color(0xffc45a4a),
  );

  static const rummy = GameTableTheme(
    nightBg: Color(0xff0c0a04),
    nightMid: Color(0xff1a1608),
    background: BoxDecoration(
      gradient: RadialGradient(
        center: Alignment(0, -.2),
        radius: 1.15,
        colors: [Color(0xff2a2410), Color(0xff141008), Color(0xff080604)],
      ),
    ),
    feltTint: Color(0xffd4a84a),
  );

  static GameTableTheme theme(GameTableKind kind) => switch (kind) {
        GameTableKind.shan => shan,
        GameTableKind.big2 => big2,
        GameTableKind.boogyi => boogyi,
        GameTableKind.russian => russian,
        GameTableKind.rummy => rummy,
      };

  static BoxDecoration backgroundFor(GameTableKind kind) => theme(kind).background;

  static BoxDecoration felt(GameTableKind kind, double width, double height) {
    final t = theme(kind);
    return BoxDecoration(
      image: DecorationImage(
        image: AssetImage(ShanAssets.felt, package: gameAssetPackage),
        fit: BoxFit.contain,
        alignment: Alignment.center,
        colorFilter: t.feltFilter,
      ),
      boxShadow: const [
        BoxShadow(color: Colors.black54, blurRadius: 18, offset: Offset(0, 8)),
      ],
    );
  }

  // ---- Back-compat aliases (Shan defaults) ----
  static BoxDecoration get background => shan.background;
  static BoxDecoration get shanBackground => shan.background;
  static BoxDecoration shanFelt(double width, double height) => felt(GameTableKind.shan, width, height);
}
