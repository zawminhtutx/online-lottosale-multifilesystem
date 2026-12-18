// The frame both apps put around their content: phone width for a dashboard on a wide screen,
// the whole display for a game.  This is the code main.dart actually calls.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:online_lotto_mobile/screens/game_rooms_shell.dart';

void main() {
  const phonePortrait = Size(393, 853);
  const phoneLandscape = Size(853, 393);
  const tabletPortrait = Size(800, 1280);

  test('a dashboard keeps to phone width on a wide screen', () {
    expect(GameRoomsShell.frameWidth(tabletPortrait, false), 480);
    expect(GameRoomsShell.frameConstraints(tabletPortrait, false).maxWidth, 480);
    // A narrow phone is already under the limit and is left alone.
    expect(GameRoomsShell.frameWidth(phonePortrait, false), 393);
  });

  test('a dashboard in landscape takes the display', () {
    expect(GameRoomsShell.frameWidth(phoneLandscape, false), 853);
    expect(GameRoomsShell.frameConstraints(phoneLandscape, false).maxWidth, double.infinity);
  });

  // The bug this fixes: the game asks for landscape as it opens, and for a frame or two the
  // window still reports the portrait size.  Deciding on orientation alone left the game boxed
  // at 480 with the dashboard's grey band down each side.
  test('a game takes the display even while the window still reads portrait', () {
    expect(GameRoomsShell.frameWidth(phonePortrait, true), 393);
    expect(GameRoomsShell.frameConstraints(phonePortrait, true).maxWidth, double.infinity);
    expect(GameRoomsShell.frameWidth(tabletPortrait, true), 800);
    expect(GameRoomsShell.frameConstraints(tabletPortrait, true).maxWidth, double.infinity);
  });

  test('the flag starts down, so an ordinary screen is framed as before', () {
    expect(GameRoomsShell.fullBleed.value, isFalse);
  });
}
