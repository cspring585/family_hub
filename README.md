# 🏠 Family Hub

Family Hub is a family chore and rewards dashboard. It supports member task lists, points and screen-time minutes, streak rewards, approval queues, and an embedded Google Calendar.

## Stack

- Vanilla JavaScript ES modules with the Firebase modular Web SDK
- Firebase Authentication, Cloud Firestore, and callable Cloud Functions
- Firebase Hosting and a service worker for the installable app shell

The static page is in `index.html`; application code is under `src/`. `src/data.js` stores household settings and each family record in separate Firestore documents.

## Local development

Install Node.js 22 or later and the dependencies:

```bash
npm install
npm install --prefix functions
npm run build
```

Serve the built app from `dist/` with a local static server. Google sign-in and callable functions require the configured Firebase project and authorized domain.

Run checks and tests:

```bash
npm run check
npm test
npm run test:rules
```

The Firestore rules test runs against the Firebase Emulator Suite.

## Access and data model

Only verified Google accounts listed under `households/spring_family/access/{uid}` can read or change household data. Each approved adult is an administrator. Children use the signed-in shared device. Approved accounts and pending invitations are changed only through callable Functions; the browser cannot change the access records directly.

Family data is stored at:

- `households/spring_family/settings/main`
- `households/spring_family/members/{memberId}`
- `households/spring_family/tasks/{taskId}`
- `households/spring_family/approvals/{approvalId}`
- `households/spring_family/activityLogs/{logId}`
- `households/spring_family/streakAwards/{awardId}`

The app uses `_meta/stateVersion` to serialize updates. Keep this document and the Firestore rules in sync with `src/data.js`.

## One-time migration and first deployment

The first deployment requires a trusted admin record and a migration of the current `households/spring_family` document. Complete these steps before merging the modernization branch to `main`, because the main-branch workflow deploys Firestore rules, Functions, and Hosting.

1. In Firebase Console, create `households/spring_family/access/{ADMIN_FIREBASE_UID}` with `email` set to the adult's verified Google email and `role` set to `admin`. Use the Firebase Auth user ID, not the email, as the document ID.
2. Set up Application Default Credentials for an account with Firebase Admin access. From the repository root, run `node functions/scripts/migrate-household.js` to make a private backup and inspect destination counts. The script is dry-run by default.
3. After confirming the backup and counts, run `node functions/scripts/migrate-household.js --apply`. The script validates every destination collection and retains the old household document.
4. Merge the changes. GitHub Actions deploys the rules and Functions before the static app.
5. Sign in with the bootstrapped Google account, verify the family data and operations in the live app, and retain the backup. After confirming the migration, you may remove the old source document with `node functions/scripts/migrate-household.js --cleanup-legacy --confirmed-backup`.

Do not deploy the new rules and app before bootstrapping an admin and running the migration. The rules deliberately deny client access to the legacy root document.

## Deployments

Pull requests run syntax checks, unit tests, Firestore Emulator rule tests, and a static build before publishing a Hosting preview. Merging to `main` repeats those checks, deploys Firestore rules and Cloud Functions, then deploys the built app to Firebase Hosting. The repository secret `FIREBASE_SERVICE_ACCOUNT_FAMILY_CALENDAR_34850` must contain a Firebase deployment service account with Hosting, Firestore Rules, and Functions deployment permissions.

## Backups

Signed-in administrators can export and restore a JSON backup in Hub Settings. The migration script also writes a private, mode-restricted JSON backup in the current working directory. Keep backups outside the repository and do not commit them.
