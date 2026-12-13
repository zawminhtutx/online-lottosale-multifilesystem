import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../services/api.dart';

/// Owner-only editors for private-room stakes / လျော်ငွေ အဆ.
/// Create flows and between-game edits share these sheets.

Future<Map<String, dynamic>?> showShanRatesSheet(
  BuildContext context, {
  required Map rates,
  Map? bounds,
  String title = 'လျော်ငွေ အဆ',
}) async {
  final pair = TextEditingController(text: '${asInt(rates['pair_times'])}');
  final three = TextEditingController(text: '${asInt(rates['three_suit_times'])}');
  final trips = TextEditingController(text: '${asInt(rates['trips_times'])}');
  final pairB = _bound(bounds, 'pair_times', 1, 20);
  final threeB = _bound(bounds, 'three_suit_times', 1, 20);
  final tripsB = _bound(bounds, 'trips_times', 1, 20);
  final result = await showDialog<Map<String, dynamic>>(
    context: context,
    builder: (ctx) => AlertDialog(
      title: Text(title),
      content: SingleChildScrollView(child: Column(mainAxisSize: MainAxisSize.min, children: [
        _intField(pair, 'ကပ် (pair)', hint: '${pairB.$1}–${pairB.$2}'),
        _intField(three, 'သုံးချပ်အပွင့်တူ', hint: '${threeB.$1}–${threeB.$2}'),
        _intField(trips, 'တူဂဏန်းသုံးချပ်', hint: '${tripsB.$1}–${tripsB.$2}'),
        const SizedBox(height: 8),
        Text('နောက်ဒိုင်အလှည့် (၅ လက်) မှ စ၍ အသက်ဝင်မည်',
            style: TextStyle(color: Colors.black.withValues(alpha: .55), fontSize: 12)),
      ])),
      actions: [
        TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('ပယ်ဖျက်')),
        FilledButton(
          onPressed: () {
            final next = {
              'pair_times': int.tryParse(pair.text.trim()),
              'three_suit_times': int.tryParse(three.text.trim()),
              'trips_times': int.tryParse(trips.text.trim()),
            };
            if (next.values.any((v) => v == null)) return;
            Navigator.pop(ctx, Map<String, dynamic>.from(next));
          },
          child: const Text('သိမ်းမည်'),
        ),
      ],
    ),
  );
  pair.dispose(); three.dispose(); trips.dispose();
  return result;
}

Future<Map<String, dynamic>?> showBig2RulesSheet(
  BuildContext context, {
  required Map room,
  required Map terms,
  String title = 'စည်းမျဉ်း / အလျော်အဆ',
}) async {
  final perCard = TextEditingController(text: '${asInt(room['per_card'] ?? terms['per_card'])}');
  final base = TextEditingController(text: '${asInt(room['base_stake'] ?? terms['base_stake'])}');
  var settleAll = room['settle_all'] == true || (room['settle_all'] == null && terms['settle_all'] == true);
  final maxCard = asInt(terms['per_card_max']) > 0 ? asInt(terms['per_card_max']) : 10000;
  final maxBase = asInt(terms['base_stake_max']) > 0 ? asInt(terms['base_stake_max']) : 100000;
  final result = await showDialog<Map<String, dynamic>>(
    context: context,
    builder: (ctx) => StatefulBuilder(builder: (ctx, setLocal) => AlertDialog(
      title: Text(title),
      content: SingleChildScrollView(child: Column(mainAxisSize: MainAxisSize.min, children: [
        _intField(perCard, 'ကဒ်တစ်ချပ်', hint: '၀–$maxCard'),
        _intField(base, 'ပွဲဝင်ကြေး', hint: '၀–$maxBase'),
        SwitchListTile(
          contentPadding: EdgeInsets.zero,
          title: const Text('ပတ်လှည့်ရှင်း'),
          subtitle: const Text('ပိတ်လျှင် နိုင်သူသာ ရှင်း'),
          value: settleAll,
          onChanged: (v) => setLocal(() => settleAll = v),
        ),
        Text('နောက်တစ်ပွဲမှ စ၍ အသက်ဝင်မည်',
            style: TextStyle(color: Colors.black.withValues(alpha: .55), fontSize: 12)),
      ])),
      actions: [
        TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('ပယ်ဖျက်')),
        FilledButton(
          onPressed: () {
            final pc = int.tryParse(perCard.text.trim());
            final bs = int.tryParse(base.text.trim());
            if (pc == null || bs == null) return;
            Navigator.pop(ctx, {'per_card': pc, 'base_stake': bs, 'settle_all': settleAll});
          },
          child: const Text('သိမ်းမည်'),
        ),
      ],
    )),
  );
  perCard.dispose(); base.dispose();
  return result;
}

