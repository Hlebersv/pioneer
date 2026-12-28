# Working on Pioneer

Pioneer lets a user follow a swarm from one browser tab while Pi runs locally or on a remote host. Keep the terminal usable without the dashboard.

## Where to edit

- `src/bridge/` connects to interactive Pi. Keep one writer per session.
- `src/workspace/` owns sessions, Fleet, Team and research routing. `src/board/` reads run events and artifact previews.
- `web/` contains the shared browser UI. Use TypeScript, DOM APIs and English UI text. Keep the inspector to Thoughts, Runs (Code) and Artifacts.
- `skills/pioneer-*/SKILL.md` ships to users. These are not development instructions. Register new specialists in `src/workspace/research.ts` and test both explicit and automatic selection.

## Invariants

- Standard mode must not inject research guidance. Research mode may suggest a skill but cannot approve, launch or retry work on its own.
- Keep the server on loopback. Scope requests to the authorized session; recheck it after asynchronous work. A display receipt is not a permission decision.
- Never trust paths from the browser, agent messages or output logs. Serve only host-validated artifacts. Keep secrets, private reasoning and raw sessions out of tests and screenshots.

## Verification

Run `npm ci --ignore-scripts` on a clean checkout, then `npm run check`. Use `PIONEER_SMOKE=1 npm run check` with Pi installed to exercise offline startup, reload and Bridge behavior. Use synthetic data, not paid model calls.

After UI edits, include the regenerated `dist/web.js`. Do not edit the bundle by hand. Keep editor builds, VSIX files and local archives out of Git. Update the guide when behavior changes.
