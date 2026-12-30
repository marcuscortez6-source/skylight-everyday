import test from 'node:test';
import assert from 'node:assert/strict';
import { setItem } from '../Connector/groceries.mjs';

const grocery = { id: 'g', kind: 'shopping', label: 'Grocery List' };
const todo = { id: 't', kind: 'to_do', label: 'Errands' };
const milk = { id: 'm', label: 'Milk', status: 'pending' };

function fixture(items = [], lists = [grocery, todo]) {
  const writes = [];
  const reads = [];
  const context = {
    normalize: value => String(value ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase(),
    existingShoppingList: rows => rows.find(row => row.label === 'Grocery List'),
    check(ok, message) { if (!ok) throw new Error(message); },
    present: (_, rows) => rows.map(({ id, label, status }) => ({ id, label, status })),
    write: async (key, operation) => {
      writes.push(key);
      return operation();
    },
    async call(name, args) {
      if (name === 'list_lists') return lists;
      if (name === 'get_list_items') {
        reads.push(args.listId);
        return structuredClone(items);
      }
      assert.equal(writes.length, 1);
      assert.equal(args.listId, reads[0]);
      if (name === 'add_list_item') {
        assert.deepEqual(Object.keys(args).sort(), ['label', 'listId']);
        const row = { id: 'new', label: args.label, status: 'pending', private: true };
        items.push(row);
        return [row];
      }
      assert.equal(name, 'update_list_item');
      assert.deepEqual(Object.keys(args).sort(), ['checked', 'itemId', 'listId']);
      const row = items.find(row => row.id === args.itemId);
      row.status = args.checked ? 'completed' : 'pending';
      return [row];
    },
  };
  const run = (checked = false, listId = 'g', label = 'Milk') =>
    setItem({ ...context, args: { checked, listId, label } });
  return { run, context, reads, writes };
}

test('adds a missing grocery once and verifies its returned ID and status without leaking other fields', async () => {
  const { run, reads, writes } = fixture();
  assert.deepEqual(await run(), { changed: true, action: 'added', records: [{ ...milk, id: 'new' }] });
  assert.deepEqual(reads, ['g', 'g']);
  assert.equal((await run(false, 'g', '  ＭＩＬＫ  ')).action, 'already_pending');
  assert.deepEqual(writes, [['list_item', 'g', 'milk', false]]);
});

test('reopens the original grocery and checks off an existing to-do without creating duplicates', async () => {
  const reopen = fixture([{ ...milk, status: 'completed' }]);
  assert.deepEqual(await reopen.run(), { changed: true, action: 'reopened', records: [milk] });
  const complete = fixture([{ ...milk, label: 'Pick up milk' }]);
  const result = await complete.run(true, 't', 'pick  UP milk');
  assert.equal(result.action, 'checked');
  assert.equal(result.records[0].status, 'completed');
  assert.deepEqual(complete.reads, ['t', 't']);
  assert.equal((await complete.run(true, 't', 'Pick up milk')).action, 'already_checked');
  assert.equal(complete.writes.length, 1);
  assert.equal((await fixture([{ ...milk, status: null, checked: true }]).run(true)).changed, false);
});

test('rejects missing, duplicate and uncertain matches before any write', async () => {
  for (const [rows, reason] of [
    [[], /No matching/],
    [[milk, { ...milk, id: 'second', label: ' MILK ', status: 'completed' }], /More than one/],
    [[{ ...milk, checked: true }], /unclear/],
    [[{ ...milk, status: undefined }], /unclear/],
    [[{ ...milk, status: 'archived' }], /unclear/],
  ]) {
    const { run, writes } = fixture(rows);
    await assert.rejects(run(true), reason);
    assert.deepEqual(writes, []);
  }
});

test('rejects unknown lists and alternate shopping lists before reading any items', async () => {
  const { run, reads, writes } = fixture([], [grocery, { ...grocery, id: 'other', label: 'Store' },
    { id: 'unknown', label: 'Notes' }]);
  for (const id of ['other', 'unknown', 'absent']) await assert.rejects(run(false, id), /Choose/);
  assert.deepEqual(reads, []);
  assert.deepEqual(writes, []);
});

test('uncertain read-backs never report success or repeat a write', async () => {
  for (const after of [[], [milk], [{ ...milk, id: 'new', status: 'completed' }],
    [{ ...milk, id: 'new' }, milk]]) {
    const { run, context, reads, writes } = fixture();
    const original = context.call;
    context.call = async (name, args) =>
      name === 'get_list_items' && reads.length ? after : original(name, args);
    await assert.rejects(run(), /may have gone through/);
    assert.equal(writes.length, 1);
  }
});
