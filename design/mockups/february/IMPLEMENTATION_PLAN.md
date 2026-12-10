# February Event — implementation plan

**Goal:** turn `design/mockups/february/` from a standalone visual demo into an integrated, testable in-game event. The mockup is not the shipped feature. Preserve the existing game rules and the explicit decision to omit the old lighting/zones system and the decoration layer unless the user changes that decision.

## Current baseline

- `design/mockups/february/scene.html` is a standalone preview. Its gift slider, truck milestones, letter selection, and reward states are demo-only.
- The production mini-app has an existing seasonal-event engine in `miniapp_preview/src/seasonal_event.js`, persistent profile state, cosmetic unlock helpers, and integration tests. No February/Valentine release flag or integrated event entrypoint was found during initial inspection.
- The event must stay disabled until implementation, integration tests, and release review are complete. No production release toggle will be enabled as part of an intermediate step.

## Phases and acceptance criteria

### 0. Scope and safety baseline
- [x] Record this plan in Git before changing implementation.
- [x] Map the production seasonal modal (`seasonal_event.js`), persistent profile key/API (`raid:seasonal`), cosmetic inventory APIs, and mini-app test/build commands.
- [ ] Keep all work on the current branch; do not merge/open a PR or enable release.

### 1. Data and event contract
- [x] Identify a production catalog location and copy the 29-letter catalog under `miniapp_preview/content/holidays/valentine/v1/`; retain the mockup copy temporarily and add a parity/shape test.
- [x] Add `src/valentine_event.js` as a read-only catalog API (get card/by pilot); keep progression/release behavior deliberately out until the rules are confirmed. Bundle/API tests pass.
- [ ] Define stable event ID, date window/configuration, profile-save schema/version, gift milestones, letter-unlock rule, reward IDs and idempotent claim semantics. Preview shows thresholds 10/20 gifts and 5 letters, but exact grant/earn rules and dates remain product decisions.
- [ ] Add pure validation/tests for progression-state migration, malformed state, boundaries, repeat claims, and event disabled/out-of-window behavior after the contract is settled.
- **Exit:** written contract and tests pass; no UI integration yet.

### 2. Persistent event progression
- [ ] Implement event state through the existing profile persistence API (not an unrelated local-only mock state).
- [ ] Connect actual eligible in-game gift/event progress to the event, with idempotent updates and legacy-save migration.
- [ ] Make the post-truck milestone state derived from persistent progress; never grant progress from rendering or opening the modal.
- **Exit:** state survives reload and cannot be duplicated by repeated callbacks; tests cover replay and migration.

### 3. Player-facing integration
- [ ] Integrate a dedicated February panel into the existing seasonal modal without breaking the New Year/other seasonal flows.
- [ ] Build the rectangular letter card from the approved style, render the pilot/monster letters in a readable responsive layout, and keep pilot reactions separate.
- [ ] Show gifts, truck repair stages, unlocked letters, collection and three rewards from real state; remove demo slider and simulated claim controls.
- [ ] Add accessible labels, keyboard/touch behavior, empty/locked/complete states, and reduced-motion behavior.
- **Exit:** real mobile-browser render checked, no clipped text/layout, no JS/runtime/network errors.

### 4. Rewards, release controls, and integration
- [ ] Register the three event rewards in the actual cosmetic/item system and ensure claim is atomic/idempotent and visible in inventory/equipment UI.
- [ ] Add a single explicit release/config gate with start/end boundaries and a safe disabled default; verify outside-window and disabled behavior.
- [ ] Add integration coverage for combat/progress → persistence → UI → claim → inventory, including reload, repeated events, and unrelated seasonal flows.
- [ ] Run relevant mini-app tests/build plus the project suite; review changed files and generated bundles.
- **Exit:** all required checks pass, release remains disabled until the user explicitly approves launch.

### 5. Release-readiness handoff
- [ ] Update this plan and `HANDOFF.md` with actual implemented behavior, tests, remaining risks, and precise enablement steps.
- [ ] Perform final visual review at phone viewport and desktop; do not claim visual validation without viewing the rendered output.
- [ ] Ask for explicit launch approval before enabling the event.

## Decisions / constraints

- The current mockup is a source of visual/content reference, not production behavior.
- Do not reintroduce the removed eight-zone/lighting/task system or deleted decoration layer without explicit approval.
- Do not silently change existing seasonal drops, existing holiday content, user inventories, or the New Year event.
- Keep event disabled by default; no launch dates are invented. Date window must be confirmed/defined before release.
- Work is incremental: each phase gets focused tests and a status update; unresolved product decisions are recorded rather than guessed.
