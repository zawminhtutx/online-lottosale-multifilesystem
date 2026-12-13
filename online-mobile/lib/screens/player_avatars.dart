/// House boy / man avatars for Game Room lists. Picked by user id so the same
/// player keeps the same face across Online / lobby screens.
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
