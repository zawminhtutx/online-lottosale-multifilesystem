import 'dart:convert';
import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import '../services/ledger_import.dart';

String _decodeText(List<int> bytes) {
  if (bytes.length >= 2 && ((bytes[0] == 0xff && bytes[1] == 0xfe) || (bytes[0] == 0xfe && bytes[1] == 0xff))) {
    if (bytes.length.isOdd) throw const FormatException('UTF-16 text file မမှန်ပါ');
    final little = bytes[0] == 0xff;
    return String.fromCharCodes([for (var i = 2; i < bytes.length; i += 2)
      little ? bytes[i] | (bytes[i + 1] << 8) : (bytes[i] << 8) | bytes[i + 1]]);
  }
  return utf8.decode(bytes).replaceFirst(RegExp('^\uFEFF'), '');
}

class LedgerImportDialog extends StatefulWidget {
  const LedgerImportDialog({super.key, required this.digits});
  final int digits;
  @override
  State<LedgerImportDialog> createState() => _LedgerImportDialogState();
}

class _LedgerImportDialogState extends State<LedgerImportDialog> {
  final text = TextEditingController();
  final unit = TextEditingController(text: '25');
  final unitFocus = FocusNode();
  bool changeUnit = false;
  bool unitToMoney = true;
  String? error;
  bool loading = false;
  @override
  void dispose() { text.dispose(); unit.dispose(); unitFocus.dispose(); super.dispose(); }

  Future<void> _files() async {
    setState(() { loading = true; error = null; });
    try {
      final result = await FilePicker.pickFiles(type: FileType.custom, allowedExtensions: ['txt']);
      if (result.isEmpty) return;
      final parts = <String>[];
      for (final file in result) {
        final bytes = await file.readAsBytes();
        parts.add(_decodeText(bytes));
      }
      if (!mounted) return;
      text.text = [if (text.text.trim().isNotEmpty) text.text, ...parts].join('\n');
      text.selection = TextSelection.collapsed(offset: text.text.length);
    } catch (e) { if (mounted) setState(() => error = 'File ဖတ်မရပါ: $e'); }
    finally { if (mounted) setState(() => loading = false); }
  }

  void _import() {
    try {
      var rows = parseLedgerImport(text.text, widget.digits);
      if (changeUnit) {
        final factor = int.tryParse(unit.text.trim());
        if (factor == null || factor <= 0) throw const FormatException('Unit to change တွင် 1 နှင့်အထက် ကိန်းပြည့် ထည့်ပါ');
        rows = rows.map((row) {
          if (!unitToMoney && row.units % factor != 0) {
            throw FormatException('${row.number}: ${row.units} ကို $factor ဖြင့် စား၍ ကိန်းပြည့်မရပါ');
          }
          final converted = unitToMoney ? row.units * factor : row.units ~/ factor;
          if (converted > 2147483647) throw FormatException('${row.number}: ပြောင်းလဲပြီး ယူနစ် များလွန်းပါသည်');
          return LedgerImportRow(row.number, converted);
        }).toList();
      }
      Navigator.pop(context, rows);
    } on FormatException catch (e) { setState(() => error = e.message); }
  }

  @override
  Widget build(BuildContext context) => AlertDialog(
    title: Text('${widget.digits}D Ledger Import'),
    content: SizedBox(width: double.maxFinite, child: Column(mainAxisSize: MainAxisSize.min, children: [
      const Text('Telegram စာမျက်နှာအားလုံးကို ဆက်တိုက် paste လုပ်ပါ၊ သို့မဟုတ် text file များကို ရွေးပါ။ Import ပြီး စာရင်းစစ်ကာ Save နှိပ်ပါ။'),
      Align(alignment: Alignment.centerLeft, child: TextButton.icon(onPressed: loading ? null : _files, icon: const Icon(Icons.file_open), label: const Text('Text file ရွေးရန်'))),
      Row(children: [
        Expanded(child: TextField(key: const ValueKey('unit-to-change'), controller: unit, focusNode: unitFocus,
          keyboardType: TextInputType.number, onChanged: (_) => setState(() {}),
          decoration: const InputDecoration(labelText: 'Unit to change'))),
        IconButton(key: const ValueKey('unit-direction'), tooltip: 'ပြောင်းလဲမည့် ဦးတည်ချက်',
          onPressed: () => setState(() => unitToMoney = !unitToMoney), icon: const Icon(Icons.swap_horiz)),
        Flexible(child: Text(unitToMoney ? 'Unit → ငွေ' : 'ငွေ → Unit')),
      ]),
      CheckboxListTile(key: const ValueKey('unit-change'), contentPadding: EdgeInsets.zero,
        title: Text('${unit.text.isEmpty ? 'Unit' : unit.text} unit change'), value: changeUnit,
        onChanged: (value) {
          setState(() {
            changeUnit = value ?? false;
            if (!changeUnit) unit.text = '1';
          });
          if (!changeUnit) unitFocus.requestFocus();
        }),
      Flexible(child: TextField(key: const ValueKey('ledger-text'), controller: text, minLines: 8, maxLines: 14, keyboardType: TextInputType.multiline,
        decoration: const InputDecoration(border: OutlineInputBorder(), hintText: 'Ledger စာသား paste လုပ်ပါ'))),
      if (error != null) Text(error!, style: const TextStyle(color: Colors.red)),
    ])),
    actions: [TextButton(onPressed: loading ? null : () => Navigator.pop(context), child: const Text('ပယ်ဖျက်')),
      FilledButton(onPressed: loading ? null : _import, child: const Text('Import'))],
  );
}
