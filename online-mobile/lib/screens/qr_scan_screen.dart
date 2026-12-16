import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:image_picker/image_picker.dart';
import 'package:mobile_scanner/mobile_scanner.dart';

import 'game_rooms_shell.dart';

/// Reads a QR code and gives back what it holds: with the camera, or out of a picture already on
/// the phone — a screenshot of the card, or a photo the seller sent in a chat. Pops the code as a
/// String, or null when the screen is closed without one.
///
/// A game point card's QR holds the card's code and nothing else, so whatever is read here goes
/// straight into the field that redeems it.
///
/// Everything the camera reads is given back: the frame drawn over the picture is there to aim by,
/// and does not decide what counts (frameRect below says why).
class QrScanScreen extends StatefulWidget {
  const QrScanScreen({
    super.key,
    this.title = 'QR scan ဖတ်မည်',
    this.hint =
        'ကဒ်ပေါ်ပါ QR ကို ဘောင်ထဲ ချိန်ပါ — အလင်းရောင်ရှိရာတွင် ကိုင်ပါ',
  });
  final String title;
  final String hint;

  @override
  State<QrScanScreen> createState() => _QrScanScreenState();
}

class _QrScanScreenState extends State<QrScanScreen> {
  final controller = MobileScannerController(
    detectionSpeed: DetectionSpeed.noDuplicates,
    formats: const [BarcodeFormat.qrCode],
  );
  bool handled = false;
  bool torch = false;
  bool reading = false;
  bool _allowPop = false;
  bool _asking = false;

  @override
  void initState() {
    super.initState();
    SystemChrome.setPreferredOrientations([
      DeviceOrientation.landscapeLeft,
      DeviceOrientation.landscapeRight,
    ]);
  }

  @override
  void dispose() {
    controller.dispose();
    SystemChrome.setPreferredOrientations([
      DeviceOrientation.landscapeLeft,
      DeviceOrientation.landscapeRight,
    ]);
    super.dispose();
  }

