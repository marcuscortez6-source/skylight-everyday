// A checked item stays in the list. Reopen that entry instead of adding a copy.
function checkedState({ status, checked }, normalize) {
  if (checked != null && typeof checked !== 'boolean') return undefined;
  if (status == null) return checked ?? undefined;
  const state = normalize(status);
  if (state !== 'completed' && state !== 'pending') return undefined;
  const done = state === 'completed';
  return checked == null || checked === done ? done : undefined;
}

export async function setItem({ args, call, write, check, normalize, existingShoppingList, present }) {
  const { listId, label, checked } = args;
  const lists = await call('list_lists');
  const targets = lists.filter(row => row.id === listId);
  check(targets.length === 1, 'Choose one existing list in this household.');
  const [target] = targets;
  const kind = normalize(target.kind);
  if (kind === 'shopping' || normalize(target.label) === 'grocery list') {
    check(existingShoppingList(lists)?.id === listId, 'Choose the household’s Grocery List for groceries.');
  } else {
    check(kind === 'to_do', 'Choose the Grocery List or an existing to-do list.');
  }

  const key = normalize(label);
  const read = () => call('get_list_items', { listId });
  const find = rows => rows.filter(row => normalize(row.label) === key);
  const result = (changed, action, row) => ({ changed, action, records: present('get_list_items', [row]) });
  const items = await read();
  const matches = find(items);
  check(matches.length <= 1, 'More than one item has that name. Resolve the duplicates in Skylight first.');
  const [item] = matches;
  check(item || !checked, 'No matching item to check off. Check the list and the item name.');
  if (item) {
    const state = checkedState(item, normalize);
    check(state !== undefined, 'The item’s status is unclear. Check it in Skylight first.');
    if (state === checked) return result(false, checked ? 'already_checked' : 'already_pending', item);
  }

  return write(['list_item', listId, key, checked], async () => {
    const receipt = item
      ? await call('update_list_item', { listId, itemId: item.id, checked })
      : await call('add_list_item', { listId, label });
    const after = find(await read());
    const [row] = after;
    check(after.length === 1 && receipt.length === 1 && receipt[0].id === row.id &&
      (item ? row.id === item.id : !items.some(before => before.id === row.id)) &&
      checkedState(row, normalize) === checked,
      'The change may have gone through. Check the list in Skylight before trying again.');
    return result(true, !item ? 'added' : checked ? 'checked' : 'reopened', row);
  });
}
