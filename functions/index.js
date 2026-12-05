const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { initializeApp, getApps } = require('firebase-admin/app');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const crypto = require('node:crypto');
const { verifiedGoogleEmail, normalizeEmail, assertAdminRecord, assertLastAdminRemains } = require('./access-control');

if (!getApps().length) initializeApp();
const db = getFirestore();
const household = db.collection('households').doc('spring_family');
const access = household.collection('access');
const invitations = household.collection('adultInvitations');

function requireVerifiedEmail(request) {
  try { return verifiedGoogleEmail(request.auth); }
  catch (error) { throw new HttpsError(error.code || 'permission-denied', error.message); }
}

async function requireAdmin(request) {
  requireVerifiedEmail(request);
  const snapshot = await access.doc(request.auth.uid).get();
  try { assertAdminRecord(snapshot.exists ? snapshot.data() : null); }
  catch (error) { throw new HttpsError(error.code || 'permission-denied', error.message); }
}

function emailKey(email) {
  return crypto.createHash('sha256').update(email).digest('hex');
}

function validateEmail(value) {
  try { return normalizeEmail(value); }
  catch (error) { throw new HttpsError(error.code || 'invalid-argument', error.message); }
}

exports.inviteAdult = onCall(async (request) => {
  await requireAdmin(request);
  const email = validateEmail(request.data?.email);
  const invitationRef = invitations.doc(emailKey(email));
  await db.runTransaction(async (transaction) => {
    const [admin, current] = await Promise.all([
      transaction.get(access.doc(request.auth.uid)),
      transaction.get(access.where('email', '==', email).limit(1))
    ]);
    try { assertAdminRecord(admin.exists ? admin.data() : null); }
    catch (error) { throw new HttpsError(error.code || 'permission-denied', error.message); }
    if (!current.empty) throw new HttpsError('already-exists', 'This adult already has access.');
    transaction.set(invitationRef, { email, invitedBy: request.auth.uid, createdAt: FieldValue.serverTimestamp() });
  });
  return { email };
});

exports.claimAdultAccess = onCall(async (request) => {
  const email = requireVerifiedEmail(request);
  const invitationRef = invitations.doc(emailKey(email));
  const accessRef = access.doc(request.auth.uid);
  await db.runTransaction(async (transaction) => {
    const [invitation, existing] = await Promise.all([transaction.get(invitationRef), transaction.get(accessRef)]);
    if (existing.exists) return;
    if (!invitation.exists || invitation.data().email !== email) {
      throw new HttpsError('permission-denied', 'This Google account has not been approved for Family Hub.');
    }
    transaction.set(accessRef, { email, role: 'admin', createdAt: FieldValue.serverTimestamp() });
    transaction.delete(invitationRef);
  });
  return { approved: true };
});

exports.listAdultAccess = onCall(async (request) => {
  await requireAdmin(request);
  const [members, pending] = await Promise.all([access.get(), invitations.get()]);
  return {
    members: members.docs.map((item) => ({ uid: item.id, email: item.data().email, role: item.data().role })),
    invitations: pending.docs.map((item) => ({ email: item.data().email }))
  };
});

exports.revokeAdult = onCall(async (request) => {
  await requireAdmin(request);
  const email = validateEmail(request.data?.email);
  const invitationRef = invitations.doc(emailKey(email));
  const own = await access.doc(request.auth.uid).get();
  if (own.exists && own.data().email === email) {
    throw new HttpsError('failed-precondition', 'You cannot revoke your own access.');
  }
  await db.runTransaction(async (transaction) => {
    const [admin, matching, admins] = await Promise.all([
      transaction.get(access.doc(request.auth.uid)),
      transaction.get(access.where('email', '==', email)),
      transaction.get(access.where('role', '==', 'admin'))
    ]);
    try { assertAdminRecord(admin.exists ? admin.data() : null); }
    catch (error) { throw new HttpsError(error.code || 'permission-denied', error.message); }
    const revokedAdmin = matching.docs.some((item) => item.data().role === 'admin');
    try { assertLastAdminRemains(admins.size, revokedAdmin ? matching.docs.filter((item) => item.data().role === 'admin').length : 0); }
    catch (error) { throw new HttpsError(error.code || 'failed-precondition', error.message); }
    for (const item of matching.docs) transaction.delete(item.ref);
    transaction.delete(invitationRef);
  });
  return { revoked: email };
});
