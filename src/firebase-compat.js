import { auth, googleProvider, authApi, firestoreApi } from './firebase.js';
import { householdRef, runHouseholdTransaction, FieldValue } from './data.js';

const authFacade = {
  get currentUser() { return auth.currentUser; },
  onAuthStateChanged(callback) { return authApi.onAuthStateChanged(auth, callback); },
  signInWithPopup(_provider) { return authApi.signInWithPopup(auth, googleProvider); },
  signInWithRedirect(_provider) { return authApi.signInWithRedirect(auth, googleProvider); },
  signOut() { return authApi.signOut(auth); }
};

class GoogleProviderFacade {
  constructor() { return googleProvider; }
}

const databaseFacade = {
  collection(collectionName) {
    return { doc(documentId) {
      if (collectionName !== 'households' || documentId !== 'spring_family') throw new Error('Only the configured Family Hub household is available.');
      return householdRef;
    } };
  },
  runTransaction(databaseOrCallback, maybeCallback) {
    return runHouseholdTransaction(typeof databaseOrCallback === 'function' ? databaseOrCallback : maybeCallback);
  }
};
databaseFacade.FieldValue = FieldValue;

function firestore() { return databaseFacade; }
firestore.FieldValue = FieldValue;

export const firebase = {
  apps: [{}],
  initializeApp() {},
  auth: Object.assign(() => authFacade, { GoogleAuthProvider: GoogleProviderFacade }),
  firestore
};
