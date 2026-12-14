import 'package:flutter/material.dart';

import '../../screens/game_assets.dart';
import 'shan_assets.dart';
import 'shan_palette.dart';

/// Chip stack using generated PNGs (falls back to painted discs).
class ShanChipStack extends StatelessWidget {
  const ShanChipStack({
    super.key,
    required this.stake,
    this.size = 26,
    this.assetPrefix,
    this.count,
  });

  final int stake;
  final double size;
  final String? assetPrefix;
  final int? count;

  static Color colorForStake(int stake) {
    if (stake >= 50000) return ShanPalette.chipBlack;
    if (stake >= 10000) return ShanPalette.chipGold;
    if (stake >= 2000) return ShanPalette.chipGreen;
    if (stake >= 500) return ShanPalette.chipBlue;
    return ShanPalette.chipRed;
  }

  int get _n {
    if (count != null) return count!.clamp(1, 5);
    if (stake >= 10000) return 4;
    if (stake >= 2000) return 3;
    if (stake >= 500) return 2;
    return 1;
  }

  @override
  Widget build(BuildContext context) {
    final asset = ShanAssets.chipForStake(stake);
    final n = _n;
    return SizedBox(
      width: size + (n - 1) * size * .28,
      height: size + (n - 1) * 3,
      child: Stack(
        clipBehavior: Clip.none,
        children: [
          for (var i = 0; i < n; i++)
            Positioned(
              left: i * size * .28,
              bottom: i * 2.5,
              child: _ChipDisc(
                asset: asset,
                color: colorForStake(stake),
                size: size,
                label: i == n - 1 ? _short(stake) : null,
              ),
            ),
        ],
      ),
    );
  }

  String _short(int v) {
    if (v >= 1000000) return '${(v / 1000000).toStringAsFixed(v % 1000000 == 0 ? 0 : 1)}M';
    if (v >= 1000) return '${(v / 1000).toStringAsFixed(v % 1000 == 0 ? 0 : 1)}k';
    return '$v';
  }
}

class _ChipDisc extends StatelessWidget {
  const _ChipDisc({required this.asset, required this.color, required this.size, this.label});
  final String asset;
  final Color color;
  final double size;
  final String? label;

  @override
  Widget build(BuildContext context) => SizedBox(
        width: size,
        height: size,
        child: Stack(
          alignment: Alignment.center,
          children: [
            ClipOval(
              child: Image.asset(
                asset,
                package: gameAssetPackage,
                width: size,
                height: size,
                fit: BoxFit.cover,
                errorBuilder: (_, _, _) => Container(
                  width: size,
                  height: size,
                  decoration: BoxDecoration(
                    shape: BoxShape.circle,
                    color: color,
                    border: Border.all(color: Colors.white, width: size * .08),
                  ),
                ),
              ),
            ),
            if (label != null)
              Text(
                label!,
                style: TextStyle(
                  color: Colors.white,
                  fontSize: size * .22,
                  fontWeight: FontWeight.w900,
                  height: 1,
                  shadows: const [Shadow(color: Colors.black87, blurRadius: 2)],
                ),
              ),
          ],
        ),
      );
}

/// Three chips used during catch transfer.
class ShanTransferChips extends StatelessWidget {
  const ShanTransferChips({super.key, this.size = 22});
  final double size;

  @override
  Widget build(BuildContext context) => Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          for (final asset in [ShanAssets.chipRed, ShanAssets.chipBlue, ShanAssets.chipGold])
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 1),
              child: ClipOval(
                child: Image.asset(asset, package: gameAssetPackage, width: size, height: size, fit: BoxFit.cover,
                  errorBuilder: (_, _, _) => Container(
                    width: size, height: size,
                    decoration: const BoxDecoration(shape: BoxShape.circle, color: ShanPalette.chipGold),
                  )),
              ),
            ),
        ],
      );
}

/// Chip flies from [from] alignment toward [to] once on mount.
class ShanChipFly extends StatelessWidget {
  const ShanChipFly({
    super.key,
    required this.stake,
    required this.from,
    required this.to,
    this.label,
    this.duration = const Duration(milliseconds: 720),
  });

  final int stake;
  final Alignment from;
  final Alignment to;
  final String? label;
  final Duration duration;

  @override
  Widget build(BuildContext context) => TweenAnimationBuilder<double>(
        tween: Tween(begin: 0, end: 1),
        duration: duration,
        curve: Curves.easeOutCubic,
        builder: (context, t, child) {
          final align = Alignment.lerp(from, to, Curves.easeOutBack.transform(t))!;
          final lift = (1 - (2 * t - 1).abs()) * 40;
          return Align(
            alignment: align,
            child: Transform.translate(
              offset: Offset(0, -lift),
              child: Opacity(
                opacity: .35 + .65 * t,
                child: Transform.scale(scale: .65 + .35 * t, child: child),
              ),
            ),
          );
        },
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            ShanChipStack(stake: stake, size: 26),
            if (label != null)
              Text(
                label!,
                style: const TextStyle(
                  color: ShanPalette.gold,
                  fontSize: 10,
                  fontWeight: FontWeight.bold,
                ),
              ),
          ],
        ),
      );
}