Future<Map<String, dynamic>?> showRussianRulesSheet(
  BuildContext context, {
  required Map room,
  required Map terms,
  String title = 'စည်းမျဉ်း / အလျော်အဆ',
}) async {
  final top = TextEditingController(text: '${asInt(room['top_rate'] ?? terms['top_rate'])}');
  final mid = TextEditingController(text: '${asInt(room['middle_rate'] ?? terms['middle_rate'])}');
  final bot = TextEditingController(text: '${asInt(room['bottom_rate'] ?? terms['bottom_rate'])}');
  final trips = TextEditingController(text: '${asInt(room['top_trips_times'] ?? terms['top_trips_times'])}');
  final quads = TextEditingController(text: '${asInt(room['quads_times'] ?? terms['quads_times'])}');
  final sf = TextEditingController(text: '${asInt(room['straight_flush_times'] ?? terms['straight_flush_times'])}');
  final rateMax = asInt(terms['rate_max']) > 0 ? asInt(terms['rate_max']) : 10000;
  final timesMax = asInt(terms['times_max']) > 0 ? asInt(terms['times_max']) : 20;
  final result = await showDialog<Map<String, dynamic>>(
    context: context,
    builder: (ctx) => AlertDialog(
      title: Text(title),
      content: SingleChildScrollView(child: Column(mainAxisSize: MainAxisSize.min, children: [
        _intField(top, 'အပေါ် ၃ ချပ် နှုန်း', hint: '၀–$rateMax'),
        _intField(mid, 'အလယ် ၅ ချပ် နှုန်း', hint: '၀–$rateMax'),
        _intField(bot, 'အောက် ၅ ချပ် နှုန်း', hint: '၀–$rateMax'),
        _intField(trips, 'ထိပ်သုံး အဆ', hint: '၁–$timesMax'),
        _intField(quads, 'လေးချပ် အဆ', hint: '၁–$timesMax'),
        _intField(sf, 'စထရိတ်ဖလပ် အဆ', hint: '၁–$timesMax'),
        Text('နောက်တစ်ပွဲမှ စ၍ အသက်ဝင်မည်',
            style: TextStyle(color: Colors.black.withValues(alpha: .55), fontSize: 12)),
      ])),
      actions: [
        TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('ပယ်ဖျက်')),
        FilledButton(
          onPressed: () {
            final next = {
              'top_rate': int.tryParse(top.text.trim()),
              'middle_rate': int.tryParse(mid.text.trim()),
              'bottom_rate': int.tryParse(bot.text.trim()),
              'top_trips_times': int.tryParse(trips.text.trim()),
              'quads_times': int.tryParse(quads.text.trim()),
              'straight_flush_times': int.tryParse(sf.text.trim()),
            };
            if (next.values.any((v) => v == null)) return;
            Navigator.pop(ctx, Map<String, dynamic>.from(next));
          },
          child: const Text('သိမ်းမည်'),
        ),
      ],
    ),
  );
  top.dispose(); mid.dispose(); bot.dispose(); trips.dispose(); quads.dispose(); sf.dispose();
  return result;
}

