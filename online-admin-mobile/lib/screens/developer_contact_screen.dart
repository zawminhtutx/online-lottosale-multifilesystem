import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';

class DeveloperContactScreen extends StatelessWidget {
  const DeveloperContactScreen({super.key});

  static const _phone = '092053454';
  static const _email = 'zawminhtutx@gmail.com';
  static final _telegram = Uri.parse('https://t.me/onlinelotto888');
  static final _youtube = Uri.parse('https://www.youtube.com/@zawminhtutx/posts');

  Future<void> _open(BuildContext context, Uri uri) async {
    final opened = await launchUrl(uri, mode: LaunchMode.externalApplication);
    if (!opened && context.mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Link ကို ဖွင့်၍ မရပါ')),
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Scaffold(
      appBar: AppBar(title: const Text('Developer ကို ဆက်သွယ်ရန်')),
      body: SafeArea(
        child: ListView(
          padding: const EdgeInsets.all(24),
          children: [
            Icon(Icons.support_agent, size: 62, color: theme.colorScheme.primary),
            const SizedBox(height: 14),
            Text(
              'Account အသစ်ဖွင့်လိုပါက Developer ကို ဆက်သွယ်ပါ',
              textAlign: TextAlign.center,
              style: theme.textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w700),
            ),
            const SizedBox(height: 28),
            Card(
              child: Padding(
                padding: const EdgeInsets.all(16),
                child: Row(
                  children: [
                    const Icon(Icons.phone),
                    const SizedBox(width: 12),
                    const Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text('Phone number'),
                          SizedBox(height: 3),
                          Text(_phone, style: TextStyle(fontSize: 18, fontWeight: FontWeight.w800)),
                        ],
                      ),
                    ),
                    FilledButton.icon(
                      onPressed: () => _open(context, Uri.parse('tel:$_phone')),
                      icon: const Icon(Icons.call),
                      label: const Text('Call Now'),
                    ),
                  ],
                ),
              ),
            ),
            const SizedBox(height: 12),
            Card(
              child: ListTile(
                leading: const Icon(Icons.email_outlined),
                title: const Text('Email address'),
                subtitle: const Text(_email),
                onTap: () => _open(context, Uri.parse('mailto:$_email')),
              ),
            ),
            const SizedBox(height: 24),
            Row(
              children: [
                Expanded(
                  child: SizedBox(
                    height: 46,
                    child: FilledButton.icon(
                      onPressed: () => _open(context, _youtube),
                      icon: const Icon(Icons.play_circle_fill),
                      label: const Text('Youtube'),
                      style: FilledButton.styleFrom(
                        backgroundColor: const Color(0xFFFF0000),
                        foregroundColor: Colors.white,
                      ),
                    ),
                  ),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: SizedBox(
                    height: 46,
                    child: FilledButton.icon(
                      onPressed: () => _open(context, _telegram),
                      icon: const Icon(Icons.telegram),
                      label: const Text('Telegram'),
                      style: FilledButton.styleFrom(
                        backgroundColor: const Color(0xFF229ED9),
                        foregroundColor: Colors.white,
                      ),
                    ),
                  ),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}
