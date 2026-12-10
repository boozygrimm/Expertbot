# February / Valentine event — current implementation plan

**Current branch:** `arena/3cfd28da-expertbot`. Keep working only here. Production release remains disabled. This checklist is the working status; `SEASONAL_EVENT_2027_INTEGRATION_PLAN.md` contains the authoritative event calendar, lifecycle, and approved narrative constraints recovered from the repository's Git history.

## Confirmed event rules

- The user confirmed that gift drops/pickups should work like the existing Tree event.
- The user confirmed that letters drop into combat as collectible finds, like gifts.
- Three rewards are new combat trails.
- The existing event plan defines all dates in UTC: pack fetch window begins **1 Feb 2027 00:00 UTC**, event gameplay begins **7 Feb 00:00 UTC**, standing showcase continues from **14 Feb**, optional personal completion from **21 Feb**, and global close **2 Mar 2027 00:00 UTC**. User directed us to use that Git plan.
- Existing plan says not to restore the removed lighting/zones/tasks or decoration layer. It also says no invented repair details/title and that the story beats/title need owner approval.
- Event implementation remains gated off in production (`VALENTINE_RELEASE_ENABLED = false`); do not publish, deploy, or enable without explicit approval.

## Work status

### A. Preparation and content
- [x] Documented this phased plan in Git before implementation.
- [x] Audited the production seasonal engine, profile storage/sync, cosmetics registry and build/test commands.
- [x] Located and reviewed `SEASONAL_EVENT_2027_INTEGRATION_PLAN.md` from commit `745ab8a` in Git history. Its parent is the current branch's original base. Applied that already-reviewed implementation commit onto this branch (without switching branches).
- [x] Added the 29-letter catalog and Valentine event assets/pack under `miniapp_preview/content/holidays/valentine/v1/`.
- [x] Added UTC lifecycle, profile progression/cloud merge, lazy verified pack, board drops/pickups, garage radio and production-off gate from the recovered implementation.
- [x] Targeted checks: 7 Valentine unit tests, 2 Valentine API tests, standalone build and `check_build.py` passed.

### B. Remaining runtime integration
- [ ] Finish implementing the three approved trail rewards in the cosmetic registry, inventory/equip UI and event claim flow. Preview thresholds are 10 gifts, 20 gifts and 5 letters; use only after confirming these match the selected reward plan. The earlier integration plan explicitly says not to blindly carry draft cosmetic IDs/balance into production.
- [ ] Connect truck repair milestones at 3/6/9/12/15/18 gifts. Exact repair dialogue has not been approved; do not write/integrate it until owner review.
- [ ] Integrate the already approved intro verbatim; keep letter content, garage reactions and truck narrative distinct.
- [ ] Keep final event title unresolved until approved; do not invent a title.
- [ ] Verify all release boundaries, drop/pickup flow, stored progress, cloud concurrency/guest migration and old-client compatibility with focused integration tests.
- [ ] Visually validate pack/gallery/long letter behavior in phone-size browser and Android WebView; do not claim visual completion until viewed.

### C. Release gate
- [ ] Confirm remaining product choices and finish checks.
- [ ] Publish the immutable pack only after explicit release approval.
- [ ] Keep the production release flag off until the user explicitly approves activation. Do not merge/open a PR or deploy as part of these implementation steps.

## Working notes

- Recovered integration source was commit `745ab8a` (historical branch, same base commit). Its scope includes backend profile merge and broad runtime/assets; it is now cherry-picked on this branch as commit `0000eb2` and remains subject to focused audit/tests here.
- `design/mockups/february/scene.html` is still a visual prototype; production runtime is in `miniapp_preview/src/valentine_event.js` and `miniapp_preview/holiday_foundation/valentine.mjs`.
- Do not change unrelated New Year drops/fortune cookies or event behavior. Keep unclaimed board loot inert at global close and preserve already collected progress.
- The plan in Git history notes a potential CAS/real-Mongo audit and competing guest-transfer/profile writes; mockmong tests do not prove production Mongo concurrency safety.