Future<Map<String, dynamic>?> showBoogyiRulesSheet(
  BuildContext context, {
  required Map room,
  required Map terms,
  Map? rates,
  String title = 'စည်းမျဉ်း / အလျော်အဆ',
}) async {
  final payout = Map<String, dynamic>.from(
    rates ?? room['payout_rates'] as Map? ?? terms['payout_rates'] as Map? ?? const {},
  );
  final betMin = TextEditingController(text: '${asInt(room['bet_min'] ?? terms['bet_min'])}');
  final betMax = TextEditingController(text: '${asInt(room['bet_max'] ?? terms['bet_max'])}');
  final suit = TextEditingController(text: '${asInt(payout['suit_or_pair_times'] ?? 2)}');
  final five = TextEditingController(text: '${asInt(payout['suited_five_times'] ?? 5)}');
  final bu = TextEditingController(text: '${asInt(payout['bu_lay_times'] ?? 3)}');
  final boo = TextEditingController(text: '${asInt(payout['boogyi_times'] ?? 5)}');
  final houseMax = asInt(terms['bet_max']) > 0 ? asInt(terms['bet_max']) : 10000;
  final result = await showDialog<Map<String, dynamic>>(
    context: context,
    builder: (ctx) => AlertDialog(
      title: Text(title),
      content: SingleChildScrollView(child: Column(mainAxisSize: MainAxisSize.min, children: [
        _intField(betMin, 'လောင်း အနည်းဆုံး', hint: '၀–$houseMax'),
        _intField(betMax, 'လောင်း အများဆုံး', hint: '၀–$houseMax'),
        _intField(suit, 'အပွင့်တူ/ကပ် အဆ', hint: '၁–၂၀'),
        _intField(five, 'အပွင့်တူ ၅ချပ် အဆ', hint: '၁–၂၀'),
        _intField(bu, 'ဘူးလေး အဆ', hint: '၁–၂၀'),
        _intField(boo, 'ဘူကြီး အဆ', hint: '၁–၂၀'),
        Text('နောက်တစ်ပွဲမှ စ၍ အသက်ဝင်မည်',
            style: TextStyle(color: Colors.black.withValues(alpha: .55), fontSize: 12)),
      ])),
      actions: [
        TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('ပယ်ဖျက်')),
        FilledButton(
          onPressed: () {
            final next = {
              'bet_min': int.tryParse(betMin.text.trim()),
              'bet_max': int.tryParse(betMax.text.trim()),
              'suit_or_pair_times': int.tryParse(suit.text.trim()),
              'suited_five_times': int.tryParse(five.text.trim()),
              'bu_lay_times': int.tryParse(bu.text.trim()),
              'boogyi_times': int.tryParse(boo.text.trim()),
            };
            if (next.values.any((v) => v == null)) return;
            Navigator.pop(ctx, Map<String, dynamic>.from(next));
          },
          child: const Text('သိမ်းမည်'),
        ),
      ],
    ),
  );
  betMin.dispose(); betMax.dispose(); suit.dispose(); five.dispose(); bu.dispose(); boo.dispose();
  return result;
}

