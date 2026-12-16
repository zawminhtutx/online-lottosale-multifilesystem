import 'dart:async';

import 'package:audioplayers/audioplayers.dart';

/// ၂ဆ / ၃ဆ for a ရှမ်းကိုးမီး hand. Same suit or a pair is 2; three of one suit is 3.
/// Three of a kind is ၅ဆ and has no clip, so it stays silent.
int? shanSpokenTimes(List cards) {
  final faces = cards.whereType<Map>().toList();
  if (faces.length < 2) return null;
  final ranks = faces.map((card) => '${card['rank']}').toList();
  final suits = faces.map((card) => '${card['suit']}').toList();
  final oneRank = ranks.every((rank) => rank == ranks.first);
  if (oneRank && faces.length == 3) return null;
  if (oneRank) return 2;
  final oneSuit = suits.every((suit) => suit == suits.first);
  if (oneSuit) return faces.length >= 3 ? 3 : 2;
  if (faces.length == 3) {
    final counts = <String, int>{};
    for (final rank in ranks) {
      counts[rank] = (counts[rank] ?? 0) + 1;
    }
    if (counts.values.any((count) => count >= 2)) return 2;
  }
  return null;
}

const _myanmarDigits = ['၀', '၁', '၂', '၃', '၄', '၅', '၆', '၇', '၈', '၉'];

/// Spoken ဘူကြီး call once အောက်ဖဲ is ဆယ်ပြည့်. ဘူကြီး and ဘူးလေး name themselves;
/// otherwise the upper pair's ပေါက် (1–9).
String? boogyiSpokenFile({
  required bool valid,
  required bool boogyi,
  required bool buLay,
  int? poke,
}) {
  if (boogyi || (valid && poke == 0)) return 'ဘူကြီး.wav';
  if (!valid) return null;
  if (buLay) return 'ဘူလေး.wav';
  if (poke != null && poke >= 1 && poke <= 9)
    return '${_myanmarDigits[poke]}ပေါက်.wav';
  return null;
}

bool _flag(Object? value) => value == true || value == 1;

int? _pokeValue(Object? value) {
  if (value is num) return value.toInt();
  return int.tryParse('$value');
}

int _seatId(Map seat) {
  final id = seat['user_id'];
  if (id is num) return id.toInt();
  return int.tryParse('$id') ?? 0;
}

int _seatDelta(Map seat) {
  final delta = seat['delta'];
  if (delta is num) return delta.toInt();
  return int.tryParse('$delta') ?? 0;
}

/// Showdown calls. A banker who catches a player says ဖမ်းမယ် first, then that
/// player's ပေါက် when အောက်ဖဲ is ဆယ်ပြည့်. Other hands are called after.
List<String> boogyiShowdownCalls(Iterable seats, {required int bankerId}) {
  final rows = [
    for (final seat in seats)
      if (seat is Map) Map<Object?, Object?>.from(seat),
  ];
  bool banker(Map seat) =>
      _flag(seat['is_banker']) || (bankerId != 0 && _seatId(seat) == bankerId);
  rows.sort(
    (a, b) => (_pokeValue(a['seat']) ?? 0) - (_pokeValue(b['seat']) ?? 0),
  );
  String? call(Map seat) => boogyiSpokenFile(
    valid: _flag(seat['valid_bottom']),
    boogyi: _flag(seat['boogyi']),
    buLay: _flag(seat['bu_lay']),
    poke: _pokeValue(seat['poke']),
  );
  final files = <String>[];
  for (final seat in rows.where(
    (seat) => !banker(seat) && _seatDelta(seat) < 0,
  )) {
    files.add('catch.wav');
    final file = call(seat);
    if (file != null) files.add(file);
  }
  for (final seat in rows.where(
    (seat) => banker(seat) || _seatDelta(seat) >= 0,
  )) {
    final file = call(seat);
    if (file != null) files.add(file);
  }
  return files;
}

// The app's sound effects: the Sale screen's pattern keypad drawer (see pattern_keypad_sheet.dart)
// and the card tables — ရှမ်းကိုးမီး (shan_room_detail_screen.dart) and ဘစ်ဂျူး
// (big2_table_screen.dart), which share one set of card, chip and settlement sounds so the two
// games sound like two tables of one house.
//
// One AudioPlayer per sound, reused and restarted from the beginning on every play instead of
// created fresh each time, so rapid plays stay low-latency instead of piling up new player
// instances — and so two sounds that belong together (a card's flick and its slap) can overlap
// rather than cut each other off. Assets live under assets/sounds/ (see pubspec.yaml's assets:
// entry); the keypad's were named to match the desktop app's own sound set (client/assets/sounds)
// where the two overlap (digit_entry, recycle).
class SoundService {
  SoundService._();
  static final SoundService instance = SoundService._();

