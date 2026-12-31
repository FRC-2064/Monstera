# Implementation and rollout

1. Extract the stand form, offline storage, scanner, setup QR, team summaries, schema editor and exports from Kapok commit 1e11774. Preserve the wire format and existing IDs.
2. Give Monstera its own atomic store and loopback API. Add an explicit import for old data, a cached event schedule and a retryable handoff for fix tickets.
3. Move the static scout build and service worker here. Add the split-leaf mark and matching dashboard artwork through the shared UI package. Leave an upgrade path at Kapok’s old URLs.
4. Separate pit repair reporting and Kapok ticket delivery onto `/repairs` while keeping stand scouting on `/scout` and match analysis on `/`. Scope new phone transfers per queue while retaining atomic legacy mixed BRM1 ingestion, existing phone storage key compatibility and Kapok backup restoration.
5. Test match-only, repair-only and legacy mixed scans (including duplicates), restart both services, compare migrated records, load `/scout` and `/repairs` offline, and verify a queued repair reaches Kapok once after disconnect/retry. Check clean builds and responsive layouts in dark and light themes.
6. Before an event, back up the old data, check the counts after import, and rehearse with spare phones on the venue network. Keep the previous build available until pending phone records are accounted for.

Future work includes pit interviews, pick lists and more detailed strategy analysis. Keep those independent of the recorder and pit work orders.
