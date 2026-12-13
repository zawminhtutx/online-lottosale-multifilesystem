import 'package:flutter/material.dart';

/// Assets live in this package (`online_lotto_mobile`). The admin app embeds the
/// same Game Room screens, so every image load must name the package or the
/// admin build looks for them in `online_lotto_admin` and shows nothing.
const gameAssetPackage = 'online_lotto_mobile';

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
    );
