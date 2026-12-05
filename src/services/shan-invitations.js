// Invitation transitions do not themselves move a user into a room. Callers must
// verify room membership and perform acceptance and room entry in one transaction.
export function validateInvitationRequest({ inviterId, inviteeId, roomId, inviterIsMember, roomOpen }) {
  if (![inviterId, inviteeId, roomId].every((id) => Number.isSafeInteger(id) && id > 0)) throw new Error('Invalid invitation');
  if (inviterId === inviteeId) throw new Error('Cannot invite yourself');
  if (!inviterIsMember || !roomOpen) throw new Error('Room is not available');
  return { inviterId, inviteeId, roomId, status: 'pending' };
}

export function invitationTransition(invitation, actorId, action, now = Date.now()) {
  if (!invitation || invitation.status !== 'pending') throw new Error('Invitation is not pending');
  if (now >= invitation.expiresAt) return { status: 'expired', joinRoom: false };
  if (action === 'cancel') {
    if (actorId !== invitation.inviterId) throw new Error('Only the inviter can cancel');
    return { status: 'cancelled', joinRoom: false };
  }
  if (actorId !== invitation.inviteeId) throw new Error('Only the invited user can respond');
  if (action === 'accept') return { status: 'accepted', joinRoom: true };
  if (action === 'decline') return { status: 'declined', joinRoom: false };
  throw new Error('Invalid invitation action');
}
