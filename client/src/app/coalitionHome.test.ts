/**
 * The coalition home's model (#120), from logs signed and folded through the
 * engine: its member groups, Documents, open and decided motions, what waits
 * to send, and who may propose there.
 */
import { describe, expect, it } from 'vitest';

import { fromBase64url } from '../crypto/base64url';
import { deriveCoalitionEntryId } from '../crypto/card';
import { HORIZON_STEP_MINUTES } from '../engine/coalition';
import { signEvent } from '../engine/event';
import { fold, type GroupState } from '../engine/fold';
import { DAY_MINUTES } from '../engine/rules';
import { foldCoalitions, type HeldCoalition } from '../store/coalitions';
import type { Group } from '../store/db';
import {
  COALITION_STATEMENT,
  Logs,
  NestedLogs,
  seatKey,
  testSecret,
  threeLevels,
} from '../test/coalitions';
import { authorOf, testKeys } from '../test/keys';
import { senderOf } from './dispatchLines';
import {
  coalitionById,
  coalitionHome,
  type DeviceGroup,
  documentAtoms,
  sectionIsOpen,
  standingIn,
} from './coalitionHome';

const R = 29_375_000;
const WEEK = 7 * DAY_MINUTES;

/** The coalition's entry as `who`'s device keeps it, with `plan`. */
function heldBy(logs: Logs, relayNow: number, who: string, plan: Partial<Group> = {}) {
  const entry = {
    kind: 'coalition',
    groupId: deriveCoalitionEntryId(fromBase64url(testSecret('coalition'))),
    me: { author: authorOf(who), name: who },
    outbox: [],
    log: logs.logs.coalition ?? [],
    relayNow,
    ...plan,
  } as unknown as Group;
  return { entry, state: fold(entry.log, relayNow) } satisfies HeldCoalition;
}

/** Group `log` on this device, as `me`. */
function deviceGroup(logs: Logs, log: string, relayNow: number, me: string): DeviceGroup {
  const state = fold(logs.logs[log] ?? [], relayNow);
  return { groupId: state.group ?? '', me: authorOf(me), state, leaving: false, archived: false };
}

/**
 * Riverside (ana, ben) and Oak St (cy) each propose reconciling under their
 * seat, and the coalition forms with kim for Riverside and zed for Oak St.
 */
function formed(logs: Logs): number {
  logs.group('A', R, ['ana', 'ben'], 'Riverside');
  logs.reconcile('A', R + 3, 'ana', 'Riverside');
  logs.group('B', R, ['cy'], 'Oak St');
  logs.reconcile('B', R + 3, 'cy', 'Oak St');
  return logs.formed(R + 10, ['Riverside', 'Oak St'], ['kim', 'zed']);
}

