import { test } from 'node:test';
import assert from 'node:assert/strict';
import { invitationTransition, validateInvitationRequest } from '../src/services/shan-invitations.js';

const invite = { inviterId: 1, inviteeId: 2, status: 'pending', expiresAt: 1000 };

test('only room members can invite another user to an open room', () => {
  const input = { inviterId: 1, inviteeId: 2, roomId: 3, inviterIsMember: true, roomOpen: true };
  assert.equal(validateInvitationRequest(input).status, 'pending');
  assert.throws(() => validateInvitationRequest({ ...input, inviteeId: 1 }));
  assert.throws(() => validateInvitationRequest({ ...input, inviterIsMember: false }));
  assert.throws(() => validateInvitationRequest({ ...input, roomOpen: false }));
});

test('only the invited user may accept or decline', () => {
  assert.deepEqual(invitationTransition(invite, 2, 'accept', 1), { status: 'accepted', joinRoom: true });
  assert.deepEqual(invitationTransition(invite, 2, 'decline', 1), { status: 'declined', joinRoom: false });
  assert.throws(() => invitationTransition(invite, 3, 'accept', 1));
});

test('expired and cancelled invitations never join a room', () => {
  assert.deepEqual(invitationTransition(invite, 2, 'accept', 1000), { status: 'expired', joinRoom: false });
  assert.deepEqual(invitationTransition(invite, 1, 'cancel', 1), { status: 'cancelled', joinRoom: false });
  assert.throws(() => invitationTransition({ ...invite, status: 'accepted' }, 2, 'accept', 1));
});
