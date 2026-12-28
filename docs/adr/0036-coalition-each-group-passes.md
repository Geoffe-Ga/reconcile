# ADR-0036: Coalition Decisions Pass Group by Group

- **Status:** Accepted
- **Date:** 2026-11-07
- **Decided via:** `/decide` sheet `2026-11-07-reconcile-remaining`, decision `coalition-voting`
- **Builds on:** [ADR-0009](0009-per-group-identities.md), [ADR-0010](0010-open-ballots-with-exit.md)

## Decision

- Every member group votes on a coalition motion **inside the group, under its own consent floor** (ADR-0002).
- **Only a signed pass or fail result crosses group lines.** No individual ballot, voter identity, or score leaves a group.
- **Threshold (assumption, from the sheet's lean):** coalitions of up to 4 groups need every group to pass. Coalitions of 5 or more need two-thirds of their groups, so one group can't block forever. The threshold is a coalition rule, changed by a coalition motion.
- Forming a coalition (the reconcile vote) always needs every founding group to pass.

## Why

It's the only option that keeps every ballot in its group and protects small groups from being outvoted by large ones. Protecting small groups is the reason to reconcile at all.

## Consequences

- This settles "secret ballots for coalition-wide votes": there are no coalition-wide individual ballots.
- A group that is repeatedly outvoted under the two-thirds rule can leave the coalition. Split petitions follow ADR-0015.
- New log event for Phase 2: a signed `group-result`, which a coalition's log accepts from each member group.

## Amendment (2026-11-14, #250, #387): A Pass Is Final When Every Group's Vote Has Closed, and Each Level Stops a Day Before the One Above

- **Decided by:** the founder, 2026-11-14 (sheet `2026-11-14-coalition-horizons`), and the reminder's scope on 2026-11-19, recorded in #539.
- **Settles:** #250 (finality and formation) and #387 (staggered horizons).

### Context

#100 made a coalition's pass final at its deadline plus 7 days, so that a `pass` forged early by anyone holding a group's seat secret is replaced by the group's real result before it counts. It also gave a coalition 21 days from its genesis to form (`formsBy`). #122 nested coalitions with the same horizon at every level, so a lower coalition's pass had to cross as soon as it was certain, and #375 found that a contest after that left the level above depending on when the lower coalition's devices synced. #375's fix, a withdrawn pass that crosses as a fail, made the level above fail-safe but still timing-dependent: a lower coalition that recovered to a pass after its fail had crossed was still counted as failing.

### Decision

1. **The gap `g` is 1 day** (`HORIZON_STEP_MINUTES` = 1,440, replacing `RESULT_GRACE_MINUTES`' 10,080). For a motion with deadline `D`, results count in a level-`k` coalition while their receipt is before `D + k·g` (`horizonOf`, `motionHorizon` in `client/src/engine/coalition.ts`). A group's horizon, at level 0, is its deadline. A motion keeps the level its coalition had when it opened there, so an admission that raises the coalition's level never moves an open motion's horizon.
2. **A pass is final at its horizon; a fail is final at once.** A coalition of groups is final a day after its deadline, and three nested levels three days after. Everything that waited a week now waits for the horizon: the coalition's text changing, its Dispatches, an admission taking its seat, and #323's promotions (`advancePromotions`; `groupRising` and `coalitionRising`, passed once final and owed up until a day past the horizon; `promotionsOwed`; and a carried score's last decision in `store/carry.ts`).
3. **Only final outcomes cross up a level** (#387, option B). A coalition reports a motion, a promotion record or the genesis above only once its own outcome there is final, as a group does. #375's withdrawn-pass rule is deleted: a coalition never crosses a pass that isn't final, so there is none to withdraw. A pass for its seat forged by a holder of its seat secret is answered by its own final result, as for a group's seat.
4. **Formation is final once every founding vote must have closed:** `formsFinal = genesis + 14 days + level·g`, replacing `formsBy`. Until then a founding seat's fail declines the coalition, even after it formed.
5. **Close-out:** a coalition still forming at `formsFinal` is declined for every founding group, and relay time stops there. That closes the path where a seat-secret holder forms a coalition with a forged late pass for a group whose own result never crossed.
6. **Reminder:** a member who hasn't scored an open reconcile or coalition vote is reminded 3 days before it closes: "If you don't vote by <date>, you won't be counted." Reconcile and coalition votes only, not every Proposal. The push is a nudge like the vote's other two, at the same shift (#284's group offset for a coalition motion), and carries nothing (ADR-0012): the words show only in the app, on the device of a member who hasn't scored it.
7. **Screens:** "Currently not passing" shows on the group's own line of a forming coalition's row, only while its reconcile vote is open, someone has scored it, and its live outcome is not a pass, and never for another group (#546). The 2026-11-21 amendment below (#550) narrows it to a vote at quorum and adds "Not enough votes yet" short of quorum. Once another founding group's fail declines a coalition, a group's still-open reconcile ballot is replaced by "<group> didn't pass this, so the coalition won't form."

### Why

- A week's wait was the price of one defence: a forged early pass is harmless as long as the group's own result crosses before results stop counting. A day keeps that defence for any group one of whose participants opens Reconcile within a day of its vote closing, and the deadline's nudge (#284) prompts them to.
- **Order and timing independence, by induction on levels.** A level's outcome at its horizon depends only on its seats' results, each seat counted once, a fail winning (`seatResult`), so their order doesn't matter. Each seat's result is final when it crosses. A coalition is always one level above every seat it holds, so any crossing in `[horizon(seat), horizon(above))` lands while results still count above. So every level's final outcome is a function of the groups' final outcomes alone, whenever each device syncs. #375's counterexample (five seats, four early passes, then a contest) can no longer cross anything early.

### Options weighed

- **#250 §1, finality:** (A) keep 7 days after the deadline; (B) the group's own vote window plus a short gap, **chosen** with `g` = 1 day; (C) each group's pass cites its Proposal and close time, which needs a proof the coalition can check without reading the group.
- **#250 §2, formation:** keep the 21-day `formsBy`, or none at all; **chosen:** final at `formsFinal`, with the close-out at that minute.
- **#387:** (A) a withdrawn pass crosses as a fail (built in #375, now retired), or (B) staggered horizons, **chosen**.

### Consequences

- A coalition change lands a day after its deadline instead of a week, and up to three days for three levels.
- A group none of whose coalition participants opens Reconcile within a day of its vote closing counts as not passing (fail-safe). For a coalition of coalitions, its participants must cross within a day of its own horizon.
- A coalition that hasn't formed 14 days plus a day per level after its genesis is declined; its groups can reconcile again with a new card.
- Pinned by `vectors/nested-horizons.json` (each level's horizon, #375's five-seat case, its recovery, a forged early pass, and `formsFinal`'s close-out at level 2), the re-timed `coalition-*`, `nested-*`, `promote-*` and `follow-dispatch` vectors, and the fast-check property that every level of three decides the same whatever the order and timing of results, at any seat count.
- ADR-0057's "deadline + 10,080 minutes during which results count" now reads as the horizon.

### Privacy

Nothing new leaves a group's log or reaches the relay. A motion's level and `formsFinal` are folded state, not records, and a withdrawal is derived from the log every device folds, so it adds no event. The reminder is one more content-free nudge at a minute shifted as the vote's others are, from the devices that nudge it already, whether or not anyone has scored it, so its timing says nothing of who has voted. "Currently not passing" is read from the group's own ballots on its own members' devices. The coalition graph is no more enumerable than before.

## Amendment (2026-11-21, #549, #545's question 1): A Coalition Seated Above Keeps Its Level

- **Decided by:** the founder, 2026-11-21, answering #545's question 1: a coalition already seated in a coalition above it must refuse an admission that would raise its own level, and "We need to provide and communicate a clear route to fix it along with explaining why it's being refused."
- **Settles:** #549.

### Context

The 2026-11-14 amendment staggered horizons a day per level, and a coalition's seat above keeps the level its genesis or admit motion stated. `mayAdmit` still let a coalition admit a seat at or above its own level, so `admitSeat` raised it. Its later motions then took the horizon of the level above, so their results arrived there as results stopped counting, and counted as not passing. That failed safe, but the coalition silently stopped counting above, and nothing said why.

### Decision

1. **A coalition that sits above refuses a seat that would raise its level.** It sits above, or is on its way to a seat there, while one of its reconcile motions hasn't failed. A seat raises its level when its stated level is at or above the coalition's (`raisesLevel` in `client/src/engine/coalition.ts`). A group's seat never does, so a group is never refused.
2. **Checked at the open and at the final step.** `mayAdmit` ignores such an admit motion when it opens. One that opened before the coalition's motion above, and whose pass becomes final while the coalition sits there, is refused at its horizon (`seatOrRefuse` in `fold.ts`): it seats nobody, `refusedAdmits` records it, and it reads as a final fail, never as a pass that seats nobody.
3. **Said where the person tries, with the route.** Bring a card doesn't offer a coalition that the card's coalition would refuse, and says why and what to do instead: "<it> can ask into <the coalition above> directly instead: ask a group in <the coalition above> for its card." A refusal at the final step reads the same under the coalition asking in, on group home.

### Why

- A coalition counts above only while its level matches the seat it holds there. Refusing the admission keeps that true, where the old behaviour let it lapse silently.
- The route exists: a coalition at the refusing coalition's level asks into the coalition above as any coalition asks into a formed one, one level below it, within level 3, and raises nothing there.

### Consequences

- A coalition whose motion above failed sits nowhere above, so it may admit a seat at any level again.
- A coalition on its way to a seat above (its motion open) refuses too, so an admission can't change its level while its seat there is decided.
- Pinned by `vectors/nested-levels.json`'s `forgery-admit-raises-seated-level`, `admit-raises-seated-level-at-final` and `admit-raises-unseated-level`, and the fast-check property that no admission ever raises the level of a coalition seated above. No existing vector changed.

### Privacy

The refusal reads only the device's own coalition state: the refusing coalition's seats, its level and its own reconcile motions, whose name above is already readable in its log. Nothing new leaves a log or reaches the relay, and nothing about the coalition above is shown beyond the name the device already holds.

## Amendment (2026-11-21, #550, #545's questions 2, 3 and 5): What a Group's Own Vote Says While a Coalition Forms

- **Decided by:** the founder, 2026-11-21, answering #545's questions 2, 3 and 5 (question 4: a 3-day reconcile window still takes no reminder).
- **Settles:** #550, and folds in #546.

### Decision

1. **"Not enough votes yet" short of quorum.** On the group's own line of a forming coalition's row, while its reconcile vote is open and isn't a pass, the line reads " · Not enough votes yet" while no version is at quorum (a lapse if it ended now), from before anyone scores it, and " · Currently not passing" only once a version is at quorum and the count still isn't a pass. This replaces the 2026-11-14 amendment's "someone has scored it" condition in point 7.
2. **The reminder on group home.** In the reminder's window (point 6 above: the last 3 days of a reconcile or coalition vote, for an eligible member who hasn't scored it), the vote's card under Needs your vote adds "Vote to be counted" (the founder's words of 2026-12-28, #555, in place of the reminder's words without their date). Not while the member's ballot on it waits in the outbox.
3. **Starting again.** The close-out line adds "You can start it again.", a link to a new reconcile Proposal for whoever may start one in the group. Anyone else, and a coalition above, sees nothing more (the founder, 2026-12-28, #555): no one is told to start what they can't.

### Privacy

Each state reads only the device's own group's ballots, never another group's tally. "Not enough votes yet" shows from before anyone has scored, so it says nothing of who has voted. The group-home mark is worked out on the device from folded state and its outbox; nothing new goes to the relay or into a push.
