import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:online_lotto_mobile/screens/shan_seats.dart';

void main() {
  test('settlement cards use the same seats as players, including the bot', () {
    final seats = shanSeats(
      [{'id': 1}, {'id': 2}],
      [{'id': 99, 'user_id': 3, 'is_bot': true}, {'id': 100, 'user_id': 2}], 1, 1,
    );
    expect(seats.map((seat) => seat['id']).toList(), [2, 3]);
    expect(shanPlayerCardsPosition(2, 1, seats), shanSeatPosition(0, seats.length, cards: true));
    expect(shanPlayerCardsPosition(3, 1, seats), shanSeatPosition(1, seats.length, cards: true));
    expect(shanPlayerCardsPosition(1, 1, seats), const Alignment(0, .56));
  });
}
