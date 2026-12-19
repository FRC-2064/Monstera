# Monstera contributor guide

Start with docs/SPEC.md and docs/PLAN.md. Monstera owns scouting. Keep the phone form usable offline without a laptop. Keep the Go service independently buildable without sibling checkouts. Keep pit tasks in Kapok and the recorder in Bromeliad. Never access real event records, credentials or a robot in tests. Use temporary folders and loopback fixtures.

Keep the BRM1 frame format, stable record IDs and the existing phone storage key readable. Validate a batch before accepting it. Acknowledge only durable writes. Retry queued fix tickets by ID. Never edit the original Kapok state during import or send match observations to the pit issue API.

Before creating or editing UI, read web/node_modules/@frc2064/ui/AGENTS.md and DESIGN.md and follow them. Use Svelte 5 and the shared monstera landscape pair. Bundle fonts locally. Check both themes at 390px and 1280px.

Install dependencies with npm ci --prefix web. Run make check before committing. This builds the embedded UI and static PWA, checks Svelte types and runs Go vet and race tests. Check the offline phone path, setup QR, duplicate import and disconnected Kapok behavior when changing transfers.
