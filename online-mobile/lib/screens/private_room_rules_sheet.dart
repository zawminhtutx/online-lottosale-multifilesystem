import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../services/api.dart';
import 'game_table_style.dart';
import '../widgets/shan/shan_palette.dart';

/// Owner-only editors for private-room stakes / လျော်ငွေ အဆ.
/// Create flows and between-game edits share one game-styled side drawer.

/// Compact lobby CTA that opens [showGameRulesDrawer] editors.
Widget gameRulesCreateButton({
  required VoidCallback? onPressed,
  required String summary,
  String label = 'စည်းမျဉ်း / အဆ',
}) {
  return OutlinedButton.icon(
    onPressed: onPressed,
    style: OutlinedButton.styleFrom(
      foregroundColor: ShanPalette.gold,
      side: BorderSide(color: ShanPalette.rail.withValues(alpha: .55)),
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
      visualDensity: VisualDensity.compact,
    ),
    icon: const Icon(Icons.tune, size: 16),
    label: Text(
      '$label  $summary',
      style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700),
      overflow: TextOverflow.ellipsis,
    ),
  );
}

Future<Map<String, dynamic>?> showShanRatesSheet(
  BuildContext context, {
  required Map rates,
  Map? bounds,
  String title = 'လျော်ငွေ အဆ',
  String? subtitle,
}) async {
  final pair = TextEditingController(
    text: '${asInt(rates['pair_times'] ?? 2)}',
  );
  final three = TextEditingController(
    text: '${asInt(rates['three_suit_times'] ?? 3)}',
  );
  final trips = TextEditingController(
    text: '${asInt(rates['trips_times'] ?? 5)}',
  );
  final pairB = _bound(bounds, 'pair_times', 1, 20);
  final threeB = _bound(bounds, 'three_suit_times', 1, 20);
  final tripsB = _bound(bounds, 'trips_times', 1, 20);
  final result = await showGameRulesDrawer<Map<String, dynamic>>(
    context: context,
    kind: GameTableKind.shan,
    title: title,
    subtitle:
        subtitle ?? 'ကပ် / အပွင့်တူ / တူဂဏန်း — နောက်ဒိုင်အလှည့်မှ အသက်ဝင်မည်',
    fields: (ctx, _) => [
      _section('လျော်ငွေ အဆ'),
      _intField(pair, 'ကပ် (pair)', hint: '${pairB.$1}–${pairB.$2}'),
      _intField(three, 'သုံးချပ်အပွင့်တူ', hint: '${threeB.$1}–${threeB.$2}'),
      _intField(trips, 'တူဂဏန်းသုံးချပ်', hint: '${tripsB.$1}–${tripsB.$2}'),
      _note('ပြောင်းလဲမှုသည် နောက်ဒိုင်အလှည့် (၅ လက်) မှ စ၍ အသက်ဝင်မည်'),
    ],
    onSave: () {
      final next = {
        'pair_times': int.tryParse(pair.text.trim()),
        'three_suit_times': int.tryParse(three.text.trim()),
        'trips_times': int.tryParse(trips.text.trim()),
      };
      if (next.values.any((v) => v == null)) return null;
      return Map<String, dynamic>.from(next);
    },
  );
  pair.dispose();
  three.dispose();
  trips.dispose();
  return result;
}

Future<Map<String, dynamic>?> showBig2RulesSheet(
  BuildContext context, {
  required Map room,
  required Map terms,
  String title = 'စည်းမျဉ်း / အလျော်အဆ',
}) async {
  final perCard = TextEditingController(
    text: '${asInt(room['per_card'] ?? terms['per_card'])}',
  );
  final base = TextEditingController(
    text: '${asInt(room['base_stake'] ?? terms['base_stake'])}',
  );
  var settleAll =
      room['settle_all'] == true ||
      (room['settle_all'] == null && terms['settle_all'] == true);
  final maxCard = asInt(terms['per_card_max']) > 0
      ? asInt(terms['per_card_max'])
      : 10000;
  final maxBase = asInt(terms['base_stake_max']) > 0
      ? asInt(terms['base_stake_max'])
      : 100000;
  final result = await showGameRulesDrawer<Map<String, dynamic>>(
    context: context,
    kind: GameTableKind.big2,
    title: title,
    subtitle: 'ကဒ်နှုန်း · ပွဲဝင်ကြေး · ငွေရှင်းပုံ — နောက်ပွဲမှ အသက်ဝင်မည်',
    fields: (ctx, setLocal) => [
      _section('ငွေနှုန်း'),
      _intField(perCard, 'ကဒ်တစ်ချပ်', hint: '၀–$maxCard'),
      _intField(base, 'ပွဲဝင်ကြေး', hint: '၀–$maxBase'),
      _section('စည်းမျဉ်း'),
      _switchTile(
        title: 'ပတ်လှည့်ရှင်း',
        subtitle: 'ပိတ်လျှင် နိုင်သူသာ ရှင်း',
        value: settleAll,
        onChanged: (v) => setLocal(() => settleAll = v),
      ),
      _note('ပြောင်းလဲမှုသည် နောက်တစ်ပွဲမှ စ၍ အသက်ဝင်မည်'),
    ],
    onSave: () {
      final pc = int.tryParse(perCard.text.trim());
      final bs = int.tryParse(base.text.trim());
      if (pc == null || bs == null) return null;
      return {'per_card': pc, 'base_stake': bs, 'settle_all': settleAll};
    },
  );
  perCard.dispose();
  base.dispose();
  return result;
}