  Future<void> _leave() async {
    if (_allowPop || _asking) return;
    _asking = true;
    final ok = await GameRoomsShell.confirmLeave(
      context,
      message: 'QR scan မှ ထွက်မည်။',
    );
    _asking = false;
    if (!ok || !mounted) return;
    setState(() => _allowPop = true);
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) Navigator.of(context).pop();
    });
  }

  void _found(String? value) {
    final code = (value ?? '').trim();
    if (handled || code.isEmpty || !mounted) return;
    handled = true;
    setState(() => _allowPop = true);
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) Navigator.of(context).pop(code);
    });
  }

  void _say(String message) {
    if (mounted)
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(SnackBar(content: Text(message)));
  }

  // The same reader, pointed at a picture instead of the camera: for a QR that arrived as an image.
  Future<void> _fromPicture() async {
    if (reading) return;
    setState(() => reading = true);
    try {
      final picked = await ImagePicker().pickImage(source: ImageSource.gallery);
      if (picked == null) return;
      final result = await controller.analyzeImage(
        picked.path,
        formats: const [BarcodeFormat.qrCode],
      );
      final code = codeInView(result?.barcodes ?? const <Barcode>[]);
      if (code == null) {
        _say('ဤပုံတွင် QR မတွေ့ပါ — ပိုပြတ်သားသော ပုံ ရွေးပါ');
        return;
      }
      _found(code);
    } catch (e) {
      _say('$e');
    } finally {
      if (mounted) setState(() => reading = false);
    }
  }

  @override
  Widget build(BuildContext context) => PopScope(
    canPop: _allowPop,
    onPopInvokedWithResult: (didPop, _) async {
      if (didPop) return;
      await _leave();
    },
    child: Scaffold(
      backgroundColor: const Color(0xff0b1f17),
      appBar: AppBar(
        backgroundColor: const Color(0xff10271d),
        foregroundColor: Colors.white,
        automaticallyImplyLeading: false,
        title: Text(widget.title),
        actions: [
          IconButton(
            tooltip: torch ? 'မီးပိတ်မည်' : 'မီးဖွင့်မည်',
            icon: Icon(torch ? Icons.flashlight_on : Icons.flashlight_off),
            onPressed: () async {
              try {
                await controller.toggleTorch();
                if (mounted) setState(() => torch = !torch);
              } catch (e) {
                _say('$e');
              }
            },
          ),
          TextButton.icon(
            onPressed: _leave,
            icon: const Icon(Icons.logout),
            label: const Text('ထွက်ရန်'),
            style: TextButton.styleFrom(foregroundColor: Colors.white),
          ),
          const SizedBox(width: 4),
        ],
      ),
      body: LayoutBuilder(
        builder: (context, box) {
          final window = frameRect(box.biggest, bottomBar: 88);
          return Stack(
            children: [
              Positioned.fill(
                child: MobileScanner(
                  controller: controller,
                  onDetect: (capture) => _found(codeInView(capture.barcodes)),
                  errorBuilder: (context, error) => Center(
                    child: Padding(
                      padding: const EdgeInsets.all(24),
                      child: Column(
                        mainAxisAlignment: MainAxisAlignment.center,
                        children: [
                          const Icon(
                            Icons.no_photography_outlined,
                            size: 48,
                            color: Colors.white70,
                          ),
                          const SizedBox(height: 12),
                          Text(
                            'ကင်မရာ အသုံးပြုလို့ မရပါ — ${error.errorCode.name}',
                            textAlign: TextAlign.center,
                            style: const TextStyle(color: Colors.white),
                          ),
                          const SizedBox(height: 8),
                          const Text(
                            'ကင်မရာ ခွင့်ပြုချက် ပေးပါ (သို့) အောက်မှ "ပုံမှ ဖတ်မည်" ကို နှိပ်ပါ',
                            textAlign: TextAlign.center,
                            style: TextStyle(color: Colors.white70),
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
              ),
              Positioned.fill(
                child: IgnorePointer(
                  child: CustomPaint(painter: ScanFramePainter(window)),
                ),
              ),
              Positioned(
                left: 0,
                right: 0,
                bottom: 0,
                child: SafeArea(
                  child: Container(
                    color: const Color(0xCC10271d),
                    padding: const EdgeInsets.symmetric(
                      horizontal: 16,
                      vertical: 10,
                    ),
                    child: Row(
                      children: [
                        Expanded(
                          child: Text(
                            widget.hint,
                            style: const TextStyle(
                              color: Colors.white,
                              fontSize: 13,
                            ),
                          ),
                        ),
                        const SizedBox(width: 12),
                        FilledButton.icon(
                          onPressed: reading ? null : _fromPicture,
                          style: FilledButton.styleFrom(
                            backgroundColor: const Color(0xff315bbb),
                          ),
                          icon: const Icon(Icons.image_outlined),
                          label: Text(reading ? 'ဖတ်နေသည်...' : 'ပုံမှ ဖတ်မည်'),
                        ),
                      ],
                    ),
                  ),
                ),
              ),
            ],
          );
        },
      ),
    ),
  );
}

/// Which code to take of the ones in view. Where the picture holds more than one — a card lying
/// beside another, a poster behind the table — it is the biggest of them, which is the one somebody
/// is holding up to the camera; a code that reports no size of its own is still read, so a reading
/// is never lost for want of one. Null when nothing in view holds anything.
String? codeInView(Iterable<Barcode> barcodes) {
  String? best;
  var biggest = -1.0;
  for (final barcode in barcodes) {
    final value = (barcode.rawValue ?? barcode.displayValue ?? '').trim();
    if (value.isEmpty) continue;
    final size = barcode.size;
    final area = size.width > 0 && size.height > 0
        ? size.width * size.height
        : 0.0;
    if (area > biggest) {
      best = value;
      biggest = area;
    }
  }
  return best;
}

/// Where the frame goes: a square in the middle of the picture, clear of the hint and the "ပုံမှ
/// ဖတ်မည်" button along the bottom. Big enough that a card held at arm's length fills it, and never
/// wider than the screen on a small phone or taller than the room left for it.
///
/// It is something to aim by, and nothing more. The reader is **not** told to look inside it: that
/// is the plugin's `scanWindow`, which wants every corner of the code to fall inside the frame, so
/// a card held close enough to read comfortably has its corners outside and the reading is thrown
/// away — the camera sees the code and the screen does nothing, which is what this screen did.
Rect frameRect(Size size, {double bottomBar = 116}) {
  final room = Size(
    size.width,
    (size.height - bottomBar).clamp(0.0, size.height),
  );
  final side = (room.shortestSide * 0.74).clamp(0.0, room.shortestSide);
  return Rect.fromLTWH(
    (size.width - side) / 2,
    (room.height - side) / 2,
    side,
    side,
  );
}

/// The frame itself: the picture outside it dimmed, so the eye goes where the reader is looking, and
/// a bracket at each corner rather than a closed box, which would read as a border on the screen.
class ScanFramePainter extends CustomPainter {
  const ScanFramePainter(this.window);
  final Rect window;

  @override
  void paint(Canvas canvas, Size size) {
    if (window.isEmpty) return;
    final hole = RRect.fromRectAndRadius(window, const Radius.circular(18));
    canvas.save();
    canvas.clipPath(
      Path()
        ..addRect(Offset.zero & size)
        ..addRRect(hole)
        ..fillType = PathFillType.evenOdd,
    );
    canvas.drawRect(
      Offset.zero & size,
      Paint()..color = const Color(0x8A000000),
    );
    canvas.restore();
    canvas.drawRRect(
      hole,
      Paint()
        ..style = PaintingStyle.stroke
        ..strokeWidth = 1.5
        ..color = Colors.white24,
    );
    final bracket = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = 4
      ..strokeCap = StrokeCap.round
      ..strokeJoin = StrokeJoin.round
      ..color = Colors.white;
    final arm = window.width * 0.17;
    for (final corner in [
      (window.left, window.top, 1.0, 1.0),
      (window.right, window.top, -1.0, 1.0),
      (window.left, window.bottom, 1.0, -1.0),
      (window.right, window.bottom, -1.0, -1.0),
    ]) {
      final (x, y, dx, dy) = corner;
      canvas.drawPath(
        Path()
          ..moveTo(x, y + dy * arm)
          ..lineTo(x, y)
          ..lineTo(x + dx * arm, y),
        bracket,
      );
    }
  }

  @override
  bool shouldRepaint(ScanFramePainter old) => old.window != window;
}
