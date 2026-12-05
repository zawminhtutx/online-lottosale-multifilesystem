// Disposable local multiplayer companion. Never connect this helper to a deployed server.
import { randomUUID } from 'node:crypto';
import WebSocket from 'ws';

if (process.env.SHAN_LOCAL_COMPANION !== '1') throw new Error('Set SHAN_LOCAL_COMPANION=1 for local testing');
const base = 'http://127.0.0.1:32157';
let token;
async function request(path, body, retry = true) {
  const response = await fetch(base + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (response.status === 401 && token && retry && path !== '/api/auth/login') {
    token = (await request('/api/auth/login', { username: 'localplayer2', password: 'localtest123' }, false)).token;
    return request(path, body, false);
  }
  const data = await response.json();
  if (!response.ok) throw new Error(`${path}: ${response.status} ${data.message ?? data.error ?? ''}`);
  return data;
}
const login = await request('/api/auth/login', { username: 'localplayer2', password: 'localtest123' });
token = login.token;
const room = await request('/api/shan/local/public-room/join', {});
console.log(`Local test player ${login.user.username} joined room ${room.id}.`);
function connect() {
  const socket = new WebSocket(`ws://127.0.0.1:32157/ws?token=${encodeURIComponent(token)}`);
  socket.on('error', () => {});
  socket.on('close', () => setTimeout(connect, 5000));
}
connect();
let lastError = '';
let settledHand, settledAt;
async function play() {
  try {
    const { turn, hand, next_banker: nextBanker } = await request(`/api/shan/rooms/${room.id}/game`);
    if (!turn) {
      if (nextBanker?.user_id === login.user.id) {
        await request(`/api/shan/local/rooms/${room.id}/banker`, { bankroll: 5000, accept_rules: true });
        console.log('Companion started its local test banker turn.');
      }
      return;
    }
    if (!hand || hand.wait_for_next_hand) return;
    const banker = !turn.banker_is_bot && turn.banker_user_id === login.user.id;
    if (banker && hand.status === 'settled') {
      if (settledHand !== hand.id) { settledHand = hand.id; settledAt = Date.now(); }
      // Allow the settlement replay and its card hold to finish before advancing.
      if (Date.now() - settledAt >= 30000) {
        await request(`/api/shan/local/turns/${turn.id}/hands`, {});
        console.log('Companion opened the next test hand.');
        settledHand = null;
      }
    } else if (banker && hand.status === 'betting') {
      if (hand.bets.some((bet) => !bet.is_bot && bet.status === 'held')) {
        await request(`/api/shan/local/hands/${hand.id}/deal`, {});
        console.log(`Hand ${hand.id}: companion dealt.`);
      }
    } else if (banker && hand.status === 'playing') {
      const ranks = (hand.own_cards ?? []).map((card) => card.rank);
      if (hand.banker_can_draw && ranks.includes('A') && ranks.includes('9')) {
        await request(`/api/shan/local/hands/${hand.id}/banker-draw`, {});
      } else if (hand.players.every((player) => player.stood || player.caught)) {
        await request(`/api/shan/local/hands/${hand.id}/finish`, {});
        console.log(`Hand ${hand.id}: companion settled.`);
      }
    } else if (hand.status === 'betting' && !banker && !hand.my_bet &&
        (hand.bets.some((bet) => bet.user_id !== login.user.id && bet.status === 'held') || !turn.banker_is_bot)) {
      await request(`/api/shan/local/hands/${hand.id}/bets`, { stake: turn.minimum_bet, request_id: randomUUID() });
      console.log(`Hand ${hand.id}: placed minimum test bet ${turn.minimum_bet}.`);
    } else if (hand.status === 'playing') {
      const actions = hand.available_actions ?? [];
      const action = actions.includes('stand') ? 'stand' : actions.includes('draw') ? 'draw' : null;
      if (action) {
        await request(`/api/shan/local/hands/${hand.id}/${action}`, {});
        console.log(`Hand ${hand.id}: ${action}.`);
      }
    }
    lastError = '';
  } catch (error) {
    if (error.message !== lastError) console.error(error.message);
    lastError = error.message;
  }
}
while (true) {
  await play();
  await new Promise((resolve) => setTimeout(resolve, 3000));
}
