import 'package:flutter/material.dart';

import 'game_assets.dart';

/// House boy / man avatars for Game Room lists and table seats. Picked by user id
/// so the same player keeps the same face across Online / lobby / tables.
class PlayerAvatars {
  static const man = 'assets/avatars/player_man.jpg';
  static const boy = 'assets/avatars/player_boy.jpg';
  static const manAlt = 'assets/avatars/player_man_alt.jpg';

  static const all = <String>[man, boy, manAlt];

  static String forUser(Object? id, {Object? username}) {
    final key = '${id ?? ''}|${username ?? ''}';
    var hash = 0;
    for (final unit in key.codeUnits) {
      hash = 0x1fffffff & (hash + unit);
      hash = 0x1fffffff & (hash + ((0x0007ffff & hash) << 10));
      hash ^= hash >> 6;
    }
    hash = 0x1fffffff & (hash + ((0x03ffffff & hash) << 3));
    hash ^= hash >> 11;
    hash = 0x1fffffff & (hash + ((0x00003fff & hash) << 15));
    return all[hash.abs() % all.length];
  }
}

/// Circular face used on every card-game table seat.
class PlayerAvatar extends StatelessWidget {
  const PlayerAvatar({
    super.key,
    this.userId,
    this.username,
    this.isBot = false,
    this.radius = 16,
    this.backgroundColor = const Color(0xffd0a75f),
  });

  final Object? userId;
  final Object? username;
  final bool isBot;
  final double radius;
  final Color backgroundColor;

  @override
  Widget build(BuildContext context) {
    final image = isBot
        ? gameAssetImage('assets/shan/dealer.png')
        : gameAssetImage(PlayerAvatars.forUser(userId, username: username));
    return CircleAvatar(
      radius: radius,
      backgroundColor: backgroundColor,
      backgroundImage: image,
    );
  }
}
