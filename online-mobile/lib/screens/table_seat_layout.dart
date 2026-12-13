import 'package:flutter/material.dart';

/// Opponent seats around an oval felt. The viewer always sits at the bottom.
///
/// - 1 opponent (တယောက်ထဲ + bot): face across at the far edge
/// - 2+: around the rim, skipping the viewer's bottom seat
Alignment tableOpponentSeat(int index, int count, {bool cards = false}) {
  if (count <= 0) return Alignment.center;
  final spots = _spots(count);
  final point = spots[index.clamp(0, spots.length - 1)];
  return cards ? Alignment(point.x * .62, point.y * .55) : point;
}

List<Alignment> _spots(int count) {
  if (count == 1) {
    // မျက်နှာချင်းဆိုင် — far center
    return const [Alignment(0, -.92)];
  }
  if (count == 2) {
    return const [Alignment(-.92, -.55), Alignment(.92, -.55)];
  }
  if (count == 3) {
    return const [
      Alignment(-.94, -.08),
      Alignment(0, -.94),
      Alignment(.94, -.08),
    ];
  }
  if (count == 4) {
    return const [
      Alignment(-.94, .12),
      Alignment(-.55, -.92),
      Alignment(.55, -.92),
      Alignment(.94, .12),
    ];
  }
  if (count == 5) {
    return const [
      Alignment(-.94, .28),
      Alignment(-.78, -.72),
      Alignment(0, -.96),
      Alignment(.78, -.72),
      Alignment(.94, .28),
    ];
  }
  // 6 opponents — full rim except bottom-center (viewer)
  return const [
    Alignment(-.94, .42),
    Alignment(-.90, -.35),
    Alignment(-.48, -.94),
    Alignment(.48, -.94),
    Alignment(.90, -.35),
    Alignment(.94, .42),
  ];
}
