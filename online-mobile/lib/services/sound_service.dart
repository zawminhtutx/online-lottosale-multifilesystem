import 'package:audioplayers/audioplayers.dart';

// Short key-tap sound effects for the Sale screen's pattern keypad drawer (see
// pattern_keypad_sheet.dart) — one AudioPlayer per sound, reused and restarted from the
// beginning on every play instead of created fresh each tap, so rapid key presses stay
// low-latency instead of piling up new player instances. Assets live under assets/sounds/ (see
// pubspec.yaml's assets: entry) and were named to match the desktop app's own sound set
// (client/assets/sounds) where the two overlap (digit_entry, recycle).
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
  final AudioPlayer _shanDeal = AudioPlayer()
    ..setReleaseMode(ReleaseMode.stop)
    ..setPlayerMode(PlayerMode.lowLatency);
  final AudioPlayer _shanPrompt = AudioPlayer()
    ..setReleaseMode(ReleaseMode.stop)
    ..setPlayerMode(PlayerMode.lowLatency);
  final AudioPlayer _shanChip = AudioPlayer()
    ..setReleaseMode(ReleaseMode.stop)
    ..setPlayerMode(PlayerMode.lowLatency);
  // A card going down on the ဘစ်ဂျူး table — the slap of it, whoever played it.
  final AudioPlayer _big2Play = AudioPlayer()
    ..setReleaseMode(ReleaseMode.stop)
    ..setPlayerMode(PlayerMode.lowLatency);

  Future<void> _play(AudioPlayer player, String asset) async {
    try {
      await player.stop();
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

  Future<void> shanDeal() => _play(_shanDeal, 'sounds/keybuttonpress.wav');
  Future<void> shanPrompt() => _play(_shanPrompt, 'sounds/digit_entry.wav');
  Future<void> shanChip() => _play(_shanChip, 'sounds/submit.wav');
  // Big 2: a card landing on the table. The short click of a key is the nearest thing in the
  // sound set to a card being put down, which is what the ရှမ်းကိုးမီး deal uses as well.
  Future<void> big2Play() => _play(_big2Play, 'sounds/keybuttonpress.wav');
}
