// A room's clock, as both the table and the room list read it. The hours are paid for when the room
// opens and the room shuts itself when they run out, so the number on screen is what the player
// paid for — it has to count down the way a clock does, not jump or go backwards past zero.
import 'package:flutter_test/flutter_test.dart';
import 'package:online_lotto_mobile/screens/shan_room_detail_screen.dart';

void main() {
  test('minutes and seconds under an hour, hours above it', () {
    expect(shanClock(0), '00:00');
    expect(shanClock(9 * 1000), '00:09');
    expect(shanClock(90 * 1000), '01:30');
    expect(shanClock(59 * 60 * 1000 + 59 * 1000), '59:59');
    expect(shanClock(60 * 60 * 1000), '1:00:00');
    expect(shanClock(2 * 60 * 60 * 1000 + 3 * 60 * 1000 + 4 * 1000), '2:03:04');
  });

  test('part of a second is not yet the next one', () {
    // A room with 1,999 ms left has one second to go, not two: the clock rounds the way it falls.
    expect(shanClock(1999), '00:01');
    expect(shanClock(999), '00:00');
  });

  test('a day-long room still reads as hours', () {
    expect(shanClock(24 * 60 * 60 * 1000), '24:00:00');
  });
}
