// Resolve the selected occurrence again under the household lock. Search can
// return templates, so use it only for explicitly undated, one-time chores.
const dayOf = row => row.instance_date || row.start || null;
const timeOf = row => {
  const value = row.instance_time || row.start_time;
  if (!value) return null;
  return /^(?:[01]\d|2[0-3]):[0-5]\d(?::00)?$/.test(value) ? value.slice(0, 5) : undefined;
};
const members = (row, key) => [...new Set([row[key], ...(row[key + 's'] ?? [])]
  .filter(value => value != null).map(String))];
const ownedBy = (row, id) => {
  const owners = members(row, 'category_id');
  if (id === null) return row.up_for_grabs === true && !owners.length;
  return !row.up_for_grabs && owners.length === 1 && owners[0] === id;
};
const done = row => /^(complete|completed|done)$/i.test(row.status) || Boolean(row.completed_at);
const pending = row => /^(pending|incomplete|open|late|overdue)$/i.test(row.status) && !done(row);
const once = row => row.recurring === false && !row.routine && !row.recurring_until &&
  !row.recurrence && !row.rrule && (row.recurrence_set == null ||
    (Array.isArray(row.recurrence_set) && row.recurrence_set.length === 0)) && !row.instance_date &&
  !row.instance_time && !row.series_id && !row.recurring_chore_id;
const read = ({ call, args }, date) => date === null
  ? call('search_chores', { search_query: args.summary, include_up_for_grabs: true, limit: 100 })
  : call('list_chores', { after: date, before: date, include_up_for_grabs: true, include_late: false });
const match = ({ args, normalize }, rows, date) =>
  rows.filter(row => row.id === args.id && dayOf(row) === date && normalize(row.summary) === normalize(args.summary));

async function resolveChore(ctx) {
  const { args, check } = ctx;
  const matches = (await read(ctx, args.date)).filter(row => row.id === args.id && dayOf(row) === args.date);
  const selected = match(ctx, matches, args.date).filter(row =>
    timeOf(row) !== undefined && (!args.time || timeOf(row) === args.time));
  check(selected.length === 1 && (matches.length === 1 ||
    (args.time && matches.every(row => row.recurring === true && timeOf(row)) &&
      new Set(matches.map(timeOf)).size === matches.length)),
    'No unique task at that date and time. Check the current title, profile and time in Skylight.');
  const [row] = selected;
  check(ownedBy(row, args.assignee), 'The task has a different or unclear assignment. Check the profile in Skylight.');
  return { row, multiple: matches.length > 1 };
}

function outcome(ctx, row, action, changed = true) {
  return { changed, action, records: ctx.present('list_chores', [row]) };
}

export async function finishChore(ctx) {
  const { args, check, call, write } = ctx;
  const { row, multiple } = await resolveChore(ctx);
  if (done(row)) return outcome(ctx, row, 'already_complete', false);
  check(pending(row), 'Only an open task can be marked done. Check its status in Skylight.');
  const shared = args.assignee === null;
  check(shared === Boolean(args.completed_by), 'Specify who completed an up-for-grabs task. Omit completed_by for an assigned task.');
  if (shared) {
    const profiles = await call('list_categories');
    check(profiles.some(p => p.id === args.completed_by && p.linked_to_profile !== false),
      'Choose a household profile to credit for this task.');
  }
  // A completion without an instance selector can affect an entire series.
  const single = once(row);
  const time = timeOf(row);
  check(single || (row.recurring === true && args.date),
    'Can’t distinguish a single occurrence from a series. Check it off in Skylight.');
  check(!shared || args.date, 'Use Skylight to credit an undated up-for-grabs task.');
  const payload = { id: row.id };
  if (!single || shared) payload.instance_date = args.date;
  if (!single && time && (multiple || row.instance_time || row.routine)) payload.instance_time = time;
  if (shared) payload.category_id = args.completed_by;
  return write(['finish', row.id, args.date, time], async () => {
    await call(payload.instance_date ? 'complete_chore_instance' : 'complete_chore', payload);
    const after = match(ctx, await read(ctx, args.date), args.date).filter(item => timeOf(item) === time);
    const [result] = after;
    check(after.length === 1 && done(result) && (shared
      ? members(result, 'completed_category_id').includes(args.completed_by)
      : ownedBy(result, args.assignee)), 'Could not verify the completed task.');
    return outcome(ctx, result, 'completed');
  });
}

export async function rescheduleChore(ctx) {
  const { args, check, call, write, normalize, frameId } = ctx;
  const { row } = await resolveChore(ctx);
  // The pinned update method has a new start but no original instance date.
  // apply_to alone cannot reliably identify which occurrence should move.
  if (!once(row) || row.linked || row.linked_chore_ids?.length || row.linked_chore_id || row.linked_task_id) {
    const link = 'https://ourskylight.com/calendar/' + frameId + '/tasks' +
      (args.date ? '?dateISO=' + args.date + '&taskViewMode=day' : '');
    return { changed: false, action: 'needs_skylight', url: link,
      reason: 'Dot can move only an unlinked one-time chore. Open the task in Skylight to review its schedule.' };
  }
  check(pending(row), 'Only an open chore can be moved.');
  const time = args.new_time ?? timeOf(row);
  if (args.new_date === args.date && time === timeOf(row)) return outcome(ctx, row, 'already_scheduled', false);
  const destination = await read(ctx, args.new_date);
  check(!destination.some(other => (other.id === row.id && args.date !== args.new_date) ||
    (other.id !== row.id && normalize(other.summary) === normalize(row.summary) && ownedBy(other, args.assignee))),
    'A matching chore already appears on that date. Check both entries in Skylight.');
  const payload = { id: row.id, start: args.new_date, apply_to: 'this' };
  if (args.new_time) payload.start_time = args.new_time;
  return write(['move', row.id, args.date], async () => {
    await call('update_chore', payload);
    const after = match(ctx, await read(ctx, args.new_date), args.new_date);
    const [result] = after;
    check(after.length === 1 && pending(result) && once(result) && ownedBy(result, args.assignee) &&
      timeOf(result) === time, 'Could not verify the new schedule.');
    if (args.date !== args.new_date) {
      check(!match(ctx, await read(ctx, args.date), args.date).length, 'The original date still shows this chore.');
    }
    return outcome(ctx, result, 'rescheduled');
  });
}
