# February / Valentine event contract

> **Status update (2026-12-24):** historical mockup contract. The
> "production flag remains false" lines below are superseded —
> `VALENTINE_RELEASE_ENABLED = true` in `miniapp_preview/src/valentine_event.js`
> since 2026-12-11; the 2027 dates are the first cycle and repeat annually
> by `februaryDates(year)`. Current rules: `SEASONAL_EVENT_PLAYBOOK.md`
> §§19.13–19.15 and §23 (postseason souvenir window, strict trail archive).


## Confirmed requirements

- Gift acquisition and pickup must follow the existing Tree event's mechanics (user-confirmed).
- Letters also drop as combat-board finds, like gifts (user-confirmed).
- There are 20 unique gifts and 29 authored pilot-targeted letters.
- Three rewards are new combat trails (user-confirmed), unlocked at 10 gifts, 20 gifts and 5 letters. Thresholds make trails eligible for the final choice; after event completion, the player may select exactly one. Other unlocked trails remain viewable in the post-event archive but are not granted/equippable.
- Dates and lifecycle are taken from `SEASONAL_EVENT_2027_INTEGRATION_PLAN.md`, which the user directed us to find in Git: pack available from 2027-02-01 00:00 UTC; gameplay starts 2027-02-07 00:00 UTC; active story week 7–13 Feb; standing display continues from 14 Feb; voluntary completion from 21 Feb; global close 2027-03-02 00:00 UTC. After global close, pending board loot is uncollectible and confirmed progress is retained.
- Production release flag remains false until explicit approval.

## Existing runtime implementation (cherry-picked and still to audit)

- Stable profile progress key `raid:valentine:v1`, profile-cloud merge and UTC calendar rules.
- First discovery is the seashell music box; after the intro/display sequence, unique gifts drop/pick up using the Tree-event cadence; after completing 20 gifts, eligible cards drop as board finds, respecting pilot unlocks.
- Pack `v1` is immutable/lazy-loaded and checked with manifest hashes; assets include 20 gifts, 29 cards/reactions, music and scenery.
- Existing implementation includes garage panel and letter radio; production remains off.

## Still unresolved / do not invent

- Final-end story choice is implemented as one immutable selection from trails whose thresholds were met. Only the selected trail unlocks in cosmetics; the post-event archive exposes the other unlocked trails for viewing. Differing concurrent cloud choices do not replace the stored selection.
- The mockup's start/return/final story panels need full production-flow integration and accessibility/focus checks. Russian authored dialogue has been ported for the initial Old Man/scouting panels; the English copies are translations.
- Visual validation of the production event in phone-size browser and Android WebView.

## Guardrails

- Keep the removed lighting/eight-zones/tasks system and decoration layer out.
- Do not change New Year tree behavior, fortune drops, unrelated saved progress or the combat screen.
- Publishing the pack, deploying and releasing stay an explicit owner decision. The source flag is already on (2026-12-11) and the UTC calendar keeps the event inert outside 1 Feb – 2 Mar 2027.
