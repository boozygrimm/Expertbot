# February event mockup — tree-structure parity plan

Scope: `design/mockups/february/scene.html` only, plus this handoff/plan. This is a mockup; do not integrate it into application code. The tree event is the structural/style source of truth. February-specific scene art, gifts, names, music, and lighting/task data remain February-specific. Do not add a third tab or invent components.

## Canonical references to compare against

- Modal shell and tabs: `miniapp_preview/raid_magitech.html` (`#seasonal-modal`, `.seasonal-card`, `.seasonal-header`, `#seasonal-tabs`, `.seasonal-body`).
- Tree tab composition/interactions: `miniapp_preview/src/seasonal_event.js`, `renderSeasonalTreeModal()` and `renderTreeViewerTab()`.
- Tree styles and banner controls: `miniapp_preview/raid_magitech.css` (`.seasonal-*`, `.tree-*`, `.gsb-*`).
- February event behavior/content source (for February-specific conditions only): `miniapp_preview/src/valentine_event.js` and `miniapp_preview/holiday_foundation/valentine_lights.mjs`.

## Ordered implementation checklist

### 1. Event entry/banner controls
- [x] Keep the existing tree-kit `garage-seasonal-banner` / `gsb-btn` hierarchy and its event-open button; opening it shows the event dialog.
- [x] Keep the separate music button as a real toggle with `aria-pressed`, visible active state, and the existing February music asset.
- [x] Do not add a new banner action or change the tree-kit layout.

### 2. Modal shell, in the same DOM order as the tree
- [x] Dialog wrapper: `role="dialog"`, `aria-modal="true"`, labelled by the title, initially hidden.
- [x] Inner event card; shared seasonal header; event title; shared close button with accessible label.
- [x] Tablist immediately after the header; content panels after the tablist, inside the event body.
- [x] Keep backdrop click and Escape close behavior; closing returns focus to the opener. Preserve visible focus styles and keyboard tab navigation.

### 3. Tabs — exactly two, no extras
- [x] First tab: `🎁 Витрина`; second tab: `📋 Задания`. No «Находки» tab/button/panel and no other tab.
- [x] Use the tree tab pattern: two equal `.seasonal-tab`-style buttons, correct `role="tab"`, `aria-controls`, `aria-selected`, active class, and matching `role="tabpanel"`/`aria-labelledby` relationships.
- [x] Tab activation updates selected/active state and shows exactly the corresponding panel; support left/right and Home/End keyboard navigation (matching the February event keyboard pattern).
- [x] The tree's yellow notification is specifically `.gsb-dot.inline`, shown only when a reward is claimable (`hasClaimableSeasonalReward`). February lighting auto-activates and has no claim/collect-reward step, so do **not** invent a dot/state for it. If February later gets a real claimable reward, port the same conditional markup and class verbatim.

### 4. «Витрина» panel — tree viewer order and kit
- [x] Whole February hangar scene (existing artwork; no crop, no gift frames) as the viewer scene.
- [x] Shared `tree-viewer-info` ordering: progress/count + status; clickable eight-zone light strip; selected-item inspection card or tap hint; location collection box; short intro note.
- [x] Collection stays on this panel as «Коллекция по локациям»; use the tree's region-row/art-pill pattern and the game's exact location labels. Do not create a separate findings control.
- [x] Gift hotspots, collection art pills, and light strip each have a defined click result. The strip routes to «Задания».
- [x] Do not bring back rejected decor (hearts, bows, candles, soffits, beams, switch) or gift frames.

### 5. «Задания» panel — tree quest-card kit
- [x] Shared quest heading/count/hint wrapper, then a vertical list of `seasonal-quest-card` rows in the same DOM order and visual anatomy as tree quest cards.
- [x] Each row: icon/tag + title + progress count; description; progress bar; status/footer. Keep only the eight canonical February lighting conditions and February's exact task copy/state calculation from the source files.
- [x] No separate custom card pattern, extra controls, or invented completion/reward CTA.

### 6. Button-by-button interaction audit
- [x] Event banner button → opens modal and focuses an appropriate control.
- [x] Music button → toggles playback and synchronizes `aria-pressed`/active styling.
- [x] Close button, backdrop, Escape → close; restore focus to opener.
- [x] Both tabs → correct panel and ARIA state; keyboard navigation works.
- [x] Gift hotspots and owned art pills → select the same gift and update inspection; locked pills are not buttons.
- [x] Light strip → selects «Задания».
- [x] Task cards/progress are informational, not fake buttons.
- [x] Check there are no orphan buttons, dead controls, duplicate collection entry points, or unlabelled interactive elements.

### 7. Finish gate (no tests unless the user explicitly authorizes them)
- [x] Review the tree source and February mockup side-by-side against every item above; fix discrepancies before saying parity is complete.
- [x] Static-only checks: HTML structure/IDs and button targets, inline JavaScript syntax, two-tab/two-panel counts, no forbidden decor/extra findings tab, and current preview serves the saved file. Do not run the project test suite.
- [ ] Update this checklist with completion notes, commit and push the finished mockup on the current session branch. Keep February release/integration code untouched.

## Execution log

- Plan recorded and pushed first in `0182ae8`; the mockup changes below follow the checklist in order.
- Implemented tree shell/tab order, two-tab ARIA/keyboard behavior, scene→info composition, tree task section/card kit, button routes, and static parity checks. No tests or main-code changes.
