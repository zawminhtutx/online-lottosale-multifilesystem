import 'package:flutter/material.dart';

import 'game_rooms_shell.dart';
import 'game_table_style.dart';
import 'russian_rules.dart';

/// Read-before-entry page for public card rooms. Returning true is the user's consent to enter.
/// Always shown in landscape, styled like the game table (felt / navy chrome).
class RoomRulesGate extends StatefulWidget {
  const RoomRulesGate({super.key, required this.game});

  final String game;

  @override
  State<RoomRulesGate> createState() => _RoomRulesGateState();
}

class _RoomRulesGateState extends State<RoomRulesGate>
    with WidgetsBindingObserver {
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    GameRoomsShell.lockLandscape();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    // The room lobby and its table are both landscape. In particular, an
    // accepted public-room gate pops before the join request finishes; briefly
    // switching to portrait here made the phone rotate until the table opened.
    GameRoomsShell.lockLandscape();
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) GameRoomsShell.lockLandscape();
  }

  GameTableKind get _kind {
    switch (widget.game) {
      case 'ရာရှင်':
        return GameTableKind.russian;
      case 'ဘူကြီး':
        return GameTableKind.boogyi;
      case 'ဘစ်ဂျူး':
      case 'Big 2':
        return GameTableKind.big2;
      case 'ပိုကာ':
        return GameTableKind.rummy;
      default:
        return GameTableKind.shan;
    }
  }

  @override
  Widget build(BuildContext context) {
    final russian = widget.game == 'ရာရှင်';
    final boogyi = widget.game == 'ဘူကြီး';
    final kind = _kind;
    final theme = GameTableStyle.theme(kind);
    final accent = boogyi
        ? const Color(0xffff6b7a)
        : russian
        ? const Color(0xffffa0a9)
        : const Color(0xffffdc91);

    return Scaffold(
      backgroundColor: theme.nightBg,
      body: Container(
        decoration: GameTableStyle.backgroundFor(kind),
        child: SafeArea(
          child: Padding(
            padding: const EdgeInsets.fromLTRB(14, 8, 14, 10),
            child: Column(
              children: [
                Row(
                  children: [
                    IconButton(
                      onPressed: () => Navigator.pop(context, false),
                      icon: const Icon(Icons.arrow_back, color: Colors.white70),
                      tooltip: 'ပြန်ထွက်မည်',
                    ),
                    Expanded(
                      child: Text(
                        '${widget.game} ကစားနည်း',
                        textAlign: TextAlign.center,
                        style: TextStyle(
                          color: accent,
                          fontWeight: FontWeight.w800,
                          fontSize: 16,
                        ),
                      ),
                    ),
                    const SizedBox(width: 48),
                  ],
                ),
                const SizedBox(height: 4),
                Expanded(
                  child: LayoutBuilder(
                    builder: (context, box) {
                      return Container(
                        width: double.infinity,
                        decoration: GameTableStyle.felt(
                          kind,
                          box.maxWidth,
                          box.maxHeight,
                        ),
                        clipBehavior: Clip.antiAlias,
                        child: Stack(
                          children: [
                            Positioned.fill(
                              child: DecoratedBox(
                                decoration: BoxDecoration(
                                  gradient: LinearGradient(
                                    begin: Alignment.topCenter,
                                    end: Alignment.bottomCenter,
                                    colors: [
                                      Colors.black.withValues(alpha: .25),
                                      Colors.black.withValues(alpha: .45),
                                    ],
                                  ),
                                ),
                              ),
                            ),
                            Padding(
                              padding: const EdgeInsets.fromLTRB(
                                18,
                                14,
                                18,
                                12,
                              ),
                              child: SingleChildScrollView(
                                child: DefaultTextStyle(
                                  style: const TextStyle(
                                    color: Colors.white,
                                    height: 1.45,
                                    fontSize: 13.5,
                                  ),
                                  child: russian
                                      ? const _RulesChrome(
                                          child: RussianRules(),
                                        )
                                      : boogyi
                                      ? const _BoogyiRules()
                                      : const _Big2Rules(),
                                ),
                              ),
                            ),
                          ],
                        ),
                      );
                    },
                  ),
                ),
                const SizedBox(height: 10),
                Row(
                  children: [
                    Expanded(
                      child: OutlinedButton(
                        onPressed: () => Navigator.pop(context, false),
                        style: OutlinedButton.styleFrom(
                          foregroundColor: Colors.white70,
                          side: const BorderSide(color: Colors.white38),
                          padding: const EdgeInsets.symmetric(vertical: 12),
                        ),
                        child: const Text('ပြန်ထွက်မည်'),
                      ),
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      flex: 2,
                      child: FilledButton.icon(
                        onPressed: () => Navigator.pop(context, true),
                        icon: const Icon(Icons.check_circle_outline),
                        label: const Text('ဖတ်ပြီးပါပြီ၊ ဝင်မည်'),
                        style: FilledButton.styleFrom(
                          backgroundColor: const Color(0xffbe394d),
                          foregroundColor: Colors.white,
                          padding: const EdgeInsets.symmetric(vertical: 12),
                        ),
                      ),
                    ),
                  ],
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// Wrap RussianRules so its Theme-based title still reads on the felt.
class _RulesChrome extends StatelessWidget {
  const _RulesChrome({required this.child});
  final Widget child;

  @override
  Widget build(BuildContext context) {
    return Theme(
      data: Theme.of(context).copyWith(
        textTheme: Theme.of(context).textTheme.apply(
          bodyColor: Colors.white,
          displayColor: const Color(0xffffdc91),
        ),
      ),
      child: DefaultTextStyle.merge(
        style: const TextStyle(color: Colors.white, height: 1.45),
        child: child,
      ),
    );
  }
}

class _Big2Rules extends StatelessWidget {
  const _Big2Rules();

  @override
  Widget build(BuildContext context) => const Column(
    crossAxisAlignment: CrossAxisAlignment.start,
    children: [
      _RuleTitle('ဘစ်ဂျူး (Big 2) ကစားနည်းနှင့် စည်းကမ်း'),
      SizedBox(height: 10),
      _RuleBullet('ကစားသူတိုင်း ဖဲ ၁၃ ချပ်စီရမည်။'),
      _RuleBullet(
        'ကိုယ့်အလှည့်တွင် စားပွဲပေါ်က အတွဲကို အနိုင်ယူနိုင်သော ဖဲတစ်ချပ်၊ တစ်စုံ၊ သုံးချပ်၊ သို့မဟုတ် ငါးချပ်အတွဲကို ချပါ။ မချလိုလျှင် Pass ကိုနှိပ်ပါ။',
      ),
      _RuleBullet('ဖဲအမျိုးအစားအဆင့် — တစ်ချပ် < တစ်စုံ < သုံးချပ် < ငါးချပ်။'),
      _RuleBullet(
        'ငါးချပ်အတွဲတွင် Straight < Flush < Full House < Four of a Kind + တစ်ချပ် < Straight Flush။',
      ),
      _RuleBullet(
        'အမျိုးအစားနှင့် ဖဲတန်ဖိုးတူလျှင် သတ်မှတ်ထားသော အမြင့်ဖဲ/အပွင့်ဖြင့် နှိုင်းယှဉ်မည်။',
      ),
      _RuleBullet(
        'ဖဲအားလုံးကို အရင်ဆုံးချပြီးသူ ပွဲနိုင်သည်။ ပွဲဝင်ကြေးနှင့် ဖဲတစ်ချပ်နှုန်းကို room ဖွင့်စဉ်ပြထားသည့်အတိုင်းတွက်မည်။',
      ),
    ],
  );
}

class _BoogyiRules extends StatelessWidget {
  const _BoogyiRules();

  @override
  Widget build(BuildContext context) => const Column(
    crossAxisAlignment: CrossAxisAlignment.start,
    children: [
      _RuleTitle('ဘူကြီး ကစားနည်းနှင့် စည်းကမ်း'),
      SizedBox(height: 10),
      _RuleBullet(
        'ကစားသမား ၂–၆ ဦး။ တစ်ဦးကို ဖဲ ၅ ချပ် (အပေါ် ၂ + အောက် ၃)။ A=1၊ 10/J/Q/K=0။',
      ),
      _RuleBullet('အောက် ၃ချပ် ပေါင်း ဆယ်ပြည့်မှ ဖြစ်ဖဲ၊ မပြည့်ရင် ပျက်ဖဲ။'),
      _RuleBullet(
        'ဘူကြီး — ဖြစ်ဖဲ + အပေါ် ၂ချပ်လည်း ဆယ်ပြည့်။ ပေါက် ၁–၉ အားလုံးကို နိုင်သည်။',
      ),
      _RuleBullet('ဘူးလေး — ဖဲ ၅ချပ်လုံး ပေါင်း ≤ ၁၁။ ဘူကြီးပြီး အကြီးဆုံး။'),
      _RuleBullet(
        'ပုံမှန်ပေါက် ၉ အကောင်းဆုံး။ ပေါက်တူရင် A>K>Q>J>10>…>2၊ အဆင့်တူရင် စပိတ် အမြင့်ဆုံး။',
      ),
      _RuleBullet(
        'အပွင့်တူ အပေါ်၂ (သို့) ကပ် = x2။ အပွင့်တူ အောက်၃ + အပွင့်တူ အပေါ်၂ = x5။',
      ),
      _RuleBullet(
        'ဒိုင်နှင့်သာ ယှဉ်ရှင်းသည်။ လူတစ်ဦးထဲဆို bot က ဒိုင်။ လူ ၂+ ရှိရင် ဒိုင်မေး / auto ရွေး။',
      ),
    ],
  );
}

class _RuleTitle extends StatelessWidget {
  const _RuleTitle(this.text);
  final String text;

  @override
  Widget build(BuildContext context) => Text(
    text,
    style: const TextStyle(
      color: Color(0xffffdc91),
      fontSize: 16,
      fontWeight: FontWeight.w800,
      height: 1.3,
    ),
  );
}

class _RuleBullet extends StatelessWidget {
  const _RuleBullet(this.text);
  final String text;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(bottom: 8),
    child: Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const Padding(
          padding: EdgeInsets.only(top: 5),
          child: Icon(Icons.circle, size: 7, color: Color(0xffffdc91)),
        ),
        const SizedBox(width: 8),
        Expanded(
          child: Text(
            text,
            style: const TextStyle(
              color: Colors.white,
              height: 1.45,
              fontSize: 13.5,
            ),
          ),
        ),
      ],
    ),
  );
}
