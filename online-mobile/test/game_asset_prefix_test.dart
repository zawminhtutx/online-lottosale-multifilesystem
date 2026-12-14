import 'package:audioplayers/audioplayers.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:online_lotto_mobile/screens/game_assets.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  tearDown(() => configureGameAssets(package: null));

  test('the user app keeps sounds in the root bundle', () {
    configureGameAssets(package: null);
    expect(gameAssetPrefix(null), 'assets/');
    expect(AudioCache.instance.prefix, 'assets/');
  });

  test('the admin app loads game sounds from the user package', () {
    configureGameAssets(package: 'online_lotto_mobile');
    expect(gameAssetPackage, 'online_lotto_mobile');
    expect(AudioCache.instance.prefix, 'packages/online_lotto_mobile/assets/');
    configureGameAssets(package: null);
    expect(gameAssetPackage, isNull);
    expect(AudioCache.instance.prefix, 'assets/');
  });
}