Future<Map<String, dynamic>?> showRummyRulesSheet(
  BuildContext context, {
  required Map settings,
  required Map policy,
  String title = 'စည်းမျဉ်း / အလျော်အဆ',
}) async {
  final fee = TextEditingController(text: '${asInt(settings['gameFee'])}');
  final lone = TextEditingController(text: '${asInt(settings['loneRate'])}');
  var minPure = asInt(settings['minPureRuns']) < 1 ? 1 : asInt(settings['minPureRuns']).clamp(1, 2);
  var maxJokers = asInt(settings['maxJokersPerMeld']).clamp(0, 4);
  var wrongShow = settings['wrongShowContinues'] != false;
  var allowDiscard = settings['allowDiscardDrawn'] != false;
  var allowAllJokers = settings['allowAllJokers'] == true;
  final maxFee = asInt(policy['maxGameFee']);
  final maxLone = asInt(policy['maxLoneRate']);
  final result = await showDialog<Map<String, dynamic>>(
    context: context,
    builder: (ctx) => StatefulBuilder(builder: (ctx, setLocal) => AlertDialog(
      title: Text(title),
      content: SingleChildScrollView(child: Column(mainAxisSize: MainAxisSize.min, children: [
        _intField(fee, 'ဂိမ်းကြေး', hint: '၀–$maxFee'),
        _intField(lone, 'လုံးဖဲ နှုန်း', hint: '၀–$maxLone'),
        DropdownButtonFormField<int>(
          initialValue: minPure,
          decoration: const InputDecoration(labelText: 'Pure sequence အနည်းဆုံး'),
          items: const [
            DropdownMenuItem(value: 1, child: Text('၁ ခု')),
            DropdownMenuItem(value: 2, child: Text('၂ ခု')),
          ],
          onChanged: (v) { if (v != null) setLocal(() => minPure = v); },
        ),
        DropdownButtonFormField<int>(
          initialValue: maxJokers,
          decoration: const InputDecoration(labelText: 'Joker အများဆုံး / အုပ်'),
          items: [for (var n = 0; n <= 4; n++) DropdownMenuItem(value: n, child: Text('$n'))],
          onChanged: (v) { if (v != null) setLocal(() => maxJokers = v); },
        ),
        SwitchListTile(
          contentPadding: EdgeInsets.zero,
          title: const Text('မှားပိတ်ချန်ဆက်'),
          value: wrongShow,
          onChanged: (v) => setLocal(() => wrongShow = v),
        ),
        SwitchListTile(
          contentPadding: EdgeInsets.zero,
          title: const Text('ဆွဲဖဲ ချက်ချင်းစွန့်ခွင့်'),
          value: allowDiscard,
          onChanged: (v) => setLocal(() => allowDiscard = v),
        ),
        SwitchListTile(
          contentPadding: EdgeInsets.zero,
          title: const Text('Joker အကုန်သုံးခွင့်'),
          value: allowAllJokers,
          onChanged: (v) => setLocal(() => allowAllJokers = v),
        ),
        Text('နောက်တစ်ပွဲမှ စ၍ အသက်ဝင်မည်',
            style: TextStyle(color: Colors.black.withValues(alpha: .55), fontSize: 12)),
      ])),
      actions: [
        TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('ပယ်ဖျက်')),
        FilledButton(
          onPressed: () {
            final gf = int.tryParse(fee.text.trim());
            final lr = int.tryParse(lone.text.trim());
            if (gf == null || lr == null) return;
            Navigator.pop(ctx, {
              'settings': {
                'gameFee': gf,
                'loneRate': lr,
                'minPureRuns': minPure,
                'maxJokersPerMeld': maxJokers,
                'wrongShowContinues': wrongShow,
                'allowDiscardDrawn': allowDiscard,
                'allowAllJokers': allowAllJokers,
                'requirePure': true,
                'loneCards': settings['loneCards'] ?? {
                  'faces': ((policy['loneCards'] as Map?)?['allowedFaces'] as List? ?? const []),
                  'includeJokers': (policy['loneCards'] as Map?)?['allowJokers'] == true,
                },
              },
            });
          },
          child: const Text('သိမ်းမည်'),
        ),
      ],
    )),
  );
  fee.dispose(); lone.dispose();
  return result;
}

(int, int) _bound(Map? bounds, String key, int low, int high) {
  final row = bounds?[key];
  if (row is List && row.length >= 2) {
    return (asInt(row[0]), asInt(row[1]));
  }
  return (low, high);
}

Widget _intField(TextEditingController c, String label, {String? hint}) => Padding(
  padding: const EdgeInsets.only(bottom: 8),
  child: TextField(
    controller: c,
    keyboardType: TextInputType.number,
    inputFormatters: [FilteringTextInputFormatter.digitsOnly],
    decoration: InputDecoration(labelText: label, hintText: hint, border: const OutlineInputBorder()),
  ),
);
