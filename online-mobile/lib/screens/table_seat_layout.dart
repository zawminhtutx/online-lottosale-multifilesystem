import 'package:flutter/material.dart';

/// Opponent seats around an oval felt. The viewer always sits at the bottom.
///
/// - 1 opponent (တယောက်ထဲ + bot): face across at the far edge
/// - 2+: around the rim, skipping the viewer's bottom seat
Alignment tableOpponentSeat(int index, int count, {bool cards = false}) {
  if (count <= 0) return Alignment.center;
  final spots = _spots(count);
  final point = spots[index.clamp(0, spots.length - 1)];
  return cards ? cardsBesideAvatar(point) : point;
}

/// Hand sits beside the portrait, on the open side of the felt.
/// Points stay under the avatar, so a sideways shift keeps the cards clear of both.
/// [close] tucks the hand against the portrait (ရာရှင်). The wider step is what
/// ရှမ်းကိုးမီး and ပိုကာ already use.
Alignment cardsBesideAvatar(
  Alignment rim, {
  bool viewer = false,
  bool close = false,
}) {
  if (!close) {
    if (viewer) return const Alignment(.52, .58);
    if (rim.x.abs() < 0.22) return Alignment(.46, rim.y);
    final open = rim.x < 0 ? 0.42 : -0.42;
    return Alignment((rim.x + open).clamp(-0.78, 0.78), rim.y);
  }
  if (viewer) return const Alignment(.24, .78);
  if (rim.x.abs() < 0.22) return Alignment(rim.x >= 0 ? .24 : -.24, rim.y);
  final open = rim.x < 0 ? 0.24 : -0.24;
  return Alignment((rim.x + open).clamp(-0.86, 0.86), rim.y);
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
