# Implementation and rollout

1. Extract the stand form, offline storage, scanner, setup QR, team summaries, schema editor and exports from Kapok commit 1e11774. Preserve the wire format and existing IDs.
2. Give Monstera its own atomic store and loopback API. Add an explicit import for old data, a cached event schedule and a retryable handoff for fix tickets.
3. Move the static scout build and service worker here. Add the split-leaf mark and matching dashboard artwork through the shared UI package. Leave an upgrade path at Kapok’s old URLs.
4. Test a mixed scan twice, restart both services, compare migrated records, load the phone offline, and verify a queued fix reaches the pit once. Check clean builds and responsive layouts.
5. Before an event, back up the old data, check the counts after import, and rehearse with spare phones on the venue network. Keep the previous build available until pending phone records are accounted for.

Future work includes pit interviews, pick lists and more detailed strategy analysis. Keep those independent of the recorder.