  // lowLatency mode uses SoundPool on Android instead of MediaPlayer — MediaPlayer (the default)
  // is built for a single long-lived playback session and throws MEDIA_ERROR_UNKNOWN/-SYSTEM when
  // a rapid stop()+play() cycle races its own async prepare, which a keypad tapped quickly runs
  // into almost immediately; SoundPool is the backend actually meant for short, rapid-fire SFX
  // like this and doesn't have that failure mode.
  final AudioPlayer _keyPress = AudioPlayer()
    ..setReleaseMode(ReleaseMode.stop)
    ..setPlayerMode(PlayerMode.lowLatency);
  final AudioPlayer _delete = AudioPlayer()
    ..setReleaseMode(ReleaseMode.stop)
    ..setPlayerMode(PlayerMode.lowLatency);
  final AudioPlayer _submit = AudioPlayer()
    ..setReleaseMode(ReleaseMode.stop)
    ..setPlayerMode(PlayerMode.lowLatency);
  final AudioPlayer _enter = AudioPlayer()
    ..setReleaseMode(ReleaseMode.stop)
    ..setPlayerMode(PlayerMode.lowLatency);
  final AudioPlayer _shanPrompt = AudioPlayer()
    ..setReleaseMode(ReleaseMode.stop)
    ..setPlayerMode(PlayerMode.lowLatency);
  // The card table's own sounds, shared by ရှမ်းကိုးမီး and ဘစ်ဂျူး — one player each, so a
  // deal (a flick and then a slap) or a chip landing on top of a card does not cut the other off.
  final AudioPlayer _shuffle = AudioPlayer()
    ..setReleaseMode(ReleaseMode.stop)
    ..setPlayerMode(PlayerMode.lowLatency);
  final AudioPlayer _cardDrop = AudioPlayer()
    ..setReleaseMode(ReleaseMode.stop)
    ..setPlayerMode(PlayerMode.lowLatency);
  final AudioPlayer _flipCard = AudioPlayer()
    ..setReleaseMode(ReleaseMode.stop)
    ..setPlayerMode(PlayerMode.lowLatency);
  final AudioPlayer _chips = AudioPlayer()
    ..setReleaseMode(ReleaseMode.stop)
    ..setPlayerMode(PlayerMode.lowLatency);
  final AudioPlayer _loseChips = AudioPlayer()
    ..setReleaseMode(ReleaseMode.stop)
    ..setPlayerMode(PlayerMode.lowLatency);
  final AudioPlayer _returnChips = AudioPlayer()
    ..setReleaseMode(ReleaseMode.stop)
    ..setPlayerMode(PlayerMode.lowLatency);
  final AudioPlayer _success = AudioPlayer()
    ..setReleaseMode(ReleaseMode.stop)
    ..setPlayerMode(PlayerMode.lowLatency);
  final AudioPlayer _crowd = AudioPlayer()
    ..setReleaseMode(ReleaseMode.stop)
    ..setPlayerMode(PlayerMode.lowLatency);
  final AudioPlayer _winner = AudioPlayer()
    ..setReleaseMode(ReleaseMode.stop)
    ..setPlayerMode(PlayerMode.lowLatency);
  final AudioPlayer _horn = AudioPlayer()
    ..setReleaseMode(ReleaseMode.stop)
    ..setPlayerMode(PlayerMode.lowLatency);
  // Spoken calls (ပေါက်, ဖမ်းမယ်, ၂ဆ). SoundPool, same as the card sounds, so a
  // short clip is not dropped by a MediaPlayer stop/play race.
  final AudioPlayer _voice = AudioPlayer()
    ..setReleaseMode(ReleaseMode.stop)
    ..setPlayerMode(PlayerMode.lowLatency);
  final AudioPlayer _matchOpen = AudioPlayer()
    ..setReleaseMode(ReleaseMode.stop)
    ..setPlayerMode(PlayerMode.mediaPlayer);

  Future<void> _play(AudioPlayer player, String asset) async {
    try {
      await player.stop();
    } catch (_) {
      // An idle player has nothing to stop.
    }
    try {
      await player.play(AssetSource(asset));
    } catch (_) {
      // Best-effort — a missing/unsupported audio backend on some device shouldn't block typing.
    }
  }