Future<Map<String, dynamic>?> showRussianRulesSheet(
  BuildContext context, {
  required Map room,
  required Map terms,
  String title = 'စည်းမျဉ်း / အလျော်အဆ',
}) async {
  final top = TextEditingController(
    text: '${asInt(room['top_rate'] ?? terms['top_rate'])}',
  );
  final mid = TextEditingController(
    text: '${asInt(room['middle_rate'] ?? terms['middle_rate'])}',
  );
  final bot = TextEditingController(
    text: '${asInt(room['bottom_rate'] ?? terms['bottom_rate'])}',
  );
  final trips = TextEditingController(
    text: '${asInt(room['top_trips_times'] ?? terms['top_trips_times'])}',
  );
  final quads = TextEditingController(
    text: '${asInt(room['quads_times'] ?? terms['quads_times'])}',
  );
  final sf = TextEditingController(
    text:
        '${asInt(room['straight_flush_times'] ?? terms['straight_flush_times'])}',
  );
  final rateMax = asInt(terms['rate_max']) > 0
      ? asInt(terms['rate_max'])
      : 10000;
  final timesMax = asInt(terms['times_max']) > 0
      ? asInt(terms['times_max'])
      : 20;
  final result = await showGameRulesDrawer<Map<String, dynamic>>(
    context: context,
    kind: GameTableKind.russian,
    title: title,
    subtitle: 'ဖဲတန်းနှုန်း · အဆ — ပတ်လည်ရှင်း · နောက်ပွဲမှ အသက်ဝင်မည်',
    fields: (ctx, _) => [
      _section('ဖဲတန်း နှုန်း (point)'),
      _intField(top, 'အပေါ် ၃ ချပ်', hint: '၀–$rateMax'),
      _intField(mid, 'အလယ် ၅ ချပ်', hint: '၀–$rateMax'),
      _intField(bot, 'အောက် ၅ ချပ်', hint: '၀–$rateMax'),
      _section('အဆ'),
      _intField(trips, 'ထိပ်သုံး အဆ', hint: '၁–$timesMax'),
      _intField(quads, 'လေးချပ် အဆ', hint: '၁–$timesMax'),
      _intField(sf, 'စထရိတ်ဖလပ် အဆ', hint: '၁–$timesMax'),
      _note('ပြောင်းလဲမှုသည် နောက်တစ်ပွဲမှ စ၍ အသက်ဝင်မည်'),
    ],
    onSave: () {
      final next = {
        'top_rate': int.tryParse(top.text.trim()),
        'middle_rate': int.tryParse(mid.text.trim()),
        'bottom_rate': int.tryParse(bot.text.trim()),
        'top_trips_times': int.tryParse(trips.text.trim()),
        'quads_times': int.tryParse(quads.text.trim()),
        'straight_flush_times': int.tryParse(sf.text.trim()),
      };
      if (next.values.any((v) => v == null)) return null;
      return Map<String, dynamic>.from(next);
    },
  );
  top.dispose();
  mid.dispose();
  bot.dispose();
  trips.dispose();
  quads.dispose();
  sf.dispose();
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
    rates ??
        room['payout_rates'] as Map? ??
        terms['payout_rates'] as Map? ??
        const {},
  );
  final betMin = TextEditingController(
    text: '${asInt(room['bet_min'] ?? terms['bet_min'])}',
  );
  final betMax = TextEditingController(
    text: '${asInt(room['bet_max'] ?? terms['bet_max'])}',
  );
  final suit = TextEditingController(
    text: '${asInt(payout['suit_or_pair_times'] ?? 2)}',
  );
  final five = TextEditingController(
    text: '${asInt(payout['suited_five_times'] ?? 5)}',
  );
  final bu = TextEditingController(
    text: '${asInt(payout['bu_lay_times'] ?? 3)}',
  );
  final boo = TextEditingController(
    text: '${asInt(payout['boogyi_times'] ?? 5)}',
  );
  final houseMax = asInt(terms['bet_max']) > 0
      ? asInt(terms['bet_max'])
      : 10000;
  final result = await showGameRulesDrawer<Map<String, dynamic>>(
    context: context,
    kind: GameTableKind.boogyi,
    title: title,
    subtitle: 'လောင်းကြေး · လျော်ငွေအဆ — နောက်ပွဲမှ အသက်ဝင်မည်',
    fields: (ctx, _) => [
      _section('လောင်းကြေး (point)'),
      _intField(betMin, 'အနည်းဆုံး', hint: '၀–$houseMax'),
      _intField(betMax, 'အများဆုံး', hint: '၀–$houseMax'),
      _section('လျော်ငွေ အဆ'),
      _intField(suit, 'အပွင့်တူ / ကပ်', hint: '၁–၂၀'),
      _intField(five, 'အပွင့်တူ ၅ချပ်', hint: '၁–၂၀'),
      _intField(bu, 'ဘူးလေး', hint: '၁–၂၀'),
      _intField(boo, 'ဘူကြီး', hint: '၁–၂၀'),
      _note('ပြောင်းလဲမှုသည် နောက်တစ်ပွဲမှ စ၍ အသက်ဝင်မည်'),
    ],
    onSave: () {
      final next = {
        'bet_min': int.tryParse(betMin.text.trim()),
        'bet_max': int.tryParse(betMax.text.trim()),
        'suit_or_pair_times': int.tryParse(suit.text.trim()),
        'suited_five_times': int.tryParse(five.text.trim()),
        'bu_lay_times': int.tryParse(bu.text.trim()),
        'boogyi_times': int.tryParse(boo.text.trim()),
      };
      if (next.values.any((v) => v == null)) return null;
      return Map<String, dynamic>.from(next);
    },
  );
  betMin.dispose();
  betMax.dispose();
  suit.dispose();
  five.dispose();
  bu.dispose();
  boo.dispose();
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
  var minPure = asInt(settings['minPureRuns']) < 1
      ? 1
      : asInt(settings['minPureRuns']).clamp(1, 2);
  var maxJokers = asInt(settings['maxJokersPerMeld']).clamp(0, 4);
  var wrongShow = settings['wrongShowContinues'] != false;
  var allowDiscard = settings['allowDiscardDrawn'] != false;
  var allowAllJokers = settings['allowAllJokers'] == true;
  final maxFee = asInt(policy['maxGameFee']);
  final maxLone = asInt(policy['maxLoneRate']);
  final result = await showGameRulesDrawer<Map<String, dynamic>>(
    context: context,
    kind: GameTableKind.rummy,
    title: title,
    subtitle: 'ဂိမ်းကြေး · လုံးဖဲ · ပိတ်စည်းမျဉ်း — နောက်ပွဲမှ အသက်ဝင်မည်',
    fields: (ctx, setLocal) => [
      _section('ငွေနှုန်း'),
      _intField(fee, 'ဂိမ်းကြေး', hint: '၀–$maxFee'),
      _intField(lone, 'လုံးဖဲ နှုန်း', hint: '၀–$maxLone'),
      _section('စည်းမျဉ်း'),
      _dropdownInt(
        label: 'Pure sequence အနည်းဆုံး',
        value: minPure,
        items: const {1: '၁ ခု', 2: '၂ ခု'},
        onChanged: (v) => setLocal(() => minPure = v),
      ),
      _dropdownInt(
        label: 'Joker အများဆုံး / အုပ်',
        value: maxJokers,
        items: {for (var n = 0; n <= 4; n++) n: '$n'},
        onChanged: (v) => setLocal(() => maxJokers = v),
      ),
      _switchTile(
        title: 'မှားပိတ်ချန်ဆက်',
        value: wrongShow,
        onChanged: (v) => setLocal(() => wrongShow = v),
      ),
      _switchTile(
        title: 'ဆွဲဖဲ ချက်ချင်းစွန့်ခွင့်',
        value: allowDiscard,
        onChanged: (v) => setLocal(() => allowDiscard = v),
      ),
      _switchTile(
        title: 'Joker အကုန်သုံးခွင့်',
        value: allowAllJokers,
        onChanged: (v) => setLocal(() => allowAllJokers = v),
      ),
      _note('ပြောင်းလဲမှုသည် နောက်တစ်ပွဲမှ စ၍ အသက်ဝင်မည်'),
    ],
    onSave: () {
      final gf = int.tryParse(fee.text.trim());
      final lr = int.tryParse(lone.text.trim());
      if (gf == null || lr == null) return null;
      return {
        'settings': {
          'gameFee': gf,
          'loneRate': lr,
          'minPureRuns': minPure,
          'maxJokersPerMeld': maxJokers,
          'wrongShowContinues': wrongShow,
          'allowDiscardDrawn': allowDiscard,
          'allowAllJokers': allowAllJokers,
          'requirePure': true,
          'loneCards':
              settings['loneCards'] ??
              {
                'faces':
                    ((policy['loneCards'] as Map?)?['allowedFaces'] as List? ??
                    const []),
                'includeJokers':
                    (policy['loneCards'] as Map?)?['allowJokers'] == true,
              },
        },
      };
    },
  );
  fee.dispose();
  lone.dispose();
  return result;
}

