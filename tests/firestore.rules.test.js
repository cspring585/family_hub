const test = require('node:test');
const assert = require('node:assert/strict');

const PROJECT_ID = 'family-calendar-34850';
const EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
const BASE_URL = `http://${EMULATOR_HOST}`;
const DOCS_URL = `${BASE_URL}/v1/projects/${PROJECT_ID}/databases/(default)/documents`;

function toBase64Url(obj) {
  return Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url');
}

function makeUserToken({ uid, email, emailVerified = true }) {
  const header = toBase64Url({ alg: 'none', typ: 'JWT' });
  const nowSec = Math.floor(Date.now() / 1000);
  const payload = toBase64Url({
    iss: `https://securetoken.google.com/${PROJECT_ID}`,
    aud: PROJECT_ID,
    auth_time: nowSec - 60,
    user_id: uid,
    sub: uid,
    iat: nowSec - 60,
    exp: nowSec + 3600,
    email,
    email_verified: emailVerified,
    firebase: {
      identities: { email: [email] },
      sign_in_provider: 'google.com'
    }
  });
  return `${header}.${payload}.`;
}

function validHouseholdPayload(overrides = {}) {
  return {
    fields: {
      familyName: { stringValue: 'Spring Family' },
      calendarUrl: { stringValue: '' },
      showCalendar: { booleanValue: true },
      calVisible: { booleanValue: true },
      adminAutoLockMinutes: { integerValue: '5' },
      members: { arrayValue: { values: [] } },
      tasks: { arrayValue: { values: [] } },
      approvals: { arrayValue: { values: [] } },
      logs: { arrayValue: { values: [] } },
      streakAwards: { arrayValue: { values: [] } },
      taskTimers: { mapValue: { fields: {} } },
      weatherLocation: { nullValue: null },
      ...overrides
    }
  };
}

async function clearFirestore() {
  const res = await fetch(`${BASE_URL}/emulator/v1/projects/${PROJECT_ID}/databases/(default)/documents`, {
    method: 'DELETE'
  });
  assert.equal(res.status, 200, 'Expected emulator reset to succeed');
}

async function fsRequest(method, path, { token = null, body = null } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== null) headers['Content-Type'] = 'application/json';
  return fetch(`${DOCS_URL}${path}`, {
    method,
    headers,
    body: body !== null ? JSON.stringify(body) : undefined
  });
}

async function seedSpringFamily(overrides = {}) {
  const res = await fsRequest('PATCH', '/households/spring_family', {
    token: 'owner',
    body: validHouseholdPayload(overrides)
  });
  assert.equal(res.status, 200, 'Expected admin seed to succeed');
}

const CALEB_TOKEN = makeUserToken({ uid: 'uid-caleb', email: 'springcaleb@gmail.com', emailVerified: true });
const CAMBERLY_TOKEN = makeUserToken({ uid: 'uid-camberly', email: 'camberly.spring@gmail.com', emailVerified: true });
const UNVERIFIED_TOKEN = makeUserToken({ uid: 'uid-unverified', email: 'springcaleb@gmail.com', emailVerified: false });
const OUTSIDER_TOKEN = makeUserToken({ uid: 'uid-outsider', email: 'other.person@gmail.com', emailVerified: true });

test('unauthenticated callers are denied read, create, update, and delete on households/spring_family', async () => {
  await clearFirestore();

  const createRes = await fsRequest('POST', '/households?documentId=spring_family', {
    body: validHouseholdPayload()
  });
  assert.equal(createRes.status, 403);

  await seedSpringFamily();

  const readRes = await fsRequest('GET', '/households/spring_family');
  assert.equal(readRes.status, 403);

  const updateRes = await fsRequest('PATCH', '/households/spring_family', {
    body: validHouseholdPayload({ familyName: { stringValue: 'Hacked' } })
  });
  assert.equal(updateRes.status, 403);

  const deleteRes = await fsRequest('DELETE', '/households/spring_family');
  assert.equal(deleteRes.status, 403);
});

