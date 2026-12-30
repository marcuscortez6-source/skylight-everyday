import test from 'node:test';
import assert from 'node:assert/strict';
import { finishChore, rescheduleChore } from '../Connector/chores.mjs';

const date = '2027-01-03', next = '2027-01-04';
const task = { id: 'T', summary: 'Refill the Brita', start: date, category_id: 'A',
  status: 'pending', recurring: false, routine: false };
const routine = { ...task, recurring: true, routine: true, instance_date: date, start_time: '09:00:00' };
const shared = { ...task, category_id: null, up_for_grabs: true, recurring: true, instance_date: date };

function fixture(rows = [task]) {
  const data = structuredClone(rows), sent = [];
  const ctx = {
    frameId: 'home', args: { id: 'T', date, summary: task.summary, assignee: 'A' },
    check(ok, message) { if (!ok) throw new Error(message); },
    normalize: s => s.trim().toLowerCase(),
    present: (_, records) => records,
    write: async (_, operation) => operation(),
    async call(name, args) {
      if (name === 'list_categories') return [{ id: 'A', linked_to_profile: true }, { id: 'B', linked_to_profile: false }];
      if (name === 'list_chores') {
        assert.equal(args.after, args.before);
        assert.equal(args.include_up_for_grabs, true);
        return structuredClone(data.filter(row => (row.instance_date || row.start) === args.after));
      }
      if (name === 'search_chores') return structuredClone(data);
      sent.push([name, args]);
      const row = data.find(r => r.id === args.id && (!args.instance_date || r.instance_date === args.instance_date)
        && (!args.instance_time || r.start_time.slice(0, 5) === args.instance_time));
      if (ctx.ignoreWrite) return [];
      if (name === 'update_chore') {
        row.start = args.start;
        if (args.start_time) row.start_time = args.start_time;
      } else {
        assert.ok(['complete_chore', 'complete_chore_instance'].includes(name));
        row.status = 'completed';
        if (args.category_id) row.completed_category_id = args.category_id;
      }
      return [row];
    },
  };
  return { data, sent, ctx,
    finish: extra => finishChore({ ...ctx, args: { ...ctx.args, ...extra } }),
    move: extra => rescheduleChore({ ...ctx, args: { ...ctx.args, new_date: next, ...extra } }) };
}

test('one-time and undated chores use exact targets and already-done requests do nothing', async () => {
  for (const start of [date, null]) {
    const { finish, sent } = fixture([{ ...task, start }]);
    assert.equal((await finish({ date: start })).action, 'completed');
    assert.equal((await finish({ date: start })).changed, false);
    assert.deepEqual(sent, [['complete_chore', { id: 'T' }]]);
  }
});

test('selects one local time of one day without changing another routine or sending a member ID', async () => {
  const { finish, sent, data } = fixture([routine, { ...routine, start_time: '19:00' }, { ...routine, instance_date: next }]);
  await assert.rejects(finish(), /unique/);
  await assert.rejects(finish({ time: '09:01' }), /unique/);
  await assert.rejects(finish({ time: '09:00', completed_by: 'A' }), /Omit/);
  assert.equal((await finish({ time: '09:00' })).changed, true);
  assert.deepEqual(data.map(x => x.status), ['completed', 'pending', 'pending']);
  assert.deepEqual(sent, [['complete_chore_instance', { id: 'T', instance_date: date, instance_time: '09:00' }]]);
});

test('shared completions require and verify the credited member in this household', async () => {
  const { finish, sent } = fixture([shared]);
  for (const completed_by of [undefined, 'B', 'GONE']) await assert.rejects(finish({ assignee: null, completed_by }));
  assert.equal((await finish({ assignee: null, completed_by: 'A' })).action, 'completed');
  assert.deepEqual(sent, [['complete_chore_instance', { id: 'T', instance_date: date, category_id: 'A' }]]);
});

test('stale titles, dates, profiles, unknown status and ambiguous times prevent writes', async () => {
  for (const rows of [[], [task, task], [{ ...task, id: 'other' }], [{ ...task, summary: 'Other task' }],
    [{ ...task, category_id: 'Z' }], [{ ...task, category_ids: ['A', 'B'] }], [{ ...task, start: next }],
    [{ ...task, status: 'skipped' }], [{ ...task, status: null }], [{ ...task, start_time: '15:65' }]]) {
    const { finish, move, sent } = fixture(rows);
    await assert.rejects(finish());
    await assert.rejects(move());
    assert.deepEqual(sent, []);
  }
});

test('moves a one-time task, verifies both days, preserves its owner and time, and handles time-only moves', async () => {
  const { move, sent, data } = fixture([{ ...task, start_time: '10:00' }]);
  assert.equal((await move({ new_date: date })).action, 'already_scheduled');
  assert.equal((await move()).action, 'rescheduled');
  assert.deepEqual(data, [{ ...task, start: next, start_time: '10:00' }]);
  assert.equal((await move({ date: next, new_time: '11:00' })).action, 'rescheduled');
  assert.deepEqual(sent, [
    ['update_chore', { id: 'T', start: next, apply_to: 'this' }],
    ['update_chore', { id: 'T', start: next, start_time: '11:00', apply_to: 'this' }],
  ]);
});

test('never edits a series, a linked chore, an uncertain schedule or a completed chore', async () => {
  for (const row of [routine, shared, { ...task, recurring: undefined }, { ...task, series_id: 'parent' },
    { ...task, linked_chore_ids: ['X'] }, { ...task, recurrence_set: ['RRULE:FREQ=DAILY;COUNT=1'] }]) {
    const { move, sent } = fixture([row]);
    const result = await move({ assignee: row.up_for_grabs ? null : 'A' });
    assert.equal(result.action, 'needs_skylight');
    assert.match(result.url, /home\/tasks\?dateISO=2027-01-03/);
    assert.deepEqual(sent, []);
  }
  for (const rows of [[{ ...task, completed_at: date }], [task, { ...task, id: 'X', start: next }]]) {
    const { move, sent } = fixture(rows);
    await assert.rejects(move());
    assert.deepEqual(sent, []);
  }
});

test('uncertain recurrence never falls back to a whole-chore completion', async () => {
  for (const row of [{ ...task, recurring: undefined }, { ...task, recurrence_set: ['RRULE:FREQ=DAILY'] },
    { ...task, routine: true }, { ...task, recurring: true, start: null }]) {
    const { finish, sent } = fixture([row]);
    await assert.rejects(finish({ date: row.start }));
    assert.deepEqual(sent, []);
  }
});

test('a successful HTTP response without a verified state change is not success', async () => {
  for (const action of ['move', 'finish']) {
    const f = fixture();
    f.ctx.ignoreWrite = true;
    await assert.rejects(f[action](), /verify/);
    assert.equal(f.sent.length, 1);
  }
});
