// Where the scan frame lands. It is not only drawn: the reader is told to look inside it, so a frame
// off the screen, or one overlapping the hint and the "ပုံမှ ဖတ်မည်" button along the bottom, would
// cost the player codes rather than help them hold the card still.
import 'dart:ui';

import 'package:flutter_test/flutter_test.dart';
import 'package:online_lotto_mobile/screens/qr_scan_screen.dart';

void main() {
  test('a square, centred across, and clear of the bar along the bottom', () {
    const size = Size(400, 800);
    final window = frameRect(size);
    expect(window.width, window.height);
    expect(window.center.dx, size.width / 2);
    expect(window.left, greaterThanOrEqualTo(0));
    expect(window.right, lessThanOrEqualTo(size.width));
    expect(window.bottom, lessThanOrEqualTo(size.height - 116), reason: 'the bottom bar is left alone');
  });

  test('a landscape or a short screen still holds the whole frame', () {
    for (final size in [const Size(800, 360), const Size(360, 200), const Size(1000, 1200)]) {
      final window = frameRect(size);
      expect(window.left, greaterThanOrEqualTo(0), reason: '$size');
      expect(window.top, greaterThanOrEqualTo(0), reason: '$size');
      expect(window.right, lessThanOrEqualTo(size.width + 0.001), reason: '$size');
      expect(window.bottom, lessThanOrEqualTo(size.height + 0.001), reason: '$size');
      expect(window.width, greaterThanOrEqualTo(0), reason: '$size');
    }
  });

  test('a screen smaller than the bottom bar draws no frame at all', () {
    final window = frameRect(const Size(300, 80));
    expect(window.isEmpty, isTrue);
  });

  test('the frame repaints only when it has moved', () {
    const a = ScanFramePainter(Rect.fromLTWH(10, 20, 100, 100));
    const b = ScanFramePainter(Rect.fromLTWH(10, 20, 100, 100));
    const moved = ScanFramePainter(Rect.fromLTWH(10, 40, 100, 100));
    expect(a.shouldRepaint(b), isFalse);
    expect(a.shouldRepaint(moved), isTrue);
  });
}
