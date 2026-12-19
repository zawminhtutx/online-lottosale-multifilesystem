import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import 'screens/game_rooms_shell.dart';
import 'screens/home_shell.dart';
import 'screens/welcome_screen.dart';
import 'services/session.dart';
import 'widgets/connection_status.dart';

// Online Lotto — the mobile app for OnlineLotto *user* accounts: same look as the POS mobile app
// (lottery-system/mobile), but every screen reads and writes the OnlineLotto server's API.
Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  signedOutHome = (_) {
    GameRoomsShell.fullBleed.value = false;
    return const WelcomeScreen();
  };
  final session = Session();
  runApp(
    ChangeNotifierProvider.value(value: session, child: const OnlineLottoApp()),
  );
  await session.load();
}

class OnlineLottoApp extends StatelessWidget {
  const OnlineLottoApp({super.key});

  @override
  Widget build(BuildContext context) {
    final session = context.watch<Session>();
    return MaterialApp(
      navigatorKey: navigatorKey,
      title: 'Lotto',
      debugShowCheckedModeBanner: false,
      theme: ThemeData(
        // The whole app in Poppins Light 300 (bundled; see pubspec.yaml). Myanmar text uses the system font.
        fontFamily: 'Poppins',
        colorScheme: ColorScheme.fromSeed(seedColor: const Color(0xFF7C3AED)),
        useMaterial3: true,
        scaffoldBackgroundColor: const Color(0xFFF1F5F9),
        appBarTheme: const AppBarTheme(
          backgroundColor: Colors.white,
          surfaceTintColor: Colors.white,
          elevation: .5,
          centerTitle: false,
        ),
      ),
      // Signing out (or an expired token) swaps the whole navigator back to Login.
      // Portrait stays phone-width on tablets so forms and cards keep their intended layout.
      // Games need the entire display in landscape, including on tablets.
      builder: (context, child) => ValueListenableBuilder<bool>(
        valueListenable: GameRoomsShell.fullBleed,
        builder: (context, inGame, _) {
        final media = MediaQuery.of(context);
        final contentWidth = GameRoomsShell.frameWidth(media.size, inGame);
        return ColoredBox(
          color: const Color(0xFFE2E8F0),
          child: Center(
            child: ConstrainedBox(
              constraints: GameRoomsShell.frameConstraints(media.size, inGame),
              child: MediaQuery(
                data: media.copyWith(
                  size: Size(contentWidth, media.size.height),
                  textScaler: media.textScaler.clamp(
                    minScaleFactor: 0.9,
                    maxScaleFactor: 1.3,
                  ),
                ),
                // Over every screen, on every route: whether the line is still answering.
                child: Stack(
                  children: [
                    child ?? const SizedBox.shrink(),
                    const Positioned(
                      top: 0,
                      left: 0,
                      right: 0,
                      child: SafeArea(
                        child: Align(
                          alignment: Alignment.topCenter,
                          child: ConnectionStatus(),
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
        );
        },
      ),
      home: !session.ready
          ? const Scaffold(body: Center(child: CircularProgressIndicator()))
          : session.user == null
          ? const WelcomeScreen()
          : const HomeShell(),
    );
  }
}
