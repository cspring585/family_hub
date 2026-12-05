const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { initializeApp, applicationDefault, getApps } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');

const apply = process.argv.includes('--apply');
const cleanupLegacy = process.argv.includes('--cleanup-legacy');
const projectId = process.env.GCLOUD_PROJECT || 'family-calendar-34850';
if (!getApps().length) initializeApp({ credential: applicationDefault(), projectId });
const db = getFirestore();
const source = db.collection('households').doc('spring_family');
const collections = { members: 'members', tasks: 'tasks', approvals: 'approvals', logs: 'activityLogs', streakAwards: 'streakAwards' };

function normalizeLegacy(data) {
  const result = { ...data };
  if (Array.isArray(result.chores) && (!Array.isArray(result.tasks) || result.tasks.length === 0)) result.tasks = result.chores;
  delete result.chores;
  if (typeof result.choresVisible === 'boolean' && typeof result.tasksVisible !== 'boolean') result.tasksVisible = result.choresVisible;
  delete result.choresVisible;
  if (!Array.isArray(result.logs)) result.logs = [];
  if (!Array.isArray(result.streakAwards)) result.streakAwards = [];
  if (Array.isArray(result.tasks)) result.tasks = result.tasks.map((task, index) => ({ ...task, id: task.id ?? `legacy-${index}` }));
  if (Array.isArray(result.approvals)) result.approvals = result.approvals.map((item, index) => ({ ...item, id: item.id ?? `legacy-${index}` }));
  for (const key of ['adminUsername', 'adminPasscode', 'sitePassword']) delete result[key];
  return result;
}

function itemId(item, index) { return String(item.id ?? `legacy-${index}`); }

async function commitInBatches(operations) {
  for (let offset = 0; offset < operations.length; offset += 450) {
    const batch = db.batch();
    for (const operation of operations.slice(offset, offset + 450)) operation(batch);
    await batch.commit();
  }
}

async function main() {
  const snapshot = await source.get();
  if (!snapshot.exists) throw new Error('Legacy household document households/spring_family does not exist.');
  const legacy = normalizeLegacy(snapshot.data());
  const backupPath = path.resolve(process.cwd(), `family-hub-backup-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  fs.writeFileSync(backupPath, `${JSON.stringify(snapshot.data(), null, 2)}\n`, { flag: 'wx', mode: 0o600 });
  const settings = { ...legacy };
  for (const field of Object.keys(collections)) delete settings[field];
  const expectedSettings = { ...settings, schemaVersion: 2 };
  const operations = [(batch) => batch.set(source.collection('settings').doc('main'), { ...settings, schemaVersion: 2 }, { merge: false })];

  for (const [field, collectionName] of Object.entries(collections)) {
    const target = source.collection(collectionName);
    const items = Array.isArray(legacy[field]) ? legacy[field] : [];
    const targetSnapshot = await target.get();
    const retained = new Set(items.map(itemId));
    for (const stale of targetSnapshot.docs) if (!retained.has(stale.id)) operations.push((batch) => batch.delete(stale.ref));
    items.forEach((item, index) => {
      const id = itemId(item, index);
      operations.push((batch) => batch.set(target.doc(id), { ...item, id, position: index }, { merge: false }));
    });
  }
  operations.push((batch) => batch.set(source.collection('_meta').doc('schema'), { schemaVersion: 2, migratedAt: new Date().toISOString() }));
  operations.push((batch) => batch.set(source.collection('_meta').doc('stateVersion'), { value: 1, updatedAt: new Date().toISOString() }));

  console.log(`Source found. Destination counts: ${Object.entries(collections).map(([field]) => `${field}=${legacy[field]?.length || 0}`).join(', ')}.`);
  console.log(`Private backup written to ${backupPath}`);
  if (cleanupLegacy) {
    if (!process.argv.includes('--confirmed-backup')) throw new Error('Pass --confirmed-backup only after verifying the private backup and migrated data.');
    const [settingsSnap, schemaSnap, versionSnap] = await Promise.all([
      source.collection('settings').doc('main').get(),
      source.collection('_meta').doc('schema').get(),
      source.collection('_meta').doc('stateVersion').get()
    ]);
    if (!settingsSnap.exists || settingsSnap.data().schemaVersion !== 2 || !schemaSnap.exists || !versionSnap.exists) {
      throw new Error('The migrated schema is not present; the legacy source document was retained.');
    }
    await source.delete();
    console.log('Legacy source document removed after the migration was verified.');
    return;
  }
  if (!apply) {
    console.log('Dry run only. Pass --apply after reviewing the counts and backup.');
    return;
  }
  await commitInBatches(operations);

  for (const [field, collectionName] of Object.entries(collections)) {
    const migrated = await source.collection(collectionName).get();
    if (migrated.size !== (legacy[field]?.length || 0)) throw new Error(`Migration validation failed for ${field}.`);
    for (let index = 0; index < (legacy[field] || []).length; index++) {
      const item = legacy[field][index];
      const expected = { ...item, id: itemId(item, index), position: index };
      const actual = await source.collection(collectionName).doc(expected.id).get();
      if (!actual.exists) throw new Error(`Migration value validation failed for ${field}/${expected.id}.`);
      assert.deepStrictEqual(actual.data(), expected, `Migrated values differ for ${field}/${expected.id}.`);
    }
  }
  const settingsSnap = await source.collection('settings').doc('main').get();
  if (!settingsSnap.exists || settingsSnap.data().schemaVersion !== 2) throw new Error('Settings schema validation failed.');
  assert.deepStrictEqual(settingsSnap.data(), expectedSettings, 'Migrated settings differ from the legacy household data.');
  console.log('Migration validated. The legacy source document is retained.');

}

main().catch((error) => {
  console.error(error.message || error);
  process.exitCode = 1;
});
