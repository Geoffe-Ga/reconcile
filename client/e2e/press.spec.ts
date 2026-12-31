// @ts-nocheck
/**
 * A coalition's room (#125), in two browser profiles through the real relay:
 * Ana founds Riverside and Ben Oak St, they reconcile into a coalition by a
 * card, each group passes, and both open the coalition's room from its home.
 * Ana writes, Ben reads her message under her coalition name and answers
 * with a script in it, which Ana reads as text, both in the same order. axe
 * runs on the coalition's home and on the room, empty and with messages.
 *
 * Then the relay stops, and its database, WAL, shared memory and log are
 * scanned for every canary: both messages, both coalition names, the room's
 * `inner`, seal key and entry id, and each coalition key that signs there, in
 * every encoding. A readable control blob and the room's weekly mailbox ids,
 * derived from `inner` by Node's own crypto, must all turn up, so the scan
 * can't pass by reading nothing.
 *
 * Messages leaving a device after 30 days, followers never holding `inner`,
 * and a leaver's device purging the room are the unit tests' (`src/store/
 * sync.rooms.test.ts`, `src/app/roomFlow.test.tsx`): these specs never move
 * the relay's clock, and followers are #124's.
 */
import { randomBytes } from 'node:crypto';

import {
  acceptNotice,
  expect,
  expectAccessible,
  heading,
  type Person,
  pick,
  test,
  visit,
} from './support/fixtures';
import { type Canary, describeFinding, keyCanaries, scan, textCanary } from './support/scan';
import { derive, groupMailboxes, storedGroups } from './support/stored';
import { expectSent } from './support/steps';


/** Temporary: records what a press does, for the repro only. */
function probe(): void {
  const w = window as unknown as { probed: string[] };
  w.probed = [];
  const note = (line: string) => {
    w.probed.push(`${performance.now().toFixed(1)} main=${String(document.querySelector('main')?.getBoundingClientRect().top)} ${line}`);
    if (w.probed.length > 120) w.probed.shift();
  };
  const say = (event: Event) => {
    const { target } = event;
    const el = target instanceof Element ? target : null;
    const at = event instanceof MouseEvent ? ` @${String(event.clientX)},${String(event.clientY)}` : '';
    const box = el?.getBoundingClientRect();
    note(
      `${event.type}${at} -> ${el?.tagName ?? String(target)}.${el?.className ?? ''} "${(el?.textContent ?? '').slice(0, 20)}" top=${String(box?.top)} h=${String(box?.height)} prevented=${String(event.defaultPrevented)}`,
    );
  };
  const kinds = ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'pointercancel', 'click', 'submit', 'invalid', 'focusin', 'focusout', 'scroll', 'resize'];
  for (const kind of kinds) window.addEventListener(kind, say, true);
  window.addEventListener('unhandledrejection', (event) => {
    const reason: unknown = event.reason;
    note(`UNHANDLED ${reason instanceof Error ? `${reason.name}: ${reason.message} ${reason.stack ?? ''}` : String(reason)}`);
  });
  window.addEventListener('error', (event) => {
    note(`ERROR ${event.message}`);
  });
}

/** A random tag, so no two runs plant the same canaries. */
function tag(): string {
  return randomBytes(8).toString('hex');
}

/** Founds `group` as `founder` from a fresh profile's first run, and waits for its home. */
async function found(person: Person, group: string, founder: string): Promise<void> {
  const { page } = person;
  await page.goto('/#/create');
  await acceptNotice(person);
  await page.getByRole('textbox', { name: 'Group name' }).fill(group);
  await page.getByRole('textbox', { name: 'Your name' }).fill(founder);
  await page.getByRole('textbox', { name: 'Document title' }).fill('House rules');
  await page.getByRole('textbox', { name: 'Document text' }).fill('Quiet hours start at ten.');
  await page.getByRole('button', { name: 'Create group' }).click();
  await expect(heading(page, group)).toBeVisible();
}

/** Scores the open Proposal 4 and sends the ballot. */
async function passes(person: Person): Promise<void> {
  const { page } = person;
  await pick(page, '4 · Strongly supportive');
  await page.getByRole('button', { name: 'Send your vote' }).click();
  await expectSent(page);
}

