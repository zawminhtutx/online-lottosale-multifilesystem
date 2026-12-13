import { applyRummyAction } from './actions.js';
import { chooseRummyBotAction } from './bot-policy.js';
import { rummyBotIds } from './bot-accounts.js';
import { readRummyRound } from './store.js';
import { requireRummyPresenceCurrent } from './presence.js';

// Play every consecutive bot seat until a human's turn (or the round settles). Draw + discard for
// up to four bots needs eight steps; a little headroom covers declare / auto-win paths.
export async function advanceRummyBots(tx, roundId, now = Date.now()) {
  let round = await readRummyRound(tx, roundId);
  if (!round) return false;
  const bots = await rummyBotIds(tx, round.roomId);
  let moved = false;
  for (let i = 0; i < 16 && ['turn_draw', 'turn_discard'].includes(round.state.phase); i++) {
    const userId = round.state.turnUserId;
    if (!bots.includes(userId)) break;
    await requireRummyPresenceCurrent(tx, roundId, now);
    const action = chooseRummyBotAction(round.state, userId);
    await applyRummyAction(tx, { roundId, userId, action, revision: round.state.revision, now });
    moved = true;
    round = await readRummyRound(tx, roundId);
  }
  return moved;
}