describe('coalitionHome', () => {
  it('is null before the genesis is back', () => {
    const logs = new Logs();
    logs.group('A', R, ['ana'], 'Riverside');
    expect(coalitionHome(heldBy(logs, R + 1, 'kim'), [])).toBeNull();
  });

  it('names the coalition, its member groups, marking this device’s, and its Document', () => {
    const logs = new Logs();
    const at = formed(logs);
    const held = heldBy(logs, at, 'kim');
    const home = coalitionHome(held, [deviceGroup(logs, 'A', at, 'ana')]);

    expect(home).toMatchObject({
      coalitionId: logs.ids.coalition,
      entryId: held.entry.groupId,
      name: COALITION_STATEMENT.name,
      members: [
        { name: 'Riverside', mine: true },
        { name: 'Oak St', mine: false },
      ],
      documents: [{ id: logs.ids.coalition, title: COALITION_STATEMENT.title }],
      open: [],
      decided: [],
      pending: [],
    });
  });

  it('lists open motions closing soonest first, and decided ones latest first', () => {
    const logs = new Logs();
    const at = formed(logs);
    const genesis = logs.ids.coalition ?? '';
    // Two Atoms would need a longer statement; one motion fails, then a second opens on the same Atom.
    const failed = logs.motion(at, 'kim', 'We keep the banks clean too.');
    logs.result(at + 1, 'zed', failed, 'Oak St', 'fail');
    const open = logs.motion(at + 2, 'kim', 'We keep the river and the paths clean.');
    const riverside = deviceGroup(logs, 'A', at + 3, 'ana');
    const home = coalitionHome(heldBy(logs, at + 3, 'kim'), [riverside]);

    expect(home?.open.map((m) => m.id)).toEqual([open]);
    expect(home?.open[0]).toMatchObject({
      title: 'Banks too',
      groupId: riverside.groupId,
      progress: { seats: 2, passed: 0, deciding: ['Riverside', 'Oak St'] },
    });
    expect(home?.decided.map((m) => m.id)).toEqual([failed]);
    // A group on this device outside the coalition opens no vote: Riverside's does.
    logs.group('C', R, ['ana'], 'Elm Row');
    const elm = deviceGroup(logs, 'C', at + 3, 'ana');
    const both = coalitionHome(heldBy(logs, at + 3, 'kim'), [elm, riverside]);
    expect(both?.open[0]?.groupId).toBe(riverside.groupId);
    expect(coalitionHome(heldBy(logs, at + 3, 'kim'), [elm])?.open[0]?.groupId).toBeNull();
    expect(home?.decided[0]).toMatchObject({ decidedAt: at + 1, progress: { outcome: 'fail' } });
    expect(genesis).not.toBe('');
  });

  it('dates a pass when it became final, a day after its deadline at level 1 (#387)', () => {
    const logs = new Logs();
    const at = formed(logs);
    const motion = logs.motion(at, 'kim');
    logs.result(at + 1, 'kim', motion, 'Riverside', 'pass');
    logs.result(at + 2, 'zed', motion, 'Oak St', 'pass');
    const later = at + WEEK + HORIZON_STEP_MINUTES;
    const home = coalitionHome(heldBy(logs, later, 'kim'), []);

    expect(home?.open).toEqual([]);
    expect(home?.decided[0]).toMatchObject({
      id: motion,
      decidedAt: at + WEEK + HORIZON_STEP_MINUTES,
      closedAt: null,
      groupId: null,
      progress: { outcome: 'pass', final: true },
    });
  });

  it('lists a motion this device proposed while it waits for the relay', () => {
    const logs = new Logs();
    const at = formed(logs);
    const body = {
      atom: `${logs.ids.coalition ?? ''}.0`,
      title: 'Paths too',
      why: 'Yes.',
      text: 'x',
    };
    const draft = { type: 'proposal', group: logs.ids.coalition ?? '', ts: 0, body } as const;
    const signed = signEvent(testKeys('kim').secretKey, draft);
    const home = coalitionHome(heldBy(logs, at, 'kim', { outbox: [signed.record] }), []);

    expect(home?.pending).toEqual([{ id: signed.id, title: 'Paths too' }]);
    expect(home?.standing).toEqual({ kind: 'reads' });
  });

  it('offers the room to a device in a member group, never to one that only holds the coalition (#125)', () => {
    const logs = new Logs();
    const at = formed(logs);
    const held = heldBy(logs, at, 'kim');
    const riverside = deviceGroup(logs, 'A', at, 'ana');
    expect(coalitionHome(held, [riverside])?.room).toBe(true);
    // A follower's device (#124) holds the coalition and no member group, so never its inner.
    expect(coalitionHome(held, [])?.room).toBe(false);
    logs.group('C', R, ['ana'], 'Elm Row');
    expect(coalitionHome(held, [deviceGroup(logs, 'C', at, 'ana')])?.room).toBe(false);
    // A group asking to join holds the card's inner, but its seat isn't the coalition's yet.
    logs.reconcile('C', at, 'ana', 'Elm Row');
    expect(coalitionHome(held, [deviceGroup(logs, 'C', at + 1, 'ana')])?.room).toBe(false);
    expect(coalitionHome(held, [{ ...riverside, leaving: true }])?.room).toBe(false);
    expect(coalitionHome(held, [{ ...riverside, archived: true }])?.room).toBe(false);
  });

  it('finds a coalition on this device by its genesis id', () => {
    const logs = new Logs();
    const at = formed(logs);
    const held = heldBy(logs, at, 'kim');
    expect(coalitionById([held], logs.ids.coalition ?? '')).toBe(held);
    expect(coalitionById([held], 'nope')).toBeUndefined();
  });
});

