import { db, firestoreApi as fs } from './firebase.js';

export const HOUSEHOLD_ID = 'spring_family';
export const HOUSEHOLD_PATH = `households/${HOUSEHOLD_ID}`;
const ENTITY_FIELDS = ['members', 'tasks', 'approvals', 'logs', 'streakAwards'];
const COLLECTION_FOR = { members: 'members', tasks: 'tasks', approvals: 'approvals', logs: 'activityLogs', streakAwards: 'streakAwards' };
const SETTINGS_REF = fs.doc(db, HOUSEHOLD_PATH, 'settings', 'main');
const VERSION_REF = fs.doc(db, HOUSEHOLD_PATH, '_meta', 'stateVersion');
const ENTITY_REF = (field) => fs.collection(db, HOUSEHOLD_PATH, COLLECTION_FOR[field]);
const arrayTransform = (type, values) => ({ __familyHubTransform: type, values });
const clone = (value) => JSON.parse(JSON.stringify(value ?? null));
const staleError = () => Object.assign(new Error('Household state changed during this update.'), { code: 'family-hub/stale-state' });

export const FieldValue = {
  arrayUnion: (...values) => arrayTransform('union', values),
  arrayRemove: (...values) => arrayTransform('remove', values)
};

function emptyState() {
  return { familyName: '', members: [], tasks: [], approvals: [], logs: [], streakAwards: [], calendarUrl: '', showCalendar: true, tasksVisible: true, calVisible: true };
}

function docId(item, index) { return String(item?.id ?? `legacy-${index}`); }

function stateFromSnapshots(settingsSnap, entitySnaps) {
  const state = { ...emptyState(), ...(settingsSnap.exists() ? settingsSnap.data() : {}) };
  for (const field of ENTITY_FIELDS) {
    const snap = entitySnaps[field];
    state[field] = snap ? snap.docs
      .map((item) => ({ ...item.data(), id: item.data().id ?? item.id }))
      .sort((left, right) => Number(left.position || 0) - Number(right.position || 0)) : [];
  }
  return state;
}

async function readCurrent() {
  const versionSnap = await fs.getDocFromServer(VERSION_REF);
  const version = versionSnap.exists() ? Number(versionSnap.data().value) || 0 : 0;
  const [settingsSnap, ...entityResults] = await Promise.all([
    fs.getDocFromServer(SETTINGS_REF),
    ...ENTITY_FIELDS.map((field) => fs.getDocsFromServer(fs.query(ENTITY_REF(field))))
  ]);
  const entitySnaps = Object.fromEntries(ENTITY_FIELDS.map((field, index) => [field, entityResults[index]]));
  return { version, settingsSnap, entitySnaps, state: stateFromSnapshots(settingsSnap, entitySnaps) };
}

function applyPatch(target, patch) {
  for (const [key, value] of Object.entries(patch || {})) {
    if (value?.__familyHubTransform) {
      const current = Array.isArray(target[key]) ? target[key] : [];
      target[key] = value.__familyHubTransform === 'union'
        ? [...current, ...value.values.filter((item) => !current.some((existing) => JSON.stringify(existing) === JSON.stringify(item)))]
        : current.filter((item) => !value.values.some((removed) => JSON.stringify(removed) === JSON.stringify(item)));
    } else {
      target[key] = clone(value);
    }
  }
}

function writeDiff(tx, oldState, nextState, entitySnaps) {
  const nextSettings = { ...nextState };
  for (const field of ENTITY_FIELDS) delete nextSettings[field];
  for (const key of ['adminUsername', 'adminPasscode', 'sitePassword']) delete nextSettings[key];
  const oldSettings = { ...oldState };
  for (const field of ENTITY_FIELDS) delete oldSettings[field];
  for (const key of ['adminUsername', 'adminPasscode', 'sitePassword']) delete oldSettings[key];
  if (JSON.stringify(oldSettings) !== JSON.stringify(nextSettings)) tx.set(SETTINGS_REF, nextSettings);

  for (const field of ENTITY_FIELDS) {
    const oldItems = new Map((oldState[field] || []).map((item, index) => [docId(item, index), item]));
    const newItems = new Map((nextState[field] || []).map((item, index) => {
      const id = docId(item, index);
      return [id, { ...item, id: item.id ?? id, position: index }];
    }));
    for (const docSnap of entitySnaps[field].docs) if (!newItems.has(docSnap.id)) tx.delete(docSnap.ref);
    for (const [id, item] of newItems) {
      if (JSON.stringify(oldItems.get(id)) !== JSON.stringify(item)) tx.set(fs.doc(ENTITY_REF(field), id), { ...item, id });
    }
  }
}