/** From `group`'s home, opens the coalition's home, then its room. */
async function openRoom(person: Person, group: string, coalition: string): Promise<void> {
  const { page } = person;
  await page.getByRole('link', { name: group, exact: true }).click();
  const coalitions = page.getByRole('region', { name: 'Coalitions' });
  await expect(coalitions).toContainText('Formed', { timeout: 45_000 });
  await coalitions.getByRole('link', { name: 'Open the coalition' }).click();
  await expect(heading(page, coalition)).toBeVisible();
  const entry = page.getByRole('region', { name: 'Room' });
  await expect(entry).toContainText('Only the member groups can read it.');
  await expectAccessible(person, 'the coalition’s home with its room');
  await entry.getByRole('link', { name: /Open the room/ }).click();
  await expect(heading(page, coalition)).toBeVisible();
  await expect(page).toHaveURL(/#\/c\/[\w-]{43}\/room$/);
}

/**
 * Writes `text` in the room's box and sends it, then waits for the relay to
 * have it. The room lists the relay's copy in the render that drops the queued
 * one (#343), so the message is listed throughout.
 */
async function write(person: Person, text: string): Promise<void> {
  const { page } = person;
  await page.getByRole('textbox', { name: 'Message' }).fill(text);
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByRole('textbox', { name: 'Message' })).toHaveValue('');
  const list = page.getByRole('list', { name: 'Messages' });
  await expect(list.getByText(text, { exact: true })).toBeVisible();
  await expect(list.getByText('Sending…')).toHaveCount(0, { timeout: 45_000 });
}

/** The room's messages on `page`, each as "name: text". */
function listed(person: Person): Promise<string[]> {
  return person.page
    .getByRole('list', { name: 'Messages' })
    .getByRole('listitem')
    .evaluateAll((items) =>
      items.map(
        (item) =>
          `${item.querySelector('.room-author')?.textContent ?? ''}: ${
            item.querySelector('.room-text')?.textContent ?? ''
          }`,
      ),
    );
}


test('press loop', async ({ openProfile }) => {
  test.setTimeout(600_000);
  const run = tag();
  const ana = await openProfile('Ana');
  await ana.page.addInitScript(probe);
  await found(ana, `Riverside ${run}`, 'Ana');
  const { page } = ana;
  await page.evaluate(() => {
    const w = window as unknown as { submits: number };
    w.submits = 0;
    window.addEventListener('submit', (event) => {
      w.submits += 1;
      event.preventDefault();
      event.stopImmediatePropagation();
    }, true);
  });
  let lost = 0;
  const rounds = 250;
  for (let round = 1; round <= rounds; round += 1) {
    await page.getByRole('region', { name: 'Coalitions' }).getByRole('link', { name: /Reconcile with another group/ }).click();
    await page.getByRole('textbox', { name: 'The coalition’s name' }).fill('Eastside');
    await page.getByRole('textbox', { name: 'Its first statement' }).fill('Everyone on the east side has a safe home.');
    await page.getByRole('textbox', { name: 'Why' }).fill('We share a landlord.');
    await page.getByRole('textbox', { name: 'Your name in the coalition' }).fill('Mara');
    const before = await page.evaluate(() => (window as unknown as { probed: string[] }).probed.push('--- press') && (window as unknown as { submits: number }).submits);
    await page.getByRole('button', { name: 'Make the card' }).click();
    await page.waitForTimeout(60);
    const after = await page.evaluate(() => (window as unknown as { submits: number }).submits);
    if (after === before) {
      lost += 1;
      const lines = await page.evaluate(() => (window as unknown as { probed: string[] }).probed);
      console.log(`PROBE lost at round ${String(round)}\n${lines.slice(-45).join('\n')}\nPROBE END`);
    }
    await page.getByRole('link', { name: `Riverside ${run}` }).first().click();
    await expect(heading(page, `Riverside ${run}`)).toBeVisible();
  }
  console.log(`PRESS LOOP: ${String(lost)} lost of ${String(rounds)}`);
});
