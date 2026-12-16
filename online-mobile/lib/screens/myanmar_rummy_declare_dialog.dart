import 'package:flutter/material.dart';

/// Builds a declaration from physical card IDs. Meld validity is decided by the server.
class MyanmarRummyDeclareDialog extends StatefulWidget {
  const MyanmarRummyDeclareDialog({super.key, required this.cards});
  final List<Map> cards;
  @override
  State<MyanmarRummyDeclareDialog> createState() =>
      _MyanmarRummyDeclareDialogState();
}

class _MyanmarRummyDeclareDialogState extends State<MyanmarRummyDeclareDialog> {
  // -1 is the face-down discard; 0..3 are meld slots. Unassigned cards have no entry.
  final Map<String, int> assignments = {};
  int target = -1;

  String _label(Map card) {
    if (card['joker'] == true)
      return card['color'] == 'red' ? 'Joker 🔴' : 'Joker ⚫';
    final suit = switch (card['suit']) {
      'spades' => '♠',
      'hearts' => '♥',
      'diamonds' => '♦',
      'clubs' => '♣',
      _ => '',
    };
    return '${card['rank']}$suit';
  }

  void _assign(String id) {
    setState(() {
      if (assignments[id] == target) {
        assignments.remove(id);
        return;
      }
      if (target == -1) assignments.removeWhere((key, value) => value == -1);
      assignments[id] = target;
    });
  }

  @override
  Widget build(BuildContext context) {
    final groups = List.generate(
      4,
      (index) => widget.cards
          .where((card) => assignments[card['id']] == index)
          .map((card) => card['id'] as String)
          .toList(),
    );
    final nonEmpty = groups.where((group) => group.isNotEmpty).toList();
    final discarded = assignments.entries
        .where((entry) => entry.value == -1)
        .map((entry) => entry.key)
        .toList();
    final ready =
        widget.cards.length == 14 &&
        discarded.length == 1 &&
        assignments.length == 14 &&
        nonEmpty.every((group) => group.length >= 3 && group.length <= 5);
    return AlertDialog(
      title: const Text('ကိုယ်တိုင်ဖဲစီပြီး ပိတ်မည်'),
      content: SizedBox(
        width: 640,
        child: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const Text(
                'ပစ်ဖဲ သို့မဟုတ် အုပ်စုကိုရွေးပြီး ဖဲတစ်ချပ်ချင်း နှိပ်ပါ။ ထပ်နှိပ်လျှင် ရွေးချယ်မှု ပြန်ဖြုတ်မည်။',
              ),
              const SizedBox(height: 8),
              Wrap(
                spacing: 5,
                runSpacing: 4,
                children: [
                  ChoiceChip(
                    key: const ValueKey('meld-target-discard'),
                    label: Text('ပစ်ဖဲ ${discarded.length}/1'),
                    selected: target == -1,
                    onSelected: (_) => setState(() => target = -1),
                  ),
                  for (var i = 0; i < groups.length; i++)
                    ChoiceChip(
                      key: ValueKey('meld-target-$i'),
                      label: Text('အုပ်စု ${i + 1} (${groups[i].length})'),
                      selected: target == i,
                      onSelected: (_) => setState(() => target = i),
                    ),
                ],
              ),
              const SizedBox(height: 8),
              Wrap(
                spacing: 5,
                runSpacing: 4,
                children: [
                  for (final card in widget.cards)
                    Builder(
                      builder: (context) {
                        final id = card['id'] as String;
                        final slot = assignments[id];
                        return ActionChip(
                          key: ValueKey('meld-card-$id'),
                          onPressed: () => _assign(id),
                          backgroundColor: slot == null
                              ? null
                              : slot == -1
                              ? Colors.orange.shade100
                              : Colors.green.shade100,
                          label: Text(
                            '${_label(card)}${slot == null
                                ? ''
                                : slot == -1
                                ? ' • ပစ်'
                                : ' • ${slot + 1}'}',
                          ),
                        );
                      },
                    ),
                ],
              ),
              const SizedBox(height: 8),
              const Text(
                'ဖဲ ၁ ချပ်ပစ်ပြီး ကျန် ၁၃ ချပ်ကို ၃–၅ ချပ်စီ အုပ်စုခွဲပါ။ မှားပိတ်လျှင် ပွဲဆုံးပြီး အခြားသူများကို လျော်ရမည်။',
              ),
            ],
          ),
        ),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: const Text('မပိတ်သေးပါ'),
        ),
        FilledButton(
          key: const ValueKey('meld-submit'),
          onPressed: !ready
              ? null
              : () async {
                  final confirm = await showDialog<bool>(
                    context: context,
                    builder: (context) => AlertDialog(
                      title: const Text('ဖဲပိတ်မလား။'),
                      content: const Text(
                        'Server က စစ်ဆေးမည်။ မှားပိတ်လျှင် ပွဲဆုံးပြီး ဂိမ်းကြေးလျော်ကာ လုံးဖဲနှင့် အကောက် ရှင်းမည်။',
                      ),
                      actions: [
                        TextButton(
                          onPressed: () => Navigator.pop(context, false),
                          child: const Text('ပြန်စစ်မည်'),
                        ),
                        FilledButton(
                          onPressed: () => Navigator.pop(context, true),
                          child: const Text('ပိတ်မည်'),
                        ),
                      ],
                    ),
                  );
                  if (confirm == true && context.mounted)
                    Navigator.pop(context, {
                      'discardId': discarded.single,
                      'groups': nonEmpty,
                    });
                },
          child: const Text('ဖဲပိတ်မည်'),
        ),
      ],
    );
  }
}