async function transact(transform) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const current = await readCurrent();
    try {
      return await fs.runTransaction(db, async (tx) => {
        const versionSnap = await tx.get(VERSION_REF);
        const currentVersion = versionSnap.exists() ? Number(versionSnap.data().value) || 0 : 0;
        if (currentVersion !== current.version) throw staleError();
        const result = await transform(tx, current);
        if (result.dirty) {
          writeDiff(tx, current.state, result.nextState, current.entitySnaps);
          tx.set(VERSION_REF, { value: currentVersion + 1, updatedAt: new Date().toISOString() });
        }
        return result.value;
      });
    } catch (error) {
      if (error.code !== 'family-hub/stale-state' && error.code !== 'aborted') throw error;
      if (attempt === 4) throw error;
    }
  }
  throw staleError();
}

function mergeArrayChanges(baseItems, serverItems, localItems) {
  const base = new Map((baseItems || []).map((item, index) => [docId(item, index), item]));
  const local = new Map((localItems || []).map((item, index) => [docId(item, index), item]));
  const merged = new Map((serverItems || []).map((item, index) => [docId(item, index), item]));
  for (const [id, previous] of base) {
    if (!local.has(id)) merged.delete(id);
    else if (JSON.stringify(local.get(id)) !== JSON.stringify(previous)) merged.set(id, local.get(id));
  }
  for (const [id, item] of local) if (!base.has(id)) merged.set(id, item);
  const localOrder = [...local.keys()];
  const ordered = [];
  for (const id of localOrder) if (merged.has(id)) ordered.push(merged.get(id));
  for (const [id, item] of merged) if (!local.has(id)) ordered.push(item);
  return ordered;
}

export async function commitPatch(patch, baselineState) {
  return transact(async (_tx, current) => {
    const nextState = clone(current.state);
    const safePatch = { ...patch };
    for (const field of ENTITY_FIELDS) {
      if (Array.isArray(safePatch[field]) && Array.isArray(baselineState?.[field])) {
        nextState[field] = mergeArrayChanges(baselineState[field], current.state[field], safePatch[field]);
        delete safePatch[field];
      }
    }
    applyPatch(nextState, safePatch);
    return { nextState, dirty: true };
  });
}

export async function saveFullState(nextState) {
  return transact(async (_tx, current) => ({ nextState: { ...emptyState(), ...clone(nextState) }, dirty: true }));
}

export async function deleteHouseholdData() {
  return transact(async (_tx, current) => ({ nextState: emptyState(), dirty: true }));
}

export function subscribeHousehold(onState, onError) {
  const snapshots = { settings: null };
  const ready = new Set();
  const unsubs = [];
  const notify = () => {
    if (ready.size !== ENTITY_FIELDS.length + 1) return;
    onState(stateFromSnapshots(snapshots.settings, Object.fromEntries(ENTITY_FIELDS.map((field) => [field, snapshots[field]]))));
  };
  unsubs.push(fs.onSnapshot(SETTINGS_REF, (snap) => { snapshots.settings = snap; ready.add('settings'); notify(); }, onError));
  for (const field of ENTITY_FIELDS) unsubs.push(fs.onSnapshot(ENTITY_REF(field), (snap) => { snapshots[field] = snap; ready.add(field); notify(); }, onError));
  return () => unsubs.forEach((unsubscribe) => unsubscribe());
}

export async function runHouseholdTransaction(callback) {
  return transact(async (_nativeTransaction, current) => {
    let nextState = clone(current.state);
    let dirty = false;
    const snapshot = { exists: current.settingsSnap.exists(), data: () => clone(nextState) };
    const adapter = {
      get: async () => snapshot,
      update: (_ref, patch) => { applyPatch(nextState, patch); dirty = true; },
      set: (_ref, replacement) => { nextState = { ...emptyState(), ...clone(replacement) }; dirty = true; },
      delete: () => { nextState = emptyState(); dirty = true; }
    };
    const value = await callback(adapter);
    return { nextState, dirty, value };
  });
}

export const householdRef = {
  onSnapshot(onNext, onError) {
    return subscribeHousehold((data) => onNext({ exists: true, data: () => data, metadata: { hasPendingWrites: false } }), onError);
  },
  update: (patch, baselineState) => commitPatch(patch, baselineState),
  set: saveFullState,
  delete: deleteHouseholdData
};
