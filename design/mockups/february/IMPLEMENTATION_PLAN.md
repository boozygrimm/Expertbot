# February / Valentine event — current implementation plan

**Status update (2026-12-24):** historical checklist from branch `arena/3cfd28da-expertbot`; "production release remains disabled" below is superseded — the source flag is on (`VALENTINE_RELEASE_ENABLED = true`, 2026-12-11) and the UTC calendar keeps the event inert outside its annual window. `SEASONAL_EVENT_2027_INTEGRATION_PLAN.md` remains the calendar/lifecycle record for the first cycle; current postseason rules are in `SEASONAL_EVENT_PLAYBOOK.md` §§19.13–19.15 and §23.

## Confirmed event rules

- The user confirmed that gift drops/pickups should work like the existing Tree event.
- The user confirmed that letters drop into combat as collectible finds, like gifts.
- Three rewards are new combat trails.
- The existing event plan defines all dates in UTC: pack fetch window begins **1 Feb 2027 00:00 UTC**, event gameplay begins **7 Feb 00:00 UTC**, standing showcase continues from **14 Feb**, optional personal completion from **21 Feb**, and global close **2 Mar 2027 00:00 UTC**. User directed us to use that Git plan.
- Existing plan says not to restore the removed lighting/zones/tasks or decoration layer. It also says no invented repair details/title and that the story beats/title need owner approval.
- Event implementation is in the game: the garage showcase follows this mockup, the pack `v1` sits under `miniapp_preview/content/holidays/valentine/v1/`, and `VALENTINE_RELEASE_ENABLED` is on in the sources while the UTC window (1 Feb – 2 Mar 2027) keeps it inert. Publishing the pack, deploying and releasing remain the owner's decision.

## Work status

### A. Preparation and content
- [x] Documented this phased plan in Git before implementation.
- [x] Audited the production seasonal engine, profile storage/sync, cosmetics registry and build/test commands.
- [x] Located and reviewed `SEASONAL_EVENT_2027_INTEGRATION_PLAN.md` from commit `745ab8a` in Git history. Its parent is the current branch's original base. Applied that already-reviewed implementation commit onto this branch (without switching branches).
- [x] Added the 29-letter catalog and Valentine event assets/pack under `miniapp_preview/content/holidays/valentine/v1/`.
- [x] Added UTC lifecycle, profile progression/cloud merge, lazy verified pack, board drops/pickups, garage radio and production-off gate from the recovered implementation.
- [x] Integrated the current mockup title and exact RU truck-dialogue milestones; packed the 7 optimized transparent truck states (37 assets total, 2.61 MB, under the 5 MiB loader cap).
- [x] Added three combat-trail cosmetic IDs from the user-approved motifs and thresholds (10 gifts, 20 gifts, 5 letters); thresholds unlock final-choice options, not separate claims.
- [x] Targeted checks: 8 Valentine unit tests, 2 Valentine API tests, pack hash/size verification, standalone build and `check_build.py` passed.

### B. Remaining runtime integration
- [x] Register the three trail rewards and persistent choice in profile/cloud progress; selecting one unlocks only that trail, while other unlocked options remain archive-view-only.
- [x] Connect the truck image/dialogue milestones exactly as the current mockup: total gifts 1/4/7/10/13/16/19, including the music box as gift one.
- [x] Use the current mockup title verbatim: «Любовь, почта и монстры».
- [x] Port the mockup's first Old Man and scouting dialogue verbatim in Russian, with English translations; keep letters and garage reactions separate.
- [x] Wire the final one-time trail choice: only one eligible trail can be selected, the selection is immutable and cloud-merged, and unselected eligible trails are view-only in the archive.
- [x] In headless Chromium at 390×844, visually reviewed the completed-event panel and exercised final-choice button→profile save→cosmetic unlock→reload; verified one selected button, two archive-only options and no horizontal overflow.
- [x] In headless Chromium at 390×844, selected a trail, reloaded, opened the Wardrobe «Дуга и след» tab, confirmed only the selected trail appears as unlocked, then equipped it and verified `equipped.trail` persistence.
- [ ] Repeat visual/focus checks in Android WebView; the available Chromium run is not an Android WebView test.
- [x] Added full profile-level progression coverage: artifact → dialogue → display → unique gift pickup → 20/20 → letters; duplicate pickups/cards do not double-count, saved state survives reload, and letters are blocked until the 20-gift set is complete.
- [x] Exercised concurrent first cloud syncs with different one-time trail choices: one choice remains immutable while independent gifts, letters and archive-eligible trails are unioned on client and server.
- [x] Re-ran UTC boundary/cutoff tests; board runtime rejects new drops and pickup at the global cutoff.
- [x] End-to-end combat runtime test now drives a special kill through `collectIndices`/`registerSkullEnd`, verifies the event loot occupies the freed board slot, claims it through `claimOrnament`, rejects duplicate credit, and leaves pending loot inert at the global cutoff.
- [ ] Audit Valentine profile behavior during guest migration and old-client payload compatibility.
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
