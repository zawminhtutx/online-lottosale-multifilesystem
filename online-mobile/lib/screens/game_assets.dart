import 'package:flutter/material.dart';

/// Assets live in this package (`online_lotto_mobile`).
///
/// - User app (this package is the running app): leave [gameAssetPackage] null so
///   Flutter resolves `assets/...` from the root bundle.
/// - Admin app (embeds these screens as a dependency): call
///   [configureGameAssets] with `package: 'online_lotto_mobile'` so loads go to
///   `packages/online_lotto_mobile/assets/...`.
String? gameAssetPackage;

void configureGameAssets({String? package}) {
  gameAssetPackage = package;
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
