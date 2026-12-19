# Scouting ownership and data exchange

Monstera runs on a strategy laptop. The Go service listens on 127.0.0.1:5808 by default. Users can opt into a trusted LAN. It owns the active form, match observations, team summaries, exports and setup QR. The static build opens the stand form and keeps records on the device. Both builds must work without internet during an event.

The phone keeps its existing local storage key and BRM1 QR framing. A single transfer may include matches and mechanical issues. The receiver validates and saves the entire batch before acknowledging it. Stable IDs make repeated scans harmless. On phone storage failure keep the draft visible and report the error.

Monstera can read the schedule from Kapok's event API. Save a local copy for the setup QR. Keep the previous schedule on connection failure. Queue fixes durably and send them to Kapok only on request. Retain pending fixes until Kapok confirms all IDs as new or duplicate. Kapok keeps its issue list and its own event and recording controls. Neither service requires the other to start.

Copy previous scouting data from a Kapok state file or scouting JSON export into a new Monstera file. Ignore batteries, settings, existing pit issues and credentials. Preserve the original file for rollback. Never change active scouting data on a failed import.
