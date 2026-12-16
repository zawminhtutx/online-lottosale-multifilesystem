import 'package:flutter/material.dart';

import '../widgets/playing_card.dart';
import 'shan_seats.dart' show shanPointLabel;

/// Server-settled amounts: delta is before the house fee; net is what the
/// player's balance changes by once the reserved stake has been returned.
class RussianResultTable extends StatelessWidget {
  const RussianResultTable({
    super.key,
    required this.result,
    required this.onClose,
    required this.onCloseAndStart,
    required this.seconds,
  });
  final Map result;
  final VoidCallback? onClose;
  final VoidCallback? onCloseAndStart;
  final int seconds;

  String _signed(num value) => value > 0
      ? '+${shanPointLabel(value)}'
      : value < 0
      ? '−${shanPointLabel(value.abs())}'
      : '0';

  @override
  Widget build(BuildContext context) {
    final seats = (result['seats'] as List? ?? const []).cast<Map>();
    final pairs = (result['pairs'] as List? ?? const []).cast<Map>();
    String name(Object? id) {
      final seat = seats.where((row) => row['user_id'] == id).firstOrNull;
      return '${seat?['name_mm'] ?? seat?['name'] ?? seat?['username'] ?? id}';
    }

    void showPair(Map pair) {
      final a = seats.firstWhere((row) => row['user_id'] == pair['a']);
      final b = seats.firstWhere((row) => row['user_id'] == pair['b']);
      Widget cards(Map seat, String tier) {
        final list = (seat[tier] as List? ?? const []).cast<Map>();
        return Wrap(
          spacing: 5,
          runSpacing: 5,
          children: list
              .map(
                (card) => PlayingCardView(
                  card: card,
                  height: 62,
                  pipAlignment: const Alignment(.9, .9),
                ),
              )
              .toList(),
        );
      }

      showDialog<void>(
        context: context,
        builder: (context) => AlertDialog(
          title: Text('${name(pair['a'])}  နှင့်  ${name(pair['b'])}'),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                for (final tier in [
                  ('top', 'အပေါ်'),
                  ('middle', 'အလယ်'),
                  ('bottom', 'အောက်'),
                ]) ...[
                  Text(
                    '${tier.$2} · ${_signed((pair['${tier.$1}_points'] as num?) ?? 0)} point',
                    style: const TextStyle(fontWeight: FontWeight.bold),
                  ),
                  Text(name(pair['a'])),
                  cards(a, tier.$1),
                  Text(name(pair['b'])),
                  cards(b, tier.$1),
                  const SizedBox(height: 10),
                ],
              ],
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(context),
              child: const Text('ပြန်သွားမည်'),
            ),
          ],
        ),
      );
    }

    return Dialog(
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 800, maxHeight: 500),
        child: Padding(
          padding: const EdgeInsets.all(12),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(
                'ပွဲ #${result['id']} အရှုံးအနိုင်စာရင်း',
                style: Theme.of(context).textTheme.titleLarge,
              ),
              const SizedBox(height: 8),
              Flexible(
                child: SingleChildScrollView(
                  child: Column(
                    children: [
                      SingleChildScrollView(
                        scrollDirection: Axis.horizontal,
                        child: DataTable(
                          columnSpacing: 20,
                          columns: const [
                            DataColumn(label: Text('ကစားသမား')),
                            DataColumn(label: Text('အနိုင် / အရှုံး')),
                            DataColumn(label: Text('အကောက်')),
                            DataColumn(label: Text('အသားတင်')),
                          ],
                          rows: seats.map((seat) {
                            final delta = (seat['delta'] as num?) ?? 0;
                            final fee = (seat['fee'] as num?) ?? 0;
                            return DataRow(
                              cells: [
                                DataCell(Text(name(seat['user_id']))),
                                DataCell(Text(_signed(delta))),
                                DataCell(Text(shanPointLabel(fee))),
                                DataCell(Text(_signed(delta - fee))),
                              ],
                            );
                          }).toList(),
                        ),
                      ),
                      if (pairs.isNotEmpty) ...[
                        const SizedBox(height: 12),
                        const Text(
                          'တစ်ဦးချင်း နှိုင်းယှဉ်ချက် (ပထမကစားသမား၏ ရလဒ်)',
                        ),
                        SingleChildScrollView(
                          scrollDirection: Axis.horizontal,
                          child: DataTable(
                            columnSpacing: 16,
                            columns: const [
                              DataColumn(label: Text('ကစားသမား')),
                              DataColumn(label: Text('ယှဉ်သူ')),
                              DataColumn(label: Text('အပေါ်')),
                              DataColumn(label: Text('အလယ်')),
                              DataColumn(label: Text('အောက်')),
                              DataColumn(label: Text('စုစုပေါင်း')),
                            ],
                            rows: pairs
                                .map(
                                  (pair) => DataRow(
                                    onSelectChanged: (_) => showPair(pair),
                                    cells: [
                                      DataCell(Text(name(pair['a']))),
                                      DataCell(Text(name(pair['b']))),
                                      DataCell(
                                        Text(
                                          _signed(
                                            (pair['top_points'] as num?) ?? 0,
                                          ),
                                        ),
                                      ),
                                      DataCell(
                                        Text(
                                          _signed(
                                            (pair['middle_points'] as num?) ??
                                                0,
                                          ),
                                        ),
                                      ),
                                      DataCell(
                                        Text(
                                          _signed(
                                            (pair['bottom_points'] as num?) ??
                                                0,
                                          ),
                                        ),
                                      ),
                                      DataCell(
                                        Text(
                                          _signed(
                                            (pair['points'] as num?) ?? 0,
                                          ),
                                        ),
                                      ),
                                    ],
                                  ),
                                )
                                .toList(),
                          ),
                        ),
                      ],
                    ],
                  ),
                ),
              ),
              const SizedBox(height: 8),
              Wrap(
                alignment: WrapAlignment.center,
                spacing: 8,
                runSpacing: 4,
                children: [
                  OutlinedButton(
                    onPressed: onClose,
                    child: const Text('ပိတ်မည်'),
                  ),
                  FilledButton(
                    onPressed: seconds > 0 ? null : onCloseAndStart,
                    child: Text(
                      seconds > 0
                          ? 'ပွဲသစ်စရန် $seconds စက္ကန့်'
                          : 'ပိတ်ပြီး ပွဲသစ်စ',
                    ),
                  ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }
}
