# February / Valentine event contract

## Confirmed requirements

- Gift acquisition and pickup must follow the existing Tree event's mechanics (user-confirmed).
- Letters also drop as combat-board finds, like gifts (user-confirmed).
- There are 20 unique gifts and 29 authored pilot-targeted letters.
- Three rewards are new combat trails (user-confirmed). The mockup shows thresholds of 10 gifts, 20 gifts and 5 letters; confirm those exact conditions during reward wiring, before treating them as final production rules.
- Dates and lifecycle are taken from `SEASONAL_EVENT_2027_INTEGRATION_PLAN.md`, which the user directed us to find in Git: pack available from 2027-02-01 00:00 UTC; gameplay starts 2027-02-07 00:00 UTC; active story week 7–13 Feb; standing display continues from 14 Feb; voluntary completion from 21 Feb; global close 2027-03-02 00:00 UTC. After global close, pending board loot is uncollectible and confirmed progress is retained.
- Production release flag remains false until explicit approval.

## Existing runtime implementation (cherry-picked and still to audit)

- Stable profile progress key `raid:valentine:v1`, profile-cloud merge and UTC calendar rules.
- First discovery is the seashell music box; after the intro/display sequence, unique gifts drop/pick up using the Tree-event cadence; after completing 20 gifts, eligible cards drop as board finds, respecting pilot unlocks.
- Pack `v1` is immutable/lazy-loaded and checked with manifest hashes; assets include 20 gifts, 29 cards/reactions, music and scenery.
- Existing implementation includes garage panel and letter radio; production remains off.

## Still unresolved / do not invent

- Three Valentine trail reward IDs/art/palette registration and final claim conditions. Mockup draft IDs are not automatically production-approved; confirm exact thresholds (10/20 gifts and 5 cards) while implementing.
- Repair dialogue at 3/6/9/12/15/18 gifts and the final event title. The Git plan says these need owner approval; old rejected lines/titles must not return.
- Visual validation of the production event in phone-size browser and Android WebView.

## Guardrails

- Keep the removed lighting/eight-zones/tasks system and decoration layer out.
- Do not change New Year tree behavior, fortune drops, unrelated saved progress or the combat screen.
- Do not publish the pack or enable the production flag before explicit user approval.
