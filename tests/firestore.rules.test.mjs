import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc } from 'firebase/firestore';

let environment;
before(async () => {
  environment = await initializeTestEnvironment({
    projectId: 'demo-family-hub',
    firestore: { rules: await readFile(new URL('../firestore.rules', import.meta.url), 'utf8') }
  });
  await environment.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), 'households/spring_family/access/parent-1'), { email: 'parent@example.com', role: 'admin' });
  });
});
after(async () => environment?.cleanup());

test('only a verified approved Google account can access household data', async () => {
  const approved = environment.authenticatedContext('parent-1', {
    email: 'parent@example.com', email_verified: true, firebase: { sign_in_provider: 'google.com' }
  }).firestore();
  const unapproved = environment.authenticatedContext('other-1', {
    email: 'other@example.com', email_verified: true, firebase: { sign_in_provider: 'google.com' }
  }).firestore();
  const unverified = environment.authenticatedContext('other-2', {
    email: 'other@example.com', email_verified: false, firebase: { sign_in_provider: 'google.com' }
  }).firestore();
  const anonymous = environment.unauthenticatedContext().firestore();
  const settings = 'households/spring_family/settings/main';

  await assertSucceeds(setDoc(doc(approved, settings), { familyName: 'Spring Family' }));
  await assertSucceeds(getDoc(doc(approved, settings)));
  await assertFails(getDoc(doc(unapproved, settings)));
  await assertFails(setDoc(doc(unapproved, settings), { familyName: 'Intruder' }));
  await assertFails(getDoc(doc(unverified, settings)));
  await assertFails(getDoc(doc(anonymous, settings)));
  await assertFails(setDoc(doc(approved, 'households/spring_family/access/other-1'), { role: 'admin' }));
  await assertFails(getDoc(doc(approved, 'households/spring_family')));
});
