class LedgerImportRow {
  const LedgerImportRow(this.number, this.units);
  final String number;
  final int units;
}

List<LedgerImportRow> parseLedgerImport(String text, int digits) {
  final rows = <LedgerImportRow>[];
  final seen = <String>{};
  final cell = RegExp(r'^\s*(\d{2,3})\s*-\s*([\d,]+)\s*$');
  final starts = RegExp(r'^\s*\d{2,3}\s*-');
  final dateHeader = RegExp(r'^\s*\d{1,2}[-/]\d{1,2}[-/]\d{2,4}(?:\s|$)');
  final header = RegExp(r'^\s*\[[^\]\r\n]+\]\s+[^:\r\n]+:\s*');
  var index = 0;
  for (final raw in text.replaceAll('\r', '').split('\n')) {
    index++;
    final line = raw.replaceFirst(header, '');
    if (dateHeader.hasMatch(line)) continue;
    final parts = line.split('|');
    if (!parts.any(starts.hasMatch)) continue;
    for (final part in parts) {
      final match = cell.firstMatch(part);
      if (match == null) throw FormatException('Line $index: ledger အချက်အလက် မမှန်ပါ');
      final number = match.group(1)!;
      if (number.length != digits) throw FormatException('Line $index: $digits လုံး ledger ကိုသာ ထည့်ပါ');
      if (!seen.add(number)) throw FormatException('Line $index: $number ထပ်နေပါသည်');
      final units = int.tryParse(match.group(2)!.replaceAll(',', ''));
      if (units == null || units > 2147483647) throw FormatException('Line $index: ယူနစ် မမှန်ပါ');
      if (units > 0) rows.add(LedgerImportRow(number, units));
    }
  }
  if (seen.isEmpty) throw const FormatException('Ledger ဂဏန်းစာရင်း မတွေ့ပါ');
  if (rows.isEmpty) throw const FormatException('ယူနစ်ရှိသော ဂဏန်း မတွေ့ပါ');
  return rows;
}