describe('coalitionHome’s Dispatches (#126)', () => {
  it('lists each Dispatch the coalition sent out, newest first, from the seat that passed it', () => {
    const logs = new Logs();
    formed(logs);
    const words = { title: 'Rally Saturday', text: 'Meet at the river.' };
    const p = logs.dispatchVote('A', R + 20, 'ana', 'coalitions', words);
    logs.vote('A', R + 21, 'ana', p, 4);
    logs.vote('A', R + 21, 'ben', p, 4);
    const target = {
      kind: 'promote',
      dispatch: { id: p, ...words },
      ceiling: 'coalitions',
      level: 1,
      from: seatKey('Riverside'),
    } as const;
    const m = logs.promoteIn('coalition', R + 30, 'kim', { target, title: words.title, why: '' });
    logs.result(R + 31, 'kim', m, 'Riverside', 'pass');
    logs.result(R + 31, 'zed', m, 'Oak St', 'pass');
    // Final at its horizon, its deadline plus a day at level 1 (#387).
    const before = coalitionHome(heldBy(logs, R + 30 + WEEK + DAY_MINUTES - 1, 'kim'), []);
    expect(before?.dispatches).toEqual([]);

    const final = R + 30 + WEEK + DAY_MINUTES;
    const held = heldBy(logs, final, 'kim');
    const view = coalitionHome(held, []);
    expect(view?.dispatches).toEqual([
      { id: p, by: { proposal: m }, ...words, doc: null, received: final },
    ]);
    // Its card names the seat that passed it below, as a person's names them (#124's card).
    expect(senderOf(held.state, { proposal: m })).toEqual({ kind: 'seat', name: 'Riverside' });
    // Its vote opens in Oak St, and never in Riverside, which passed it already.
    const riverside = deviceGroup(logs, 'A', final, 'ana');
    const oak = deviceGroup(logs, 'B', final, 'cy');
    expect(coalitionHome(heldBy(logs, final, 'kim'), [riverside])?.decided).toEqual([
      expect.objectContaining({ id: m, groupId: null }),
    ]);
    expect(coalitionHome(heldBy(logs, final, 'kim'), [riverside, oak])?.decided).toEqual([
      expect.objectContaining({ id: m, groupId: oak.groupId }),
    ]);
  });
});

