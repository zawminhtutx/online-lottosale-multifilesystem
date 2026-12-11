// The dashboard's role split, kept honest in the app: the admin opens master accounts and the
// system-wide game pages and nothing of a book; a master runs its own book, its agents and its
// users; an agent runs only its users (the sidebar in public/admin/js/app.js).
//
// This broke silently once: an `if ... else` inside the tile list literal bound its `else` to the
// nearest inner `if`, so the admin was handed every master tile (over and over) and the masters and
// agents were handed an empty dashboard. Hence the tile-by-tile lists below.
import 'package:flutter_test/flutter_test.dart';
import 'package:online_lotto_admin/screens/home_screen.dart';
import 'package:online_lotto_admin/services/session.dart';

Session signedInAs(String role, {int pointCards = 0}) =>
    Session()..user = {'role': role, 'point_card_access': pointCards};

const walletReport = 'ဂိမ်းပွိုင့်\nငွေစာရင်း';
const pointCards = 'ဂိမ်းပွိုင့် ကဒ်';
const walletRequests = 'ငွေသွင်း/ထုတ်\nတောင်းဆိုမှု';
// A master's own book: nothing here may reach the admin's dashboard.
const bookTiles = ['အရောင်း', 'အဝယ်', 'စလစ်များ', 'အပါတ်စဥ်', 'စာရင်းများ', walletRequests, 'ငွေ Transfer', 'Agents', 'Users', 'ကော်မရှင်', 'အလျော်အဆ', 'အလျော်အဆတွဲ'];

void main() {
  test('the admin opens masters and the game pages only', () {
    final tiles = dashboardTileLabels(signedInAs('admin'));
    expect(tiles, [walletReport, pointCards, 'ရှမ်းကိုးမီး', 'ဘစ်ဂျူး', 'ရာရှင်', 'ပိုကာ', 'Masters']);
    for (final leaked in bookTiles) {
      expect(tiles, isNot(contains(leaked)), reason: '$leaked belongs to a master, not the admin');
    }
  });

  test('a master runs the whole book, and sells cards once switched on', () {
    expect(dashboardTileLabels(signedInAs('master')), [
      'အရောင်း', 'အဝယ်', 'စလစ်များ', 'အပါတ်စဥ်', 'စာရင်းများ', walletRequests, 'ငွေ Transfer',
      walletReport, 'Agents', 'Users', 'ကော်မရှင်', 'အလျော်အဆ', 'အလျော်အဆတွဲ', 'Game Room',
    ]);
    expect(dashboardTileLabels(signedInAs('master', pointCards: 1)), contains(pointCards));
    // The masters and the game room are the admin's, never a master's own.
    expect(dashboardTileLabels(signedInAs('master')), isNot(contains('Masters')));
    expect(dashboardTileLabels(signedInAs('master')), contains('Game Room'));
    expect(dashboardTileLabels(signedInAs('agent')), contains('Game Room'));
    // ဘစ်ဂျူး and ရာရှင် are the house's own games, arranged by the admin alone.
    for (final game in ['ရှမ်းကိုးမီး', 'ဘစ်ဂျူး', 'ရာရှင်', 'ပိုကာ']) {
      expect(dashboardTileLabels(signedInAs('master')), isNot(contains(game)));
      expect(dashboardTileLabels(signedInAs('agent')), isNot(contains(game)));
    }
  });

  test('an agent has no agents, no purchases, no terms and no prize rates of its own', () {
    expect(dashboardTileLabels(signedInAs('agent')), [
      'အရောင်း', 'စလစ်များ', 'စာရင်းများ', walletRequests, 'ငွေ Transfer',
      walletReport, 'Users', 'ကော်မရှင်', 'အလျော်အဆတွဲ', 'Game Room',
    ]);
    // အပါတ်စဥ် belongs to the master that opens it; an agent only sells into it.
    expect(dashboardTileLabels(signedInAs('agent')), isNot(contains('အပါတ်စဥ်')));
    expect(dashboardTileLabels(signedInAs('master')), contains('အပါတ်စဥ်'));
  });

  test('every role gets a dashboard, and no tile twice', () {
    for (final role in ['admin', 'master', 'agent']) {
      final tiles = dashboardTileLabels(signedInAs(role));
      expect(tiles, isNotEmpty, reason: '$role was left with an empty dashboard');
      expect(tiles.toSet().length, tiles.length, reason: '$role sees a tile twice');
    }
  });
}
