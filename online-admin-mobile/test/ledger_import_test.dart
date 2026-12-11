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
  test('imports Lucky two-column 2D ledger while ignoring zero and summary lines', () {
    final rows = parseLedgerImport('''Lucky's
12/11/2026 11:59:23 AM
11-12-2026 AM
------------------------
00-     100|01-       0
02-     100|03-     100
04-       0|05-       0
06-       0|07-       0
08-     100|09-     100
10-       0|11-       0
12-       0|13-       0
14-     500|15-       0
16-       0|17-       0
18-       0|19-       0
20-     100|21-       0
22-       0|23-       0
24-       0|25-       0
26-       0|27-       0
28-       0|29-       0
30-     100|31-       0
32-       0|33-     100
34-      40|35-       0
36-       0|37-     600
38-       0|39-       0
40-       0|41-     100
42-       0|43-      40
44-       0|45-     400
46-       0|47-       0
48-       0|49-       0
50-       0|51-       0
52-       0|53-       0
54-     400|55-     800
56-     120|57-       0
58-       0|59-     600
60-       0|61-       0
62-       0|63-       0
64-       0|65-     200
66-       0|67-       0
68-       0|69-       0
70-       0|71-       0
72-       0|73-     600
74-       0|75-       0
76-       0|77-       0
78-       0|79-       0
80-     100|81-       0
82-       0|83-       0
84-       0|85-       0
86-       0|87-       0
88-     100|89-     100
90-     100|91-       0
92-       0|93-     200
94-       0|95-     600
96-       0|97-       0
98-     100|99-     100
------------------------
 BREAK-2000
 Total-6600(3%)
Page-1''', 2);
    expect({for (final row in rows) row.number: row.units}, {
      '00': 100, '02': 100, '03': 100, '08': 100, '09': 100, '14': 500,
      '20': 100, '30': 100, '33': 100, '34': 40, '37': 600, '41': 100,
      '43': 40, '45': 400, '54': 400, '55': 800, '56': 120, '59': 600,
      '65': 200, '73': 600, '80': 100, '88': 100, '89': 100, '90': 100,
      '93': 200, '95': 600, '98': 100, '99': 100,
    });
    expect(rows.fold<int>(0, (sum, row) => sum + row.units), 6600);
  });
}
