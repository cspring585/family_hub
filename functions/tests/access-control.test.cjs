const test = require('node:test');
const assert = require('node:assert/strict');
const { verifiedGoogleEmail, normalizeEmail, assertAdminRecord, assertLastAdminRemains } = require('../access-control');

test('only a verified Google identity is accepted', () => {
  assert.equal(verifiedGoogleEmail({ token: { email: 'Parent@Example.com', email_verified: true, firebase: { sign_in_provider: 'google.com' } } }), 'parent@example.com');
  assert.throws(() => verifiedGoogleEmail(null), { code: 'unauthenticated' });
  assert.throws(() => verifiedGoogleEmail({ token: { email: 'parent@example.com', email_verified: false, firebase: { sign_in_provider: 'google.com' } } }), { code: 'permission-denied' });
  assert.throws(() => verifiedGoogleEmail({ token: { email: 'parent@example.com', email_verified: true, firebase: { sign_in_provider: 'password' } } }), { code: 'permission-denied' });
});

test('adult email entries are normalized and validated', () => {
  assert.equal(normalizeEmail(' Parent@Example.com '), 'parent@example.com');
  assert.throws(() => normalizeEmail('not-an-email'), { code: 'invalid-argument' });
});

test('only admins can manage access and the final admin is protected', () => {
  assert.doesNotThrow(() => assertAdminRecord({ role: 'admin' }));
  assert.throws(() => assertAdminRecord({ role: 'member' }), { code: 'permission-denied' });
  assert.throws(() => assertLastAdminRemains(1, 1), { code: 'failed-precondition' });
  assert.doesNotThrow(() => assertLastAdminRemains(2, 1));
  assert.doesNotThrow(() => assertLastAdminRemains(1, 0));
});
