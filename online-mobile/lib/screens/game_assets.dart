import 'package:audioplayers/audioplayers.dart';
import 'package:flutter/material.dart';

/// Assets live in this package (`online_lotto_mobile`).
///
/// - User app (this package is the running app): leave [gameAssetPackage] null so
///   Flutter resolves `assets/...` from the root bundle.
/// - Admin app (embeds these screens as a dependency): call
///   [configureGameAssets] with `package: 'online_lotto_mobile'` so loads go to
///   `packages/online_lotto_mobile/assets/...`.
String? gameAssetPackage;

/// Where `assets/...` is loaded from. The user app uses the root bundle.
/// The admin app embeds these screens, so sounds and pictures come from this package.
String gameAssetPrefix(String? package) =>
    package == null ? 'assets/' : 'packages/$package/assets/';

void configureGameAssets({String? package}) {
  gameAssetPackage = package;
  final cache = AudioCache.instance;
  final prefix = gameAssetPrefix(package);
  if (cache.prefix == prefix) return;
  cache.prefix = prefix;
  // The cache key is only the file name, so a clip already copied out of the
  // admin app's own sounds folder is fetched again from this package.
  cache.loadedFiles.clear();
}

ImageProvider gameAssetImage(String path) => AssetImage(path, package: gameAssetPackage);

Widget gameAsset(
  String path, {
  Key? key,
  BoxFit? fit,
  double? width,
  double? height,
}) =>
    Image.asset(
      path,
      key: key,
      package: gameAssetPackage,
      fit: fit,
      width: width,
      height: height,
      errorBuilder: (_, __, ___) => ColoredBox(
        color: const Color(0xff1a3328),
        child: SizedBox(width: width, height: height),
      ),
    );
