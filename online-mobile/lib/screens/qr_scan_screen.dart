import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';
import 'package:mobile_scanner/mobile_scanner.dart';

/// Reads a QR code and gives back what it holds: with the camera, or out of a picture already on
/// the phone — a screenshot of the card, or a photo the seller sent in a chat. Pops the code as a
/// String, or null when the screen is closed without one.
///
/// A game point card's QR holds the card's code and nothing else, so whatever is read here goes
/// straight into the field that redeems it.
class QrScanScreen extends StatefulWidget {
  const QrScanScreen({super.key, this.title = 'QR scan ဖတ်မည်', this.hint = 'ကဒ်ပေါ်ပါ QR ကို ကင်မရာအလယ်တွင် ထားပါ'});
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

  @override
  void dispose() {
    controller.dispose();
    super.dispose();
  }

  void _found(String? value) {
    final code = (value ?? '').trim();
    if (handled || code.isEmpty || !mounted) return;
    handled = true;
    Navigator.of(context).pop(code);
  }

  void _say(String message) {
    if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(message)));
  }

  // The same reader, pointed at a picture instead of the camera: for a QR that arrived as an image.
  Future<void> _fromPicture() async {
    if (reading) return;
    setState(() => reading = true);
    try {
      final picked = await ImagePicker().pickImage(source: ImageSource.gallery);
      if (picked == null) return;
      final result = await controller.analyzeImage(picked.path, formats: const [BarcodeFormat.qrCode]);
      final codes = (result?.barcodes ?? const <Barcode>[])
          .map((barcode) => (barcode.rawValue ?? barcode.displayValue ?? '').trim())
          .where((value) => value.isNotEmpty);
      if (codes.isEmpty) {
        _say('ဤပုံတွင် QR မတွေ့ပါ — ပိုပြတ်သားသော ပုံ ရွေးပါ');
        return;
      }
      _found(codes.first);
    } catch (e) {
      _say('$e');
    } finally {
      if (mounted) setState(() => reading = false);
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(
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
      ],
    ),
    body: Stack(children: [
      Positioned.fill(child: MobileScanner(
        controller: controller,
        onDetect: (capture) {
          for (final barcode in capture.barcodes) {
            final value = barcode.rawValue ?? barcode.displayValue;
            if (value != null && value.trim().isNotEmpty) {
              _found(value);
              return;
            }
          }
        },
        // A phone without a camera, or one where the permission was refused, can still read a
        // picture, so the screen stays usable instead of showing only an error.
        errorBuilder: (context, error) => Center(child: Padding(
          padding: const EdgeInsets.all(24),
          child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [
            const Icon(Icons.no_photography_outlined, size: 48, color: Colors.white70),
            const SizedBox(height: 12),
            Text('ကင်မရာ အသုံးပြုလို့ မရပါ — ${error.errorCode.name}', textAlign: TextAlign.center, style: const TextStyle(color: Colors.white)),
            const SizedBox(height: 8),
            const Text('ကင်မရာ ခွင့်ပြုချက် ပေးပါ (သို့) အောက်မှ "ပုံမှ ဖတ်မည်" ကို နှိပ်ပါ',
              textAlign: TextAlign.center, style: TextStyle(color: Colors.white70)),
          ]),
        )),
      )),
      Positioned(left: 0, right: 0, bottom: 0, child: SafeArea(child: Container(
        color: Colors.black54,
        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          Text(widget.hint, textAlign: TextAlign.center, style: const TextStyle(color: Colors.white)),
          const SizedBox(height: 8),
          FilledButton.icon(
            onPressed: reading ? null : _fromPicture,
            icon: const Icon(Icons.image_outlined),
            label: Text(reading ? 'ဖတ်နေသည်...' : 'ပုံမှ ဖတ်မည်'),
          ),
        ]),
      ))),
    ]),
  );
}
