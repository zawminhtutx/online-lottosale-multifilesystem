import 'package:flutter/material.dart';

import 'shan_palette.dart';

/// Casino-style pill action for the Shan table bar.
class ShanActionButton extends StatelessWidget {
  const ShanActionButton({
    super.key,
    required this.label,
    required this.onPressed,
    this.primary = true,
    this.danger = false,
  });

  final String label;
  final VoidCallback? onPressed;
  final bool primary;
  final bool danger;

  @override
  Widget build(BuildContext context) {
    final enabled = onPressed != null;
    final top = danger
        ? const Color(0xffc0392b)
        : primary
        ? const Color(0xffd4a017)
        : const Color(0xff1e6b45);
    final bottom = danger
        ? const Color(0xff7a1f16)
        : primary
        ? const Color(0xff8a6a12)
        : const Color(0xff0d3d28);
    return Padding(
      padding: const EdgeInsets.only(left: 6),
      child: Material(
        color: Colors.transparent,
        child: InkWell(
          onTap: onPressed,
          borderRadius: BorderRadius.circular(22),
          child: Opacity(
            opacity: enabled ? 1 : .42,
            child: Ink(
              decoration: BoxDecoration(
                borderRadius: BorderRadius.circular(22),
                gradient: LinearGradient(
                  begin: Alignment.topCenter,
                  end: Alignment.bottomCenter,
                  colors: [top, bottom],
                ),
                border: Border.all(
                  color: ShanPalette.gold.withValues(alpha: .55),
                  width: 1.2,
                ),
                boxShadow: const [
                  BoxShadow(
                    color: Colors.black54,
                    blurRadius: 6,
                    offset: Offset(0, 3),
                  ),
                ],
              ),
              child: Padding(
                padding: const EdgeInsets.symmetric(
                  horizontal: 14,
                  vertical: 9,
                ),
                child: Text(
                  label,
                  style: const TextStyle(
                    color: Colors.white,
                    fontWeight: FontWeight.w800,
                    fontSize: 13,
                    letterSpacing: .2,
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
