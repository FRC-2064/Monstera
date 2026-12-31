# Monstera

Monstera is Team 2064’s scouting app. **Stand scout** (`/scout`) saves match observations offline on a phone, while **Analysis** (`/`) compares teams, manages the form schema and exports CSV or JSON. Pit repair reporting and Kapok delivery live separately on **Repairs** (`/repairs`) so normal scouting stays focused on matches. [Kapok](https://github.com/FRC-2064/Kapok) owns pit work orders, footage and pit operations. Both apps work independently.

## Run the scouting laptop

Install Go 1.26 and Node.js 22 or newer with npm. From this directory run

```sh
npm ci --prefix web
make build
./monstera
```

Open [Analysis](http://127.0.0.1:5808/), [Stand scout](http://127.0.0.1:5808/scout) or [Repairs](http://127.0.0.1:5808/repairs). The binary includes the UI, fonts and QR tools. By default it listens on loopback and stores data in `monstera/monstera.json` under the operating system’s user configuration directory. Use `-data` to select a separate file for each event. Run only one writer per file.

### Move an existing event from Kapok

Stop the old collector, back up your data and choose a new output filename. You can use either the old scouting JSON export or the pit state file. For example, on Linux or macOS run

```sh
./monstera -import "$HOME/Bromeliad/.bromeliad-pit-state.json" -data "$HOME/Monstera/regional.json"
./monstera -data "$HOME/Monstera/regional.json"
```

Import copies the form and scouting entries, prints a count and exits. It refuses to overwrite an existing destination. Check the count and team summaries before switching over. Original issues stay in Kapok. Keep both backups if rolling back. New scouting entries live only in Monstera.

Phones keep their old records when the app is served from the same origin, including scheme and port. If you change origins, open the old Kapok address at `/scout` in the original browser and choose **Download phone data**. In Monstera open **Stand scout → Setup → Restore phone data from Kapok** and select the file. Records merge by ID: matches appear in **Stand scout** and any previously queued repairs appear in **Repairs** with a count badge in navigation. Keep the original until you verify both queues.

## At an event

1. Choose **Form schema** on **Analysis** to set up the season’s fields and point weights. The starter form is generic. Estimated scores depend on those weights.
2. If Kapok has an event schedule, select **Load Kapok schedule**. Monstera saves a copy. A failed refresh leaves it intact. Choose **Setup QR** and let each phone scan all frames from **Stand scout → Setup → Scan setup QR**.
3. Log matches on each phone in **Stand scout**. With no network, choose **Transfer** on the phone and **Scan QR** on **Analysis**. Use a USB barcode scanner or webcam. Wait for confirmation before marking the matches sent. Rescanning the same IDs is safe.
4. Report robot problems separately on **Repairs** (`/repairs`). On phones, switch between **Report** and **Transfer** (or switch between **Stand scout** and **Repairs** without losing an unsaved draft), expand queued rows to review details or delete safely, and transfer repairs via QR or LAN upload to **Repairs** on the laptop. Use **Send to Kapok** on **Repairs** to deliver queued tickets. Legacy mixed BRM1 QR transfers containing both matches and repairs are still accepted by either scanner without data loss or duplicate tickets. If Kapok is offline, retry after reconnecting. The laptop queue survives restarts, and match observations never leave Monstera for Kapok.
5. Export CSV for spreadsheets or JSON for the scouting form and records. Back up the entire data file with the service stopped to retain the schedule and pending tickets as well.

Monstera contacts Kapok at `http://127.0.0.1:5806` by default. Use `-kapok http://pit-pc.local:5806` for a different host or `-kapok ""` to disable exchange. Set `-listen :5808` only on a trusted LAN. Anyone with access can read records and modify the form or entries. Use the static app for public hosting.

## Standalone phone installation

Run `npm run build:pwa --prefix web` after installing dependencies. Serve `web/dist-pwa` over HTTPS with a fallback to `index.html` for `/scout` and `/repairs`. The [hosting configuration](web/vercel.json) uses `web` as the project root. Open the app online once, add it to the home screen and test reloading both `/scout` and `/repairs` in airplane mode before the first match. This installation uses local storage and QR exchange. It has no remote database. Clearing site data erases local records.

## Development

Run `make check` for frontend checks, both builds, Go vet and race tests. The tests use temporary data and simulated Kapok endpoints. See the [specification](docs/SPEC.md), [rollout plan](docs/PLAN.md) and [agent guide](AGENTS.md). Extracted from [Kapok at 1e11774](https://github.com/FRC-2064/Kapok/tree/1e11774).
