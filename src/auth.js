import { auth, db, functions, authApi, firestoreApi as fs, googleProvider, httpsCallable } from './firebase.js';
import { HOUSEHOLD_PATH } from './data.js';

export { auth, googleProvider };

export function onAuthStateChanged(callback) {
  return authApi.onAuthStateChanged(auth, callback);
}

export function signInGoogle() {
  return authApi.signInWithPopup(auth, googleProvider);
}

export function signInGoogleRedirect() {
  return authApi.signInWithRedirect(auth, googleProvider);
}

export function signOutGoogle() {
  return authApi.signOut(auth);
}

export async function ensureAdultAccess(user) {
  if (!user || !user.emailVerified) throw new Error('Sign in with a verified Google account.');
  const accessRef = fs.doc(db, HOUSEHOLD_PATH, 'access', user.uid);
  let access = await fs.getDoc(accessRef);
  if (access.exists()) return access.data();
  await httpsCallable(functions, 'claimAdultAccess')({});
  access = await fs.getDoc(accessRef);
  if (!access.exists()) throw new Error('This Google account has not been approved for Family Hub.');
  return access.data();
}

export async function inviteAdult(email) {
  const result = await httpsCallable(functions, 'inviteAdult')({ email });
  return result.data;
}

export async function revokeAdult(email) {
  const result = await httpsCallable(functions, 'revokeAdult')({ email });
  return result.data;
}

export async function listAdultAccess() {
  const result = await httpsCallable(functions, 'listAdultAccess')({});
  return result.data;
}
