import { initializeApp, getApps, getApp } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js';
import { getAuth, GoogleAuthProvider, onAuthStateChanged, signInWithPopup, signInWithRedirect, signOut } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js';
import { getFirestore, collection, doc, getDoc, getDocFromServer, getDocs, getDocsFromServer, onSnapshot, query, runTransaction, setDoc, deleteDoc, arrayUnion, arrayRemove, serverTimestamp } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js';
import { getFunctions, httpsCallable } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-functions.js';

const firebaseConfig = {
  apiKey: "AIzaSyB2v8EYgBpbQHTSqr_k4fDEjdcJpemqwbE",
  authDomain: "family-calendar-34850.firebaseapp.com",
  projectId: "family-calendar-34850",
  storageBucket: "family-calendar-34850.firebasestorage.app",
  messagingSenderId: "636042418970",
  appId: "1:636042418970:web:657c82059c624b1ae32aa3",
  measurementId: "G-SYYJEJHRG8"
};

export const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
export const db = getFirestore(app);
export const functions = getFunctions(app);
export const authApi = { onAuthStateChanged, signInWithPopup, signInWithRedirect, signOut, GoogleAuthProvider };
export const firestoreApi = { collection, doc, getDoc, getDocFromServer, getDocs, getDocsFromServer, onSnapshot, query, runTransaction, setDoc, deleteDoc, arrayUnion, arrayRemove, serverTimestamp };
export { httpsCallable };