/// Shared felt-and-gold side drawer used by every game's rules / အဆ editor.
Future<T?> showGameRulesDrawer<T>({
  required BuildContext context,
  required GameTableKind kind,
  required String title,
  String? subtitle,
  required List<Widget> Function(
    BuildContext context,
    void Function(VoidCallback fn) setLocal,
  )
  fields,
  required T? Function() onSave,
}) {
  final theme = GameTableStyle.theme(kind);
  return showGeneralDialog<T>(
    context: context,
    barrierDismissible: true,
    barrierLabel: 'rules-drawer',
    barrierColor: Colors.black.withValues(alpha: .55),
    transitionDuration: const Duration(milliseconds: 260),
    pageBuilder: (ctx, anim, secondary) {
      // Lift the drawer above the IME, then zero viewInsets inside so ListView
      // / TextField do not pad for the keyboard a second time.
      final mq = MediaQuery.of(ctx);
      final lift = EdgeInsets.only(
        top: mq.padding.top,
        bottom: mq.viewInsets.bottom + mq.padding.bottom,
      );
      return MediaQuery(
        data: mq.copyWith(
          viewInsets: EdgeInsets.zero,
          padding: mq.padding.copyWith(top: 0, bottom: 0),
        ),
        child: AnimatedPadding(
          duration: const Duration(milliseconds: 180),
          curve: Curves.easeOutCubic,
          padding: lift,
          child: Align(
            alignment: Alignment.centerRight,
            child: _RulesDrawerPanel(
              theme: theme,
              title: title,
              subtitle: subtitle,
              fields: fields,
              onSave: onSave,
            ),
          ),
        ),
      );
    },
    transitionBuilder: (ctx, anim, secondary, child) {
      final curved = CurvedAnimation(parent: anim, curve: Curves.easeOutCubic);
      return SlideTransition(
        position: Tween<Offset>(
          begin: const Offset(1, 0),
          end: Offset.zero,
        ).animate(curved),
        child: FadeTransition(opacity: curved, child: child),
      );
    },
  );
}

