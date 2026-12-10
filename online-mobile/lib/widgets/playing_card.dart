import 'package:flutter/material.dart';

/// The common face and back used by every card game in the mobile app.
class PlayingCardView extends StatelessWidget {
  const PlayingCardView({super.key, required this.card, required this.height, this.lifted = false});

  /// `null` draws the card back; otherwise the server's rank/suit object is drawn face up.
  final Map? card;
  final double height;
  final bool lifted;

  static const _suits = {'spades': '♠', 'hearts': '♥', 'diamonds': '♦', 'clubs': '♣'};

  @override
  Widget build(BuildContext context) {
    final width = height * .69;
    if (card == null) return PlayingCardBack(height: height);
    final suit = _suits['${card!['suit']}'] ?? '';
    final joker = card!['joker'] == true || '${card!['rank']}'.toUpperCase() == 'JOKER';
    final red = suit == '♥' || suit == '♦' || (joker && card!['color'] == 'red');
    final ink = red ? const Color(0xffc5263a) : const Color(0xff17202e);
    final corner = joker ? 'JK' : '${card!['rank']}\n$suit';
    return AnimatedContainer(
      duration: const Duration(milliseconds: 130),
      transform: Matrix4.translationValues(0, lifted ? -10 : 0, 0),
      width: width,
      height: height,
      decoration: BoxDecoration(
        color: const Color(0xfffffdf8),
        borderRadius: BorderRadius.circular(height * .065),
        border: Border.all(color: lifted ? const Color(0xffffc84d) : const Color(0xfff4efe4), width: lifted ? 2.5 : 1.2),
        boxShadow: [BoxShadow(
          color: lifted ? const Color(0x997a451b) : Colors.black45,
          blurRadius: lifted ? 7 : 3,
          offset: const Offset(1, 2),
        )],
      ),
      child: Stack(children: [
        Positioned(left: 2, top: 1, child: _corner(corner, ink, height)),
        Center(child: joker
            ? RotatedBox(quarterTurns: 3, child: Text('JOKER', style: TextStyle(
                color: ink, fontSize: height * .13, fontWeight: FontWeight.w900, letterSpacing: 1)))
            : Text(suit, style: TextStyle(color: ink, fontSize: height * .48, height: 1))),
      ]),
    );
  }

  Widget _corner(String text, Color ink, double height) => Text(text,
    textAlign: TextAlign.center,
    style: TextStyle(color: ink, fontSize: height * .22, height: .82, fontWeight: FontWeight.w800));
}

class PlayingCardBack extends StatelessWidget {
  const PlayingCardBack({super.key, required this.height});
  final double height;

  @override
  Widget build(BuildContext context) => Container(
    width: height * .69,
    height: height,
    padding: EdgeInsets.all(height * .045),
    decoration: BoxDecoration(
      color: const Color(0xfff4efe4),
      borderRadius: BorderRadius.circular(height * .065),
      boxShadow: const [BoxShadow(color: Colors.black45, blurRadius: 3, offset: Offset(1, 2))],
    ),
    child: Container(
      decoration: BoxDecoration(
        gradient: const LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight,
          colors: [Color(0xffa63e50), Color(0xff762b3d)]),
        borderRadius: BorderRadius.circular(height * .045),
        border: Border.all(color: const Color(0xffe2b7a8), width: height * .018),
      ),
      child: Center(child: Stack(alignment: Alignment.center, children: [
        Icon(Icons.auto_awesome, color: const Color(0x55ffe4c3), size: height * .48),
        Text('♠', style: TextStyle(color: const Color(0xfff4d7b6), fontSize: height * .36,
          shadows: const [Shadow(color: Color(0xff4b1725), blurRadius: 2)])),
      ])),
    ),
  );
}