describe('a coalition home for followers and sharers (#124)', () => {
  it('lets a participant bound to a seat share a follow link, and no one else', () => {
    const logs = new Logs();
    const at = formed(logs);
    const groups = [deviceGroup(logs, 'A', at, 'ana')];

    expect(coalitionHome(heldBy(logs, at, 'kim'), groups)?.share).toBe(true);
    expect(coalitionHome(heldBy(logs, at, 'ana'), groups)?.share).toBe(false);
    expect(coalitionHome(heldBy(logs, at, 'eve', { following: true }), [])?.share).toBe(false);
  });

  it('lets no follower share a follow link, even one whose key a seat binds (#364)', () => {
    const logs = new Logs();
    const at = formed(logs);
    // Built by hand: a follower's key is a fresh one no join binds, but a change
    // that reused a participant's key mustn't offer a follower the share.
    const bound = heldBy(logs, at, 'kim', { following: true });

    expect(bound.state.coalition?.bindings.some((b) => b.author === authorOf('kim'))).toBe(true);
    expect(coalitionHome(bound, [deviceGroup(logs, 'A', at, 'ana')])?.share).toBe(false);
  });

  it('makes cards for another group from the group whose seat a participant holds, and for no one else (#558)', () => {
    const logs = new Logs();
    const at = formed(logs);
    const riverside = deviceGroup(logs, 'A', at, 'ana');

    expect(coalitionHome(heldBy(logs, at, 'kim'), [riverside])?.cardFrom).toBe(riverside.groupId);
    // As on Group home, someone who reads in the group may make one, proposing or not.
    const ben = deviceGroup(logs, 'A', at, 'ben');
    expect(coalitionHome(heldBy(logs, at, 'kim'), [ben])?.cardFrom).toBe(ben.groupId);
    expect(coalitionHome(heldBy(logs, at, 'ana'), [riverside])?.cardFrom).toBeNull();
    expect(coalitionHome(heldBy(logs, at, 'kim'), [])?.cardFrom).toBeNull();
    const following = heldBy(logs, at, 'kim', { following: true });
    expect(coalitionHome(following, [riverside])?.cardFrom).toBeNull();
  });

  it('makes no card from a group that has dissolved, or from a coalition holding the seat (#558)', () => {
    const logs = new Logs();
    const at = formed(logs);
    const riverside = deviceGroup(logs, 'A', at, 'ana');
    const dissolved = {
      ...riverside,
      state: { ...riverside.state, dissolved: { at } as unknown as GroupState['dissolved'] },
    };
    const coalition = { ...riverside, kind: 'coalition' as const };

    expect(coalitionHome(heldBy(logs, at, 'kim'), [dissolved])?.cardFrom).toBeNull();
    expect(coalitionHome(heldBy(logs, at, 'kim'), [coalition])?.cardFrom).toBeNull();
  });

  it('reads as a follower only for an entry followed with no group of its own here', () => {
    const logs = new Logs();
    const at = formed(logs);
    const following = heldBy(logs, at, 'eve', { following: true });

    expect(coalitionHome(following, [])?.follower).toBe(true);
    expect(coalitionHome(following, [deviceGroup(logs, 'A', at, 'ana')])?.follower).toBe(false);
    expect(coalitionHome(heldBy(logs, at, 'eve'), [])?.follower).toBe(false);
  });

  it('lists the coalition’s Dispatches newest first, for everyone who opens it', () => {
    const logs = new Logs();
    const at = formed(logs);
    const first = logs.motion(at, 'kim', 'Banks too.', { title: 'First', text: '' });
    logs.result(at + 1, 'kim', first, 'Riverside', 'pass');
    logs.result(at + 2, 'zed', first, 'Oak St', 'pass');
    // After the first closes and before its horizon, a day later (#387).
    const later = at + 7 * DAY_MINUTES + 60;
    const second = logs.motion(later, 'zed', 'Banks and bridges.', { title: 'Second', text: '' });
    logs.result(later + 1, 'kim', second, 'Riverside', 'pass');
    logs.result(later + 2, 'zed', second, 'Oak St', 'pass');
    const now = later + 2 * WEEK;

    const home = coalitionHome(heldBy(logs, now, 'eve', { following: true }), []);
    expect(home?.dispatches.map((d) => d.title)).toEqual(['Second', 'First']);
    expect(coalitionHome(heldBy(logs, at + 5, 'kim'), [])?.dispatches).toEqual([]);
  });
});

