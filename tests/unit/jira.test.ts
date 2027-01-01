import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { query, tx } from '../../src/lib/db';
import { appError, createTestDb } from './helpers/db';

const ALEX = 'alex.chen@acme.com';
let cleanup: () => Promise<void>;
let jira: typeof import('../../src/lib/services/jira');
before(async () => {
  cleanup = await createTestDb();
  jira = await import('../../src/lib/services/jira');
  await jira.createProject({ key: 'UT', name: 'Unit tests', leadEmail: ALEX });
});
after(() => cleanup());

const create = (extra = {}) => jira.createIssue({ project: 'UT', summary: 'Issue', reporterEmail: ALEX, actor: ALEX, ...extra });

test('issue keys count up within the project', async () => {
  const a = await create();
  const b = await create();
  assert.match(a.key, /^UT-\d+$/);
  assert.equal(Number(b.key.slice(3)), Number(a.key.slice(3)) + 1);
});

test('workflow allows defined transitions only and resolves on Done', async () => {
  const { key } = await create();
  await assert.rejects(jira.transitionIssue(key, 'In Review', ALEX), appError(400, /Cannot move/));
  assert.equal((await jira.transitionIssue(key, 'In Progress', ALEX)).status, 'In Progress');
  assert.equal((await jira.transitionIssue(key, 'In Review', ALEX)).status, 'In Review');
  const done = await jira.transitionIssue(key, 'Done', ALEX);
  assert.deepEqual([done.status, done.resolution], ['Done', 'Done']);
  await assert.rejects(jira.transitionIssue(key, 'Blocked', ALEX), appError(400, /Cannot move/));
});

test('searchIssues filters by label', async () => {
  const { key } = await create({ labels: ['unit-label'] });
  const res: any = await jira.searchIssues({ label: 'unit-label' });
  assert.deepEqual((res.issues ?? res.items ?? res).map((i: any) => i.key), [key]);
});

test('tx commits on success and rolls back everything on error', async () => {
  const insert = (email: string) => `INSERT INTO users (email, name) VALUES ('${email}', 'T')`;
  const count = async (email: string) => (await query('SELECT id FROM users WHERE email = $1', [email])).length;
  await tx((c) => c.query(insert('ok@acme.com')));
  await assert.rejects(tx(async (c) => { await c.query(insert('gone@acme.com')); throw new Error('boom'); }), /boom/);
  assert.deepEqual([await count('ok@acme.com'), await count('gone@acme.com')], [1, 0]);
});
