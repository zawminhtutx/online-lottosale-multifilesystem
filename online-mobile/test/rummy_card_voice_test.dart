import 'package:flutter_test/flutter_test.dart';
import 'package:flutter/services.dart';
import 'package:online_lotto_mobile/services/rummy_card_voice.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  test('names all suits, ranks and both jokers in Myanmar', () {
    expect(rummyCardName({'suit': 'spades', 'rank': '7'}), 'စပိတ် ခုနစ်');
    expect(rummyCardName({'suit': 'hearts', 'rank': '9'}), 'ဟတ် ကိုး');
    expect(rummyCardName({'suit': 'diamonds', 'rank': 'A'}), 'ဒေါင့် အေ');
    expect(rummyCardName({'suit': 'clubs', 'rank': 'K'}), 'ကလပ် ကင်း');
    expect(rummyCardName({'joker': true, 'color': 'red'}), 'ဂျိုကာ အနီ');
    expect(rummyCardName({'joker': true, 'color': 'black'}), 'ဂျိုကာ အနက်');
    expect(rummyCardName({'suit': 'invalid', 'rank': '7'}), isNull);
  });
  test('voice sends only the spoken card name and stops on request', () async {
    final calls = <MethodCall>[];
    const channel = MethodChannel('lotto/card_voice');
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.setMockMethodCallHandler(channel, (call) async {
      calls.add(call);
      return call.method == 'speak' ? true : null;
    });
    final voice = RummyCardVoice();
    expect(await voice.speak({'id': 'private-id', 'suit': 'spades', 'rank': '7'}), isTrue);
    await voice.stop();
    expect(calls.map((call) => call.method), ['speak', 'stop']);
    expect(calls.first.arguments, {'text': 'စပိတ် ခုနစ်'});
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.setMockMethodCallHandler(channel, null);
  });
}
