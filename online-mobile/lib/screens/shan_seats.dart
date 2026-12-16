import 'package:flutter/material.dart';

import 'table_seat_layout.dart';

/// Keep the table and the settlement replay on the same player seats.
List<Map> shanSeats(
  List members,
  List players,
  Object? userId,
  Object? bankerId,
) {
  final seats = <Map>[];
  for (final item in [...members, ...players]) {
    if (item is! Map) continue;
    // Settlement events also have an event/bet id; their seat belongs to
    // user_id, while room members identify the player with id.
    final id = item['user_id'] ?? item['id'];
    if (id == null ||
        id == userId ||
        id == bankerId ||
        seats.any((seat) => seat['id'] == id))
      continue;
    seats.add({...item, 'id': id, if (item['is_bot'] == true) 'name': 'Bot'});
  }
  return seats.take(6).toList();
}

/// Seats name the player instead of the raw user id, so the table reads like
/// the room list. Bots keep their label and the viewer sees themselves.
String shanPlayerName(
  List members,
  Object? id, {
  bool isBot = false,
  Object? userId,
}) {
  if (isBot) return 'Bot';
  if (id != null && userId != null && id == userId) return 'သင်';
  for (final item in members) {
    if (item is! Map) continue;
    if ((item['user_id'] ?? item['id']) != id) continue;
    if (item['is_bot'] == true) return 'Bot';
    final name = '${item['name_mm'] ?? item['name'] ?? item['username'] ?? ''}'
        .trim();
    if (name.isNotEmpty) return name;
  }
  return id == null ? 'Player' : '#$id';
}

/// The game point balance the room view published for that player, or null
/// when the player is not a room member (a bot banker, for instance).
int? shanPlayerPoints(List members, Object? id) {
  int? asId(Object? value) {
    if (value is num) return value.toInt();
    return int.tryParse('$value');
  }

  final want = asId(id);
  if (want == null) return null;
  for (final item in members) {
    if (item is! Map) continue;
    if (asId(item['user_id'] ?? item['id']) != want) continue;
    if (item['points'] is num) return (item['points'] as num).toInt();
  }
  return null;
}

/// Points are grouped in thousands without pulling a locale formatter into the
/// table, which only renders values the game view supplied.
String shanPointLabel(num value) {
  final digits = value.toInt().abs().toString();
  final out = StringBuffer(value < 0 ? '-' : '');
  for (var i = 0; i < digits.length; i++) {
    if (i > 0 && (digits.length - i) % 3 == 0) out.write(',');
    out.write(digits[i]);
  }
  return out.toString();
}

Alignment shanSeatPosition(int index, int count, {bool cards = false}) =>
    tableOpponentSeat(index, count, cards: cards);

Alignment shanPlayerCardsPosition(Object? id, Object? userId, List<Map> seats) {
  if (id == userId) return const Alignment(0, .56);
  final index = seats.indexWhere((seat) => seat['id'] == id);
  return index < 0
      ? const Alignment(.58, .45)
      : shanSeatPosition(index, seats.length, cards: true);
}