class _RulesDrawerPanel<T> extends StatefulWidget {
  const _RulesDrawerPanel({
    required this.theme,
    required this.title,
    this.subtitle,
    required this.fields,
    required this.onSave,
  });

  final GameTableTheme theme;
  final String title;
  final String? subtitle;
  final List<Widget> Function(
    BuildContext context,
    void Function(VoidCallback fn) setLocal,
  )
  fields;
  final T? Function() onSave;

  @override
  State<_RulesDrawerPanel<T>> createState() => _RulesDrawerPanelState<T>();
}

class _RulesDrawerPanelState<T> extends State<_RulesDrawerPanel<T>> {
  final _scroll = ScrollController();

  @override
  void dispose() {
    _scroll.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final size = MediaQuery.sizeOf(context);
    final width = math.min(
      420.0,
      math.max(300.0, size.width * (size.width > size.height ? .42 : .92)),
    );
    // Parent AnimatedPadding already reserved keyboard space — fill that slot only.
    return Material(
      color: Colors.transparent,
      child: SizedBox(
        width: width,
        height: double.infinity,
        child: DecoratedBox(
          decoration: BoxDecoration(
            gradient: LinearGradient(
              begin: Alignment.topCenter,
              end: Alignment.bottomCenter,
              colors: [
                widget.theme.nightMid,
                widget.theme.nightBg,
                const Color(0xff050807),
              ],
            ),
            border: Border(
              left: BorderSide(
                color: ShanPalette.rail.withValues(alpha: .55),
                width: 1.4,
              ),
            ),
            boxShadow: [
              BoxShadow(
                color: Colors.black.withValues(alpha: .45),
                blurRadius: 24,
                offset: const Offset(-8, 0),
              ),
            ],
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Container(
                padding: const EdgeInsets.fromLTRB(16, 14, 8, 12),
                decoration: BoxDecoration(
                  border: Border(
                    bottom: BorderSide(
                      color: ShanPalette.rail.withValues(alpha: .28),
                    ),
                  ),
                  gradient: LinearGradient(
                    colors: [
                      (widget.theme.feltTint ?? ShanPalette.rail).withValues(
                        alpha: .22,
                      ),
                      ShanPalette.rail.withValues(alpha: .12),
                      Colors.transparent,
                    ],
                  ),
                ),
                child: Row(
                  children: [
                    Container(
                      width: 8,
                      height: 28,
                      decoration: BoxDecoration(
                        color: widget.theme.feltTint ?? ShanPalette.gold,
                        borderRadius: BorderRadius.circular(4),
                        boxShadow: [
                          BoxShadow(
                            color: (widget.theme.feltTint ?? ShanPalette.gold)
                                .withValues(alpha: .35),
                            blurRadius: 8,
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            widget.title,
                            style: const TextStyle(
                              color: ShanPalette.cream,
                              fontWeight: FontWeight.w800,
                              fontSize: 16,
                              letterSpacing: .2,
                            ),
                          ),
                          if (widget.subtitle != null) ...[
                            const SizedBox(height: 3),
                            Text(
                              widget.subtitle!,
                              style: TextStyle(
                                color: Colors.white.withValues(alpha: .62),
                                fontSize: 11.5,
                                height: 1.25,
                              ),
                            ),
                          ],
                        ],
                      ),
                    ),
                    IconButton(
                      onPressed: () => Navigator.pop(context),
                      icon: Icon(
                        Icons.close,
                        color: Colors.white.withValues(alpha: .75),
                      ),
                    ),
                  ],
                ),
              ),
              Expanded(
                child: ListView(
                  controller: _scroll,
                  keyboardDismissBehavior:
                      ScrollViewKeyboardDismissBehavior.onDrag,
                  padding: const EdgeInsets.fromLTRB(16, 14, 16, 20),
                  children: widget.fields(context, setState),
                ),
              ),
              Padding(
                padding: const EdgeInsets.fromLTRB(14, 8, 14, 14),
                child: Row(
                  children: [
                    Expanded(
                      child: OutlinedButton(
                        onPressed: () => Navigator.pop(context),
                        style: OutlinedButton.styleFrom(
                          foregroundColor: Colors.white70,
                          side: BorderSide(
                            color: Colors.white.withValues(alpha: .22),
                          ),
                          padding: const EdgeInsets.symmetric(vertical: 14),
                          shape: RoundedRectangleBorder(
                            borderRadius: BorderRadius.circular(12),
                          ),
                        ),
                        child: const Text('ပယ်ဖျက်'),
                      ),
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      flex: 2,
                      child: FilledButton(
                        onPressed: () {
                          final value = widget.onSave();
                          if (value != null) Navigator.pop(context, value);
                        },
                        style: FilledButton.styleFrom(
                          backgroundColor: ShanPalette.rail,
                          foregroundColor: const Color(0xff1a1408),
                          padding: const EdgeInsets.symmetric(vertical: 14),
                          shape: RoundedRectangleBorder(
                            borderRadius: BorderRadius.circular(12),
                          ),
                        ),
                        child: const Text(
                          'သိမ်းမည်',
                          style: TextStyle(fontWeight: FontWeight.w800),
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

Widget _section(String label) => Padding(
  padding: const EdgeInsets.only(top: 6, bottom: 10),
  child: Row(
    children: [
      Icon(
        Icons.circle,
        size: 7,
        color: ShanPalette.gold.withValues(alpha: .85),
      ),
      const SizedBox(width: 8),
      Text(
        label,
        style: const TextStyle(
          color: ShanPalette.gold,
          fontWeight: FontWeight.w800,
          fontSize: 12.5,
        ),
      ),
    ],
  ),
);

Widget _note(String text) => Padding(
  padding: const EdgeInsets.only(top: 8, bottom: 4),
  child: Container(
    width: double.infinity,
    padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
    decoration: BoxDecoration(
      color: Colors.white.withValues(alpha: .05),
      borderRadius: BorderRadius.circular(10),
      border: Border.all(color: ShanPalette.rail.withValues(alpha: .22)),
    ),
    child: Text(
      text,
      style: TextStyle(
        color: Colors.white.withValues(alpha: .65),
        fontSize: 11.5,
        height: 1.3,
      ),
    ),
  ),
);

Widget _intField(
  TextEditingController c,
  String label, {
  String? hint,
}) => Padding(
  padding: const EdgeInsets.only(bottom: 10),
  child: TextField(
    controller: c,
    keyboardType: TextInputType.number,
    textInputAction: TextInputAction.next,
    inputFormatters: [FilteringTextInputFormatter.digitsOnly],
    // Extra room so Flutter scrolls this field above the IME inside the drawer ListView.
    scrollPadding: const EdgeInsets.fromLTRB(20, 20, 20, 140),
    style: const TextStyle(
      color: Colors.white,
      fontSize: 14,
      fontWeight: FontWeight.w600,
    ),
    cursorColor: ShanPalette.gold,
    decoration: InputDecoration(
      labelText: label,
      hintText: hint,
      labelStyle: TextStyle(color: Colors.white.withValues(alpha: .7)),
      hintStyle: TextStyle(
        color: Colors.white.withValues(alpha: .35),
        fontSize: 12,
      ),
      filled: true,
      fillColor: Colors.black.withValues(alpha: .28),
      contentPadding: const EdgeInsets.symmetric(horizontal: 12, vertical: 12),
      enabledBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(11),
        borderSide: BorderSide(color: Colors.white.withValues(alpha: .14)),
      ),
      focusedBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(11),
        borderSide: const BorderSide(color: ShanPalette.rail, width: 1.3),
      ),
    ),
  ),
);

Widget _switchTile({
  required String title,
  String? subtitle,
  required bool value,
  required ValueChanged<bool> onChanged,
}) => Padding(
  padding: const EdgeInsets.only(bottom: 6),
  child: SwitchListTile(
    contentPadding: EdgeInsets.zero,
    dense: true,
    activeThumbColor: ShanPalette.gold,
    activeTrackColor: ShanPalette.rail.withValues(alpha: .45),
    title: Text(
      title,
      style: const TextStyle(
        color: Colors.white,
        fontSize: 13.5,
        fontWeight: FontWeight.w600,
      ),
    ),
    subtitle: subtitle == null
        ? null
        : Text(
            subtitle,
            style: TextStyle(
              color: Colors.white.withValues(alpha: .55),
              fontSize: 11.5,
            ),
          ),
    value: value,
    onChanged: onChanged,
  ),
);

Widget _dropdownInt({
  required String label,
  required int value,
  required Map<int, String> items,
  required ValueChanged<int> onChanged,
}) => Padding(
  padding: const EdgeInsets.only(bottom: 10),
  child: DropdownButtonFormField<int>(
    initialValue: value,
    dropdownColor: const Color(0xff143326),
    style: const TextStyle(color: Colors.white, fontSize: 13),
    decoration: InputDecoration(
      labelText: label,
      labelStyle: TextStyle(color: Colors.white.withValues(alpha: .7)),
      filled: true,
      fillColor: Colors.black.withValues(alpha: .28),
      enabledBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(11),
        borderSide: BorderSide(color: Colors.white.withValues(alpha: .14)),
      ),
      focusedBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(11),
        borderSide: const BorderSide(color: ShanPalette.rail, width: 1.3),
      ),
    ),
    items: [
      for (final e in items.entries)
        DropdownMenuItem(value: e.key, child: Text(e.value)),
    ],
    onChanged: (v) {
      if (v != null) onChanged(v);
    },
  ),
);

(int, int) _bound(Map? bounds, String key, int low, int high) {
  final row = bounds?[key];
  if (row is List && row.length >= 2) {
    return (asInt(row[0]), asInt(row[1]));
  }
  return (low, high);
}
