# February / Valentine event contract (working draft)

## Confirmed from the existing preview

- Event content currently contains 29 authored letters, each with a stable card ID, pilot target, monster author, Russian/English message, and Russian/English pilot reaction.
- The mockup illustrates gift milestones at 10 and 20 gifts and a Valentine-letter milestone at 5; three reward previews are shown. These are reference thresholds, **not yet wired or approved as production grant rules**.
- Gift inventory, truck stages, letter reading, reward claims, and progress in the HTML preview are simulated.
- The production data copy lives at `miniapp_preview/content/holidays/valentine/v1/cards.json`; the mockup copy remains alongside `scene.html` until its server/data contract is integrated.

## Not yet specified; do not infer

1. What gameplay action earns each of the 20 gifts, whether there is randomness/duplicate behavior, and whether progress is shared across runs.
2. Whether all 29 letters are delivered automatically, sequentially, randomly, by pilot, or through some other user-approved rule.
3. The identities/IDs and exact inventory behavior of the three event rewards; preview SVG motifs do not constitute approved reward content.
4. Event start/end dates, timezone, recurrence policy and what happens after expiry. The release gate must remain off until these are explicitly settled.
5. Whether missed rewards/content remain claimable after the live event ends.

## Data validation guarantees for catalog v1

- Exactly 29 entries, unique non-empty `id`s, all English/Russian content non-empty.
- Pilot identifiers are from the production pilot asset slug set.
- No executable markup is interpreted from catalog strings; rendering must use text nodes/escaping.
- Any future catalog revision requires an explicit schema version/migration decision.
