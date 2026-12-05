import 'package:flutter/material.dart';

/// Keep the table and the settlement replay on the same player seats.
List<Map> shanSeats(List members, List players, Object? userId, Object? bankerId) {
  final seats = <Map>[];
  for (final item in [...members, ...players]) {
    if (item is! Map) continue;
    // Settlement events also have an event/bet id; their seat belongs to
    // user_id, while room members identify the player with id.
    final id = item['user_id'] ?? item['id'];
    if (id == null || id == userId || id == bankerId || seats.any((seat) => seat['id'] == id)) continue;
    seats.add({...item, 'id': id, if (item['is_bot'] == true) 'name': 'Bot'});
  }
  return seats.take(6).toList();
}

Alignment shanSeatPosition(int index, {bool cards = false}) => Alignment(
  (index.isEven ? -1 : 1) * (cards ? .58 : .94),
  (-.52 + (index ~/ 2) * .48).clamp(-.52, .65),
);

Alignment shanPlayerCardsPosition(Object? id, Object? userId, List<Map> seats) {
  if (id == userId) return const Alignment(0, .56);
  final index = seats.indexWhere((seat) => seat['id'] == id);
  return index < 0 ? const Alignment(.58, .45) : shanSeatPosition(index, cards: true);
}