describe('standingIn', () => {
  it('lets a participant propose while they can propose in the group whose seat they hold', () => {
    const logs = new Logs();
    const at = formed(logs);
    const riverside = deviceGroup(logs, 'A', at, 'ana');
    expect(standingIn(heldBy(logs, at, 'kim'), [riverside])).toEqual({
      kind: 'proposes',
      groupId: riverside.groupId,
    });
  });

  it('only reads for a participant who can’t propose in that group, or is leaving it', () => {
    const logs = new Logs();
    const at = formed(logs);
    const ben = deviceGroup(logs, 'A', at, 'ben');
    expect(standingIn(heldBy(logs, at, 'kim'), [ben])).toEqual({ kind: 'reads' });
    const leaving = { ...deviceGroup(logs, 'A', at, 'ana'), leaving: true };
    expect(standingIn(heldBy(logs, at, 'kim'), [leaving])).toEqual({ kind: 'reads' });
    expect(standingIn(heldBy(logs, at, 'kim'), [])).toEqual({ kind: 'reads' });
  });

  it('offers Take part to someone in a member group who can propose, and nobody else', () => {
    const logs = new Logs();
    const at = formed(logs);
    const ana = deviceGroup(logs, 'A', at, 'ana');
    expect(standingIn(heldBy(logs, at, 'cal'), [ana])).toEqual({
      kind: 'take-part',
      groupId: ana.groupId,
    });
    // Ben votes but doesn't propose: no Take part, as on group home (#114).
    expect(standingIn(heldBy(logs, at, 'cal'), [deviceGroup(logs, 'A', at, 'ben')])).toEqual({
      kind: 'reads',
    });
  });

  it('offers no Take part before the coalition has formed', () => {
    const logs = new Logs();
    logs.group('A', R, ['ana'], 'Riverside');
    logs.reconcile('A', R + 3, 'ana', 'Riverside');
    logs.coalition(R + 10, ['Riverside', 'Oak St']);
    const ana = deviceGroup(logs, 'A', R + 11, 'ana');
    expect(standingIn(heldBy(logs, R + 11, 'cal'), [ana])).toEqual({ kind: 'reads' });
  });

  it('says joining while a join is planned or waits to send', () => {
    const logs = new Logs();
    const at = formed(logs);
    const ana = deviceGroup(logs, 'A', at, 'ana');
    expect(standingIn(heldBy(logs, at, 'cal', { joinAs: ana.groupId }), [ana])).toEqual({
      kind: 'joining',
    });
    const join = signEvent(testKeys('cal').secretKey, {
      type: 'join',
      group: logs.ids.coalition ?? '',
      ts: 0,
      body: { name: 'Cal', seat: 'x', proof: 'y' },
    });
    const waiting = heldBy(logs, at, 'cal', { outbox: [join.record, Uint8Array.of(1)] });
    expect(standingIn(waiting, [ana])).toEqual({ kind: 'joining' });
  });
});

describe('the coalition’s Document', () => {
  it('reads its sections by Document, and which of them has a motion open', () => {
    const logs = new Logs();
    const at = formed(logs);
    const genesis = logs.ids.coalition ?? '';
    const before = heldBy(logs, at, 'kim').state;
    expect(documentAtoms(before, genesis).map((a) => a.text)).toEqual([
      ...COALITION_STATEMENT.atoms,
    ]);
    expect(documentAtoms(before, 'another')).toEqual([]);
    expect(sectionIsOpen(before, `${genesis}.0`)).toBe(false);

    logs.motion(at, 'kim');
    expect(sectionIsOpen(heldBy(logs, at + 1, 'kim').state, `${genesis}.0`)).toBe(true);
  });
});

describe('a coalition’s home when a member is a coalition (#122)', () => {
  it('marks the member coalition, and opens a motion in a group beneath it on this device', () => {
    const logs = new NestedLogs();
    const motion = threeLevels(logs);
    const now = R + 100;
    const entry = (log: string, who: string) =>
      ({
        kind: 'coalition',
        groupId: deriveCoalitionEntryId(fromBase64url(testSecret(log))),
        me: { author: authorOf(who), name: who },
        outbox: [],
        log: logs.logs[log] ?? [],
        relayNow: now,
      }) as unknown as Group;
    const [c, d] = foldCoalitions([entry('C', 'cal'), entry('D', 'nobody')]);
    if (c === undefined || d === undefined) throw new Error('Expected C and D.');
    const groups: DeviceGroup[] = [
      deviceGroup(logs, 'A', now, 'ana'),
      {
        groupId: c.entry.groupId,
        me: authorOf('cal'),
        state: c.state,
        leaving: false,
        archived: false,
        kind: 'coalition',
      },
    ];
    const view = coalitionHome(d, groups);
    expect(view?.members).toEqual([
      { name: 'C', mine: true, coalition: true },
      { name: 'E', mine: false, coalition: false },
    ]);
    // Its motion opens as the vote of group A, beneath Eastside Housing, never of the coalition.
    expect(view?.open.find((item) => item.id === motion)?.groupId).toBe(logs.ids.A);
    // Cal takes part in Eastside Housing, so may take part in Metro Renters through its seat.
    expect(standingIn(d, groups)).toEqual({ kind: 'take-part', groupId: c.entry.groupId });
  });
});
