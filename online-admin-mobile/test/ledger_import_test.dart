import 'package:flutter_test/flutter_test.dart';
import 'package:online_lotto_admin/services/ledger_import.dart';

void main() {
  test('imports two-column 3D ledger with Telegram message headers', () {
    final rows = parseLedgerImport('[12/11/2026 11:45 AM] Aiden: 000- 10|001- 0\nPage-1\n'
      '[12/11/2026 11:46 AM] Aiden: 002- 2,500|003- 12\nPage-2\nTotal-2512', 3);
    expect(rows.map((r) => '${r.number}:${r.units}'), ['000:10', '002:2500', '003:12']);
  });
  test('imports plain grid and rejects duplicate, malformed and wrong digits', () {
    expect(parseLedgerImport('000-1|001-2\n002-0|003-3', 3).length, 3);
    expect(() => parseLedgerImport('000-1|001-2\n000-1', 3), throwsFormatException);
    expect(() => parseLedgerImport('000-1|001-abc', 3), throwsFormatException);
    expect(() => parseLedgerImport('00-1|01-2', 3), throwsFormatException);
    expect(() => parseLedgerImport('000-0|001-0', 3), throwsFormatException);
  });
}
