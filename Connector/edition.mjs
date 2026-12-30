import { setItem } from './groceries.mjs';
import { finishChore, rescheduleChore } from './chores.mjs';

export const edition = {
  title: 'Skylight Everyday',
  id: 'skylight_everyday',
  files: ['chores.mjs', 'groceries.mjs'],
  access: 'Dot can read profiles, lists and tasks in one household. It can add, reopen and check off list items, mark tasks done and move one-time chores.',
  instructions: [
    'Use this household for everyday Skylight requests. Read current data here before changing it.',
    'Only act on direct requests. A question, shopping suggestion or draft task list does not authorize a change.',
    'For groceries use the existing Grocery List. Look for similar names and quantities before adding.',
    'For chores resolve the household date, exact title, time and profile. Never guess who “I” means or who gets credit.',
    'Never move a repeating task or create a replacement. Direct the user to Skylight for series changes.',
    'Report the verified result briefly. Distinguish unchanged, blocked and uncertain results from success.',
  ].join(' '),
  // Internal methods have broader upstream schemas. Expose only these three
  // narrower operations to Dot. All inputs are validated by the MCP server.
  writes: ['add_list_item', 'update_list_item', 'complete_chore', 'complete_chore_instance', 'update_chore'],
  tools({ z, id, label, date }) {
    const time = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);
    const target = {
      id: id.describe('Chore ID from this household.'),
      summary: label.describe('Exact title from the live chore.'),
      date: date.nullable().describe('Original household date, instance_date or start. Use null only for an undated one-time chore.'),
      time: time.optional().describe('Original local HH:mm if timed. Required for multiple occurrences on the same day.'),
      assignee: id.nullable().describe('Current category_id from the chore, or null for up-for-grabs.'),
    };
    return {
      set_list_item: ['Add, reopen or check off one item on an existing Skylight list. For groceries use the Grocery List from skylight_list_lists.', {
        listId: id, label, checked: z.boolean().describe('False to add if missing or reopen. True to check off an existing item.'),
      }, setItem],
      finish_chore: ['Mark one Skylight chore or one dated routine occurrence done. Get the original occurrence from skylight_list_chores. Confirm who did a shared task.', {
        ...target, completed_by: id.optional().describe('Only for up-for-grabs. Use the completing member ID from skylight_list_categories.'),
      }, finishChore],
      reschedule_chore: ['Move one open, nonrepeating Skylight chore. Preserve its owner and time unless a new time is requested. No repeating chores or routines.', {
        ...target, new_date: date, new_time: time.optional().describe('New household time HH:mm, only if requested.'),
      }, rescheduleChore],
    };
  },
};