  // Every plain key that types into the Number/Unit field — digits, P/B/S/M/T/W/K, *, quick
  // patterns, ကူး (copy last).
  Future<void> keyPress() => _play(_keyPress, 'sounds/keybuttonpress.wav');

  // ဖြတ် (clear field).
  Future<void> delete() => _play(_delete, 'sounds/recycle.wav');

  // ထိုးမည် (adds the typed entry to the cart / long-press submits the whole sale).
  Future<void> submit() => _play(_submit, 'sounds/submit.wav');

  // ENTER.
  Future<void> enter() => _play(_enter, 'sounds/digit_entry.wav');

  // It is this reader's move at the ရှမ်းကိုးမီး table.
  Future<void> shanPrompt() => _play(_shanPrompt, 'sounds/digit_entry.wav');

  // The dealer working the deck as a table opens — under the shuffle the player is shown, which
  // runs for exactly as long as this does (screens/card_shuffle_animation.dart).
  Future<void> cardShuffle() => _play(_shuffle, 'sounds/card-shuffle.mp3');

  // The deck is no longer being worked: a player who walks off the table mid-shuffle does not carry
  // the sound of it out with them.
  Future<void> stopShuffle() async {
    try {
      await _shuffle.stop();
    } catch (_) {
      /* nothing was playing, or there is no backend */
    }
  }

  // A card landing on the felt: dealt to a seat, or played into the trick by anybody at the table.
  Future<void> cardDrop() => _play(_cardDrop, 'sounds/carddrop.mp3');

  // A card coming off the deck and turning over — ဖဲဆွဲသည်, and the first half of a deal.
  Future<void> flipCard() => _play(_flipCard, 'sounds/flipcard.mp3');

  // Chips going down on the table: a stake, whoever put it there, player or bot.
  Future<void> chips() => _play(_chips, 'sounds/chips.mp3');

  // The table taking the money: this reader lost the hand.
  Future<void> loseChips() => _play(_loseChips, 'sounds/lose-sound.mp3');

  // The table paying out: chips coming back to this reader.
  Future<void> returnChips() => _play(_returnChips, 'sounds/return-chips.mp3');

  // ဒိုပြီ — a hand that stands on the cards it was dealt, the banker's or a player's.
  Future<void> success() => _play(_success, 'sounds/success.mp3');

  // Crowd cheer under a win banner / ဒို punch.
  Future<void> crowdCheer() => _play(_crowd, 'sounds/crowd-cheers.mp3');

  // Explicit win sting for settlement when this reader won.
  Future<void> winnerFanfare() =>
      _play(_winner, 'sounds/winner-game-sound.mp3');

  // Loss horn when this reader lost the hand.
  Future<void> losingHorn() => _play(_horn, 'sounds/losing-horn.mp3');

  // Cards going out to the seats: the flick of one off the deck, then the slap of it on the felt.
  Future<void> dealCards() async {
    await flipCard();
    await Future<void>.delayed(const Duration(milliseconds: 160));
    await cardDrop();
  }

  Future<void> speak(String file) => _play(_voice, 'sounds/$file');

  // ပိုကာ: said as the draw / eat button is pressed.
  Future<void> rummyWillDraw() => speak('ဆွဲမယ်.wav');
  Future<void> rummyWillEat() => speak('စားမယ်.wav');

  // ရှမ်းကိုးမီး: ၂ဆ or ၃ဆ.
  Future<void> shanTimes(int times) => speak(times == 3 ? '၃ဆ.wav' : '၂ဆ.wav');

  // ဘူကြီး: ဒိုင် ဖမ်းမယ်.
  Future<void> boogyiCatch() => speak('catch.wav');

  /// Plays matchOpen.wav and resolves when it finishes, so the deal can start after it.
  Future<void> playMatchOpen() async {
    try {
      await _matchOpen.stop();
      final done = Completer<void>();
      final sub = _matchOpen.onPlayerComplete.listen((_) {
        if (!done.isCompleted) done.complete();
      });
      try {
        await _matchOpen.play(AssetSource('sounds/matchOpen.wav'));
        await done.future.timeout(const Duration(milliseconds: 2200));
      } finally {
        await sub.cancel();
      }
    } catch (_) {
      // A missing clip or a player that never completes must not hold the deal.
    }
  }

  Future<void> stopMatchOpen() async {
    try {
      await _matchOpen.stop();
    } catch (_) {
      /* nothing was playing */
    }
  }
}
