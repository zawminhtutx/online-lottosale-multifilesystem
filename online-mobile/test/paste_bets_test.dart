import 'package:flutter_test/flutter_test.dart';
import 'package:online_lotto_mobile/services/pattern_parser.dart';

List<String> bets(String text, [int digits = 2]) =>
    parsePastedBets(text, digits).bets.map((b) => '${b.key}=${b.unit.toInt()}').toList();

void main() {
  test('pasted 2D lines: separators, R, several numbers, thousands, Myanmar digits', () {
    expect(bets('25 1000\n52-500\n78=200'), ['25=1000', '52=500', '78=200']);
    expect(bets('25R 500\n36r300\n47 R 100'), ['25R=500', '36R=300', '47R=100']);
    expect(bets('25/52/78 1000\n11.22-300'), ['25=1000', '52=1000', '78=1000', '11=300', '22=300']);
    expect(bets('25,52 1,000'), ['25=1000', '52=1000']);
    expect(bets('၂၅ ၁၀၀၀'), ['25=1000']);
  });

  test('pasted 3D lines', () {
    expect(bets('125 1000\n125R 500\n111-200', 3), ['125=1000', '125R=500', '111=200']);
    expect(bets('25 1000', 3).isEmpty, true);
  });

  test("this app's own shared slip text pastes back", () {
    const slip = 'Online Lotto\n14-10-2026 AM\nSlip: S3-user1-0001\n14-10-2026 07:38 AM\n'
        '----------------------\n45R - 100\n12 - 200\n----------------------\n'
        'Total:\t400';
    final r = parsePastedBets(slip, 2);
    expect(r.bets.map((b) => '${b.key}=${b.unit.toInt()}'), ['45R=100', '12=200']);
    expect(r.skipped.length, greaterThan(0));
  });

  test('lines that are not bets are skipped', () {
    final r = parsePastedBets('hello\nmin 25\n123 1000\n25 0', 2);
    expect(r.bets, isEmpty);
    expect(r.skipped, ['min 25', '123 1000', '25 0']);
  });

  test('Telegram message with R headers, 300R100 and Myanmar pattern words', () {
    const msg = 'R. 53000\n10\n90\n33\n12\nR 3100\n60\n80\nအပူး 300\n3အပါ 1500\n2ပါ 100\n1ဘရိတ် 200\n'
        '300R100\n67\n14\n1/5 အပါ 100\n2/1 ပါ 100';
    final r = parsePastedBets(msg, 2);
    expect(r.skipped, isEmpty);
    expect(r.bets.map((b) => '${b.key}=${b.unit.toInt()}'), [
      '10R=53000', '90R=53000', '33=106000', '12R=53000',
      '60R=3100', '80R=3100',
      'P=300', '3P=1500', '2P=100', '1B=200',
      '67=300', '76=100', '14=300', '41=100',
      '1P=100', '5P=100', '2P=100', '1P=100',
    ]);
  });

  test('a bare number with no header above it is a wrong line', () {
    expect(parsePastedBets('25\n36 100', 2).skipped, ['25']);
  });

  test('R300 / r200 glued headers: one R card per number, doubles twice', () {
    expect(bets('R300\n16\n10\n11\n300r100\n30\n41\nr200\n58\n17'),
        ['16R=300', '10R=300', '11=600', '30=300', '03=100', '41=300', '14=100', '58R=200', '17R=200']);
  });

  test('compact: num/num/...r unit — all numbers become R', () {
    // "29/79/76/78r1500" → 29R, 79R, 76R, 78R all at 1500
    expect(bets('29/79/76/78r1500'), ['29R=1500', '79R=1500', '76R=1500', '78R=1500']);
    // doubles keep as plain (11R has only one permutation = 11)
    expect(bets('11r500'), ['11=500']);
    // single number
    expect(bets('25r1000'), ['25R=1000']);
  });

  test('compact: nums-straight r reverse — straight own unit, reverses own unit', () {
    // "18/29-2000r1000" → 18, 29 at 2000; 81, 92 at 1000
    expect(bets('18/29-2000r1000'), ['18=2000', '81=1000', '29=2000', '92=1000']);
    // single number: "25-1500r500" → 25 at 1500, 52 at 500
    expect(bets('25-1500r500'), ['25=1500', '52=500']);
  });

  test('compact: mixed segments — bare numbers inherit forward unit', () {
    // "928-100/761/287-200" → 928@100, then 761 and 287 share the next unit 200
    expect(bets('928-100/761/287-200', 3), ['928=100', '761=200', '287=200']);
    // "00/22/55-200" → 00,22 inherit 55's unit 200
    expect(bets('00/22/55-200'), ['00=200', '22=200', '55=200']);
    // multiple bare then one unit
    expect(bets('12/34/56-500'), ['12=500', '34=500', '56=500']);
  });

  test('compact: ကျန်R — remaining permutations of previous plain number', () {
    // "914 600 / ကျန်R 100" → 914@600 then rest of perms @100
    final r = parsePastedBets('914 600\nကျန်R 100', 3);
    expect(r.bets.first, (key: '914', unit: 600.0));
    expect(r.bets.length, 6); // 914 + 5 permutations
    expect(r.bets.map((b) => b.key).toSet(), {'914', '941', '194', '149', '491', '419'});
    // ကျန် without R should also work
    final r2 = parsePastedBets('25 500\nကျန် 100', 2);
    expect(r2.bets.first, (key: '25', unit: 500.0));
    expect(r2.bets.map((b) => b.key).toSet(), {'25', '52'});
  });

  test('compact: 377/122r100 — repeat-digit numbers still become R (3D)', () {
    expect(bets('377/122r100', 3), ['377R=100', '122R=100']);
    // single repeat-digit with r
    expect(bets('377r500', 3), ['377R=500']);
    // pure double stays plain (11 has only one permutation)
    expect(bets('11r500'), ['11=500']);
  });

  test('already-working formats: 343R500, 20R100, Myanmar-digit R', () {
    // These are handled by the existing tokenizer (uppercase R glued format).
    expect(bets('343R500', 3), ['343R=500']);
    expect(bets('343 R 500', 3), ['343R=500']);
    expect(bets('20R100\n24R100\n14 R 100'), ['20R=100', '24R=100', '14R=100']);
    expect(bets('၂၃R100'), ['23R=100']);
    expect(bets('၂၃ R ၁၀၀'), ['23R=100']);
  });

  test('compact: multi-segment num-straight[r reverse]/... each segment own units', () {
    // 3D multi-segment
    expect(
      bets('496-500r200/232-100/434-400r100', 3),
      ['496=500', '469=200', '946=200', '964=200', '649=200', '694=200', '232=100', '434=400', '443=100', '344=100'],
    );
    // single-segment with reverse (3D)
    expect(bets('496-500r200', 3), ['496=500', '469=200', '946=200', '964=200', '649=200', '694=200']);
    // single-segment plain (3D)
    expect(bets('232-100', 3), ['232=100']);
  });
}
