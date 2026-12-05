const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function accessError(code, message) {
  return Object.assign(new Error(message), { code });
}

function verifiedGoogleEmail(auth) {
  if (!auth) throw accessError('unauthenticated', 'Sign in with Google to continue.');
  const token = auth.token || {};
  if (token.firebase?.sign_in_provider !== 'google.com' || token.email_verified !== true || !token.email) {
    throw accessError('permission-denied', 'A verified Google account is required.');
  }
  return String(token.email).trim().toLowerCase();
}

function normalizeEmail(value) {
  const email = String(value || '').trim().toLowerCase();
  if (email.length > 254 || !EMAIL_RE.test(email)) throw accessError('invalid-argument', 'Enter a valid adult Google account email.');
  return email;
}

function assertAdminRecord(record) {
  if (!record || record.role !== 'admin') throw accessError('permission-denied', 'Only an approved household admin can manage access.');
}

function assertLastAdminRemains(adminCount, targetAdminCount) {
  if (targetAdminCount > 0 && adminCount - targetAdminCount < 1) {
    throw accessError('failed-precondition', 'The last household admin cannot be removed.');
  }
}

module.exports = { verifiedGoogleEmail, normalizeEmail, assertAdminRecord, assertLastAdminRemains };
