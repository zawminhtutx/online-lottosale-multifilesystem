import 'package:flutter_test/flutter_test.dart';
import 'package:online_lotto_mobile/services/sound_service.dart';

void main() {
  test('shan calls 2x for a suited pair and 3x for three of a suit', () {
    expect(shanSpokenTimes([
      {'rank': '8', 'suit': 'hearts'},
      {'rank': '3', 'suit': 'hearts'},
    ]), 2);
    expect(shanSpokenTimes([
      {'rank': '8', 'suit': 'hearts'},
      {'rank': '3', 'suit': 'hearts'},
      {'rank': 'K', 'suit': 'hearts'},
    ]), 3);
    expect(shanSpokenTimes([
      {'rank': '8', 'suit': 'hearts'},
      {'rank': '8', 'suit': 'spades'},
      {'rank': '5', 'suit': 'clubs'},
    ]), 2);
    expect(shanSpokenTimes([
      {'rank': 'A', 'suit': 'spades'},
      {'rank': 'A', 'suit': 'hearts'},
      {'rank': 'A', 'suit': 'clubs'},
    ]), isNull);
  });

  test('boogyi speaks the upper poke only after the lower cards are ten', () {
    expect(boogyiSpokenFile(valid: false, boogyi: false, buLay: false, poke: 7), isNull);
    expect(boogyiSpokenFile(valid: true, boogyi: false, buLay: false, poke: 1), '၁ပေါက်.wav');
    expect(boogyiSpokenFile(valid: true, boogyi: false, buLay: false, poke: 2), '၂ပေါက်.wav');
    expect(boogyiSpokenFile(valid: true, boogyi: true, buLay: false, poke: 0), 'ဘူကြီး.wav');
    expect(boogyiSpokenFile(valid: true, boogyi: false, buLay: true, poke: 4), 'ဘူလေး.wav');
  });

  test('a banker catch says ဖမ်းမယ် and then the caught hand', () {
    expect(boogyiShowdownCalls([
      {'user_id': 1, 'seat': 0, 'is_banker': true, 'valid_bottom': true, 'poke': 5, 'delta': 400},
      {'user_id': 2, 'seat': 1, 'is_banker': false, 'valid_bottom': true, 'poke': 4, 'delta': -400},
    ], bankerId: 1), ['catch.wav', '၄ပေါက်.wav', '၅ပေါက်.wav']);
    expect(boogyiShowdownCalls([
      {'user_id': 2, 'seat': 1, 'valid_bottom': false, 'poke': 4, 'delta': -200},
    ], bankerId: 1), ['catch.wav']);
  });
}
