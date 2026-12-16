import 'package:flutter/services.dart';

/// Only card identities already visible to this player are passed to this service.
String? rummyCardName(Map? card) {
  if (card == null) return null;
  if (card['joker'] == true) {
    return switch (card['color']) {
      'red' => 'ဂျိုကာ အနီ',
      'black' => 'ဂျိုကာ အနက်',
      _ => null,
    };
  }
  const suits = {
    'spades': 'စပိတ်',
    'hearts': 'ဟတ်',
    'diamonds': 'ဒေါင့်',
    'clubs': 'ကလပ်',
  };
  const ranks = {
    'A': 'အေ',
    '2': 'နှစ်',
    '3': 'သုံး',
    '4': 'လေး',
    '5': 'ငါး',
    '6': 'ခြောက်',
    '7': 'ခုနစ်',
    '8': 'ရှစ်',
    '9': 'ကိုး',
    '10': 'ဆယ်',
    'J': 'ဂျက်',
    'Q': 'ကွင်း',
    'K': 'ကင်း',
  };
  final suit = suits[card['suit']], rank = ranks['${card['rank']}'];
  return suit == null || rank == null ? null : '$suit $rank';
}

class RummyCardVoice {
  static const _channel = MethodChannel('lotto/card_voice');

  Future<bool> speak(Map? card) async {
    final name = rummyCardName(card);
    if (name == null) return true;
    try {
      return await _channel.invokeMethod<bool>('speak', {'text': name}) ??
          false;
    } on PlatformException {
      return false;
    } on MissingPluginException {
      return false;
    }
  }

  Future<void> stop() async {
    try {
      await _channel.invokeMethod<void>('stop');
    } on PlatformException {
      /* The voice is optional. */
    } on MissingPluginException {
      /* Not an Android build. */
    }
  }
}
