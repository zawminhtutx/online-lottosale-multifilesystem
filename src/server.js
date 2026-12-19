import { app } from './app.js';
import { config } from './config.js';
import { attachLive } from './live.js';
import { startAutoOpen } from './services/auto-open.js';
import { startDbBackup } from './services/db-backup.js';
import { startLedgerMail } from './services/ledger-mail.js';
import { startLedgerTelegram } from './services/ledger-telegram.js';
import { startLocalRecovery, startOnlineRecovery } from './services/shan-local-recovery.js';
import { startLocalBotClock, startOnlineBotClock } from './services/shan-local-clock.js';
import { startRussianClock } from './services/russian-clock.js';
import { startBoogyiClock } from './services/boogyi-clock.js';
import { startRummyRecovery } from './games/myanmar-rummy/recovery.js';
import { startPrivateRoomClock } from './services/private-room-rent.js';

const localTest = process.env.SHAN_LOCAL_GAME === '1' && process.env.NODE_ENV !== 'production' && config.dbUrl.startsWith('file:');
const server = app.listen(config.port, localTest ? '127.0.0.1' : undefined, () => {
  console.log(`OnlineLotto API listening on http://localhost:${config.port}`);
});
attachLive(server);
// The local worker is restricted to the isolated file-backed test environment.
if (localTest) { startLocalRecovery(); startLocalBotClock(); }
// Workers check the current database setting on each tick, allowing game mode
// to be enabled from the dashboard after this process has started.
else { startOnlineRecovery(); startOnlineBotClock(); }
startRussianClock();
startBoogyiClock();
startRummyRecovery();
startPrivateRoomClock();
startAutoOpen(); // draft terms become Active at their open time
startLedgerMail(); // closed master terms email 00-99 / 000-999 to the chosen accounts
startLedgerTelegram(); // closed master terms telegram 00-99 / 000-999 to the chosen chat IDs
startDbBackup(); // daily dump to <db dir>/backups (+ Telegram when TELEGRAM_BACKUP_CHAT_ID is set)
