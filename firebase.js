const firebaseConfig = {
  apiKey: "AIzaSyB2v8EYgBpbQHTSqr_k4fDEjdcJpemqwbE",
  authDomain: "family-calendar-34850.firebaseapp.com",
  projectId: "family-calendar-34850",
  storageBucket: "family-calendar-34850.firebasestorage.app",
  messagingSenderId: "636042418970",
  appId: "1:636042418970:web:657c82059c624b1ae32aa3",
  measurementId: "G-SYYJEJHRG8"
};

if (!firebase.apps.length) {
  firebase.initializeApp(firebaseConfig);
}

const auth = firebase.auth();
const googleProvider = new firebase.auth.GoogleAuthProvider();
const db = firebase.firestore();
const FieldValue = firebase.firestore.FieldValue;
const familyDocRef = db.collection("households").doc("spring_family");

let currentAuthUser = null;
let firestorePermissionDenied = false;
let unsubscribeHousehold = null;
let pendingLocalWrites = 0;

function setAuthError(msg) {
  const el = document.getElementById('auth-error-msg');
  if (el) el.textContent = msg || '';
}

async function signInWithGoogle() {
  setAuthError('');
  try {
    await auth.signInWithPopup(googleProvider);
  } catch (err) {
    if (err.code === 'auth/popup-blocked' || err.code === 'auth/operation-not-supported-in-this-environment') {
      try {
        await auth.signInWithRedirect(googleProvider);
      } catch (redirectErr) {
        setAuthError(redirectErr.message || 'Google sign-in failed.');
      }
    } else if (err.code !== 'auth/popup-closed-by-user') {
      setAuthError(err.message || 'Google sign-in failed.');
    }
  }
}

async function signOutGoogle() {
  setAuthError('');
  try {
    await auth.signOut();
  } catch (err) {
    console.error('Sign out failed:', err);
  }
}

function requireAuthUser() {
  if (!auth.currentUser) {
    setAuthError('Please sign in with Google first.');
    checkSiteGate();
    throw new Error('User is not authenticated with Firebase Auth.');
  }
  return auth.currentUser;
}

function stopHouseholdListener() {
  if (typeof unsubscribeHousehold === 'function') {
    unsubscribeHousehold();
    unsubscribeHousehold = null;
  }
}

function startHouseholdListener() {
  stopHouseholdListener();
  if (!auth.currentUser) return;
  firestorePermissionDenied = false;

  unsubscribeHousehold = familyDocRef.onSnapshot((doc) => {
    if (pendingLocalWrites > 0 || doc.metadata.hasPendingWrites) {
      return;
    }
    firestorePermissionDenied = false;
    if (doc.exists) {
      const rawData = doc.data();
      const hadLegacyKeys = Boolean(
        rawData.chores ||
        typeof rawData.choresVisible === 'boolean' ||
        !Array.isArray(rawData.logs) ||
        !Array.isArray(rawData.streakAwards)
      );
      state = migrateLegacyFields({ ...state, ...rawData });
      localStorage.setItem('familyHubData', JSON.stringify(state));
      if (hadLegacyKeys) {
        saveFullDocument();
        return;
      }
      checkSiteGate();
      renderAll();
    } else {
      const localBackup = JSON.parse(localStorage.getItem('familyHubData'));
      if (localBackup) {
        state = migrateLegacyFields({ ...state, ...localBackup });
      }
      saveFullDocument();
      checkSiteGate();
    }
  }, (err) => {
    console.error('Firestore listener error:', err);
    if (err && err.code === 'permission-denied') {
      firestorePermissionDenied = true;
      renderAll();
    }
  });
}

function syncLocalAndRender() {
  localStorage.setItem('familyHubData', JSON.stringify(state));
  renderAll();
}

function runHouseholdMutation(mutator, errorLabel = "Firestore mutation failed:") {
  requireAuthUser();
  syncLocalAndRender();
  pendingLocalWrites++;

  return db.runTransaction(async (tx) => {
    const snap = await tx.get(familyDocRef);
    if (!snap.exists) return;
    const migrated = migrateLegacyFields(snap.data());
    const patch = await mutator(tx, migrated);
    if (patch) {
      tx.update(familyDocRef, patch);
    }
  }).catch(err => console.error(errorLabel, err))
    .finally(() => {
      pendingLocalWrites = Math.max(0, pendingLocalWrites - 1);
    });
}

function updateFields(patchObj) {
  requireAuthUser();
  syncLocalAndRender();
  pendingLocalWrites++;
  familyDocRef.update(patchObj)
    .catch((err) => {
      if (err.code === 'not-found') {
        return familyDocRef.set(state);
      }
      console.error("Firebase atomic update error:", err);
    })
    .finally(() => {
      pendingLocalWrites = Math.max(0, pendingLocalWrites - 1);
    });
}

function saveFullDocument() {
  requireAuthUser();
  syncLocalAndRender();
  pendingLocalWrites++;
  familyDocRef.set(state)
    .catch(err => console.error("Firebase save error:", err))
    .finally(() => {
      pendingLocalWrites = Math.max(0, pendingLocalWrites - 1);
    });
}