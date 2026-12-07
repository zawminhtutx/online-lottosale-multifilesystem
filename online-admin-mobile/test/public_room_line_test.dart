// What the admin reads off a public room's card. A room the admin has just opened has no banker at
// all; once somebody — or the house bot — takes the chair, the card says who it is, how far through
// its five hands the turn is, and what it has left to pay winners with. Those three come straight
// off the active turn (src/services/shan-public-rooms.js), and libsql hands booleans back as 0/1.
import 'package:flutter_test/flutter_test.dart';
import 'package:online_lotto_admin/screens/game_rooms_screen.dart';

void main() {
  test('a room with nobody in the chair says so', () {
    expect(bankerLine({'banker_is_bot': null}), 'ဒိုင် မရှိသေး');
    expect(bankerLine(<String, Object?>{}), 'ဒိုင် မရှိသေး');
  });

  test('the house bot in the chair, counted in hands and points', () {
    final line = bankerLine({'banker_is_bot': 1, 'hands_played': 3, 'remaining_bankroll': 4200});
    expect(line, contains('Bot ဒိုင်'));
    expect(line, contains('၅')); // five hands to a turn
    expect(line, contains('3'));
    expect(line, contains('4200 point'));
  });

  test('a player in the chair is told apart from the bot', () {
    expect(bankerLine({'banker_is_bot': 0, 'hands_played': 0, 'remaining_bankroll': 500}), contains('လူဒိုင်'));
    expect(bankerLine({'banker_is_bot': false, 'hands_played': 1, 'remaining_bankroll': 0}), contains('လူဒိုင်'));
    // A banker down to nothing is still shown — that is the figure the rotation turns on.
    expect(bankerLine({'banker_is_bot': true, 'hands_played': 2, 'remaining_bankroll': 0}), contains('0 point'));
  });

  test('a room says which kind of game it is', () {
    expect(roomTypeLabel('normal'), 'ရိုးရိုး');
    expect(roomTypeLabel('vip'), 'VIP');
    // Anything else is a room whose kind the server has not named: never read as the fixed-figure one.
    expect(roomTypeLabel(null), 'VIP');
  });
}
