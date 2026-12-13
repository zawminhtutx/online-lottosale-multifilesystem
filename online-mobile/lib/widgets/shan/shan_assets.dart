/// Generated art for Shan / shared table chrome (not third-party clones).
abstract final class ShanAssets {
  static const felt = 'assets/shan/felt.jpg';
  static const cardBack = 'assets/shan/card_back.jpg';
  static const dealer = 'assets/shan/dealer.png';
  static const chipRed = 'assets/shan/chips/red.jpg';
  static const chipBlue = 'assets/shan/chips/blue.jpg';
  static const chipGold = 'assets/shan/chips/gold.jpg';
  static const chipGreen = 'assets/shan/chips/green.jpg';

  static String chipForStake(int stake) {
    if (stake >= 10000) return chipGold;
    if (stake >= 2000) return chipGreen;
    if (stake >= 500) return chipBlue;
    return chipRed;
  }
}