test('non-household Google accounts are denied read and write access', async () => {
  await clearFirestore();
  await seedSpringFamily();

  assert.equal((await fsRequest('GET', '/households/spring_family', { token: OUTSIDER_TOKEN })).status, 403);
  assert.equal(
    (await fsRequest('PATCH', '/households/spring_family', {
      token: OUTSIDER_TOKEN,
      body: validHouseholdPayload({ familyName: { stringValue: 'Intruder' } })
    })).status,
    403
  );
  assert.equal((await fsRequest('DELETE', '/households/spring_family', { token: OUTSIDER_TOKEN })).status, 403);
});

test('approved email without email_verified=true is denied access', async () => {
  await clearFirestore();
  await seedSpringFamily();

  assert.equal((await fsRequest('GET', '/households/spring_family', { token: UNVERIFIED_TOKEN })).status, 403);
  assert.equal(
    (await fsRequest('PATCH', '/households/spring_family', {
      token: UNVERIFIED_TOKEN,
      body: validHouseholdPayload()
    })).status,
    403
  );
});

test('approved verified household accounts can create, read, update, and delete households/spring_family', async () => {
  await clearFirestore();

  const createRes = await fsRequest('POST', '/households?documentId=spring_family', {
    token: CALEB_TOKEN,
    body: validHouseholdPayload()
  });
  assert.equal(createRes.status, 200);

  const calebRead = await fsRequest('GET', '/households/spring_family', { token: CALEB_TOKEN });
  assert.equal(calebRead.status, 200);

  const camberlyRead = await fsRequest('GET', '/households/spring_family', { token: CAMBERLY_TOKEN });
  assert.equal(camberlyRead.status, 200);

  const camberlyUpdate = await fsRequest('PATCH', '/households/spring_family', {
    token: CAMBERLY_TOKEN,
    body: validHouseholdPayload({ familyName: { stringValue: 'Spring Hub' } })
  });
  assert.equal(camberlyUpdate.status, 200);

  const calebDelete = await fsRequest('DELETE', '/households/spring_family', { token: CALEB_TOKEN });
  assert.equal(calebDelete.status, 200);
});

test('approved household accounts are denied access to other documents and collections', async () => {
  await clearFirestore();

  assert.equal(
    (await fsRequest('POST', '/households?documentId=another_family', {
      token: CALEB_TOKEN,
      body: validHouseholdPayload()
    })).status,
    403
  );
  assert.equal((await fsRequest('GET', '/households/another_family', { token: CALEB_TOKEN })).status, 403);
  assert.equal((await fsRequest('GET', '/users/uid-caleb', { token: CALEB_TOKEN })).status, 403);
  assert.equal(
    (await fsRequest('POST', '/users?documentId=uid-caleb', {
      token: CALEB_TOKEN,
      body: { fields: { role: { stringValue: 'admin' } } }
    })).status,
    403
  );
});

test('schema validation rejects malformed types and out-of-range fields on create and update', async () => {
  await clearFirestore();

  // Bad create: members is a string instead of a list
  const badCreate = await fsRequest('POST', '/households?documentId=spring_family', {
    token: CALEB_TOKEN,
    body: validHouseholdPayload({ members: { stringValue: 'not-a-list' } })
  });
  assert.equal(badCreate.status, 403);

  await seedSpringFamily();

  // Bad update: familyName exceeds 200 chars
  const longNameUpdate = await fsRequest('PATCH', '/households/spring_family', {
    token: CALEB_TOKEN,
    body: validHouseholdPayload({ familyName: { stringValue: 'x'.repeat(201) } })
  });
  assert.equal(longNameUpdate.status, 403);

  // Bad update: negative adminAutoLockMinutes
  const negativeAutoLockUpdate = await fsRequest('PATCH', '/households/spring_family', {
    token: CAMBERLY_TOKEN,
    body: validHouseholdPayload({ adminAutoLockMinutes: { integerValue: '-5' } })
  });
  assert.equal(negativeAutoLockUpdate.status, 403);
});
