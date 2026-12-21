# Lead CRM

Lead CRM helps users discover businesses, organise contacts, prioritise follow-ups and track outreach results in one workspace. Its mobile companion lets users review contacts and queue edits when the desktop is temporarily offline. The original dashboard runs locally with a fresh SQLite database and requires no sign-in.

![Lead CRM overview populated with fictional contacts and estimated pipeline value](docs/desktop-demo.png)

[Try a fictional example](#try-a-fictional-example) · [Quick start](#quick-start) · [Mobile companion](#use-the-mobile-companion)

## From business discovery to follow-up

### Find leads worth reviewing

Choose a business category and area in Scraper, review the results and save promising contacts individually. Try the built-in fictional source without calling an external provider, or connect a compatible public OpenStreetMap provider for live discovery.

![Business discovery results showing contact cards before saving](docs/scraper-demo.png)

### Manage a pipeline, not just a contact list

The Leads workspace groups contacts by status and provides a place to record notes, deal values and activities. The overview ranks follow-ups using saved contact attributes and timing, and the analytics view compares outcomes across score ranges and stages. Estimates and actual recorded deal amounts stay separate.

### Continue from your phone

![Mobile companion showing the same fictional contacts](docs/companion-demo.png)

The companion presents the desktop contacts in a phone-friendly interface. Open it while connected to cache contacts, queue status, follow-up and note edits while offline, then refresh when reconnected. Conflicting edits stay available for review. An Android phone can connect over USB to the local desktop server; no public hosting is required.

### Feature overview

| Area | What it does |
| --- | --- |
| Overview | Shows estimated pipeline value, lead counts, ranked follow-ups, activity and recorded deal amounts. |
| Leads | Switch between grid and list views, filter contacts, edit profiles, record deals and log activity. |
| Scraper | Searches for businesses by category and area, with a preview before any contact is saved. |
| Analytics | Compares lead outcomes across score ranges and pipeline stages. |
| Companion | Provides a phone-friendly view of contacts, with offline edits and later synchronisation. |

Set an estimated deal value per active outreach lead to calculate **Pipeline Value**. Mark a contact **Won** and enter actual upfront and monthly amounts with the close date to populate **Cash Tracker**. Estimates and recorded deal amounts are tracked separately. If you merge duplicate contacts, both activity histories move into the retained record.

## Quick start

1. Install [Node.js](https://nodejs.org/en/download) version 22.13 or newer.
2. On GitHub, click **Code → Download ZIP**. Extract the ZIP file to a folder on your computer.
3. Open the folder containing `package.json`. On Windows, click the File Explorer address bar, type `powershell` and press Enter to open a terminal in that folder. On macOS or Linux, open a terminal and navigate to the project folder.
4. Check your Node.js version and start the app:

   ```sh
   node --version
   npm start
   ```

   If Windows PowerShell blocks `npm`, run `npm.cmd start` instead. No additional npm packages need to be installed.

5. Keep the terminal open and visit [http://127.0.0.1:3040](http://127.0.0.1:3040) in your browser. The dashboard starts with an empty workspace. Press Ctrl+C in the terminal when you want to stop the server.

## Try a fictional example

You can explore the app without business credentials, external services or real contact information.

1. Open **Scraper** in the bottom navigation. Choose **Cafes**, enter `Sample District` as the area, and select **Fictional demo** as the source. Click **Start Scraping**.
2. Choose **Review contact** on one of the results, then click **Save contact** to add it to your workspace.
3. Select **Leads** and open the saved contact. Click **Edit** to change its details, enter a follow-up date and save the contact. Record a note, call, email or meeting in its activity history.
4. Open **Home** to see follow-ups and the pipeline overview. Select **Stats** to explore the outcomes of your outreach.

For a faster walkthrough, start with an empty workspace, open the gear icon and select **Load demo contacts** to populate the dashboard with fictional examples.

## Optional live business discovery

To search real public OpenStreetMap business listings, configure an Overpass API provider whose terms allow your use. The example uses the [dresel.systems Asia instance](https://wiki.openstreetmap.org/wiki/Overpass_API#Instances_with_data_only_for_a_specific_region).

1. Stop the server using Ctrl+C. In the project terminal, set the provider and restart.

   Windows (PowerShell):

   ```powershell
   $env:LEAD_CRM_OVERPASS_URL = "https://ovp.dresel.systems/api-as/interpreter"
   npm start
   ```

   macOS or Linux:

   ```sh
   export LEAD_CRM_OVERPASS_URL=https://ovp.dresel.systems/api-as/interpreter
   npm start
   ```

2. Refresh the dashboard and open **Scraper**. Select **OpenStreetMap** as the source. Try **Cafes** in **Kuala Lumpur** for the Asia provider.
3. Click **Start Scraping**, review the results and save only the contacts you need.

The request sends the category and city or town to the configured provider. Use the administrative area name recorded by OpenStreetMap and follow the provider's usage terms. Availability varies by region and category. Live records may include names, addresses, phone numbers, websites, public business emails and opening hours. Ratings and review counts are generally unavailable from OpenStreetMap. You can enter them manually where known, or use the fictional demo to explore these fields. [Map data attribution and licence](https://www.openstreetmap.org/copyright).

## Use the mobile companion

Open [http://127.0.0.1:3040/companion/](http://127.0.0.1:3040/companion/) in your computer browser to try the companion with the same contacts. For an Android phone, follow the [USB setup guide](companion/README.md) to connect the phone to the local server. The server listens only on the computer's loopback address (`127.0.0.1`).

Open the companion while connected before working offline. You can then view cached contacts and queue status, follow-up date and note edits. Reconnect and select **Refresh** to sync the changes. If the desktop changed the same fields first, the companion retains the queued edit for review. Activity logging requires a connection. Cached contacts and pending edits are stored in the phone's browser profile.

## Storage and technical details

- The app creates `data/leads.sqlite` and uses Node.js's built-in SQLite module. Stop the server before copying the database file to make or restore a backup. Use the gear icon to export contacts as CSV. Keep personal databases, exports and backups outside Git.
- The contact-ranking system uses rating, review volume and website presence. It also considers business opening hours, overdue follow-ups and new leads. Unknown opening hours receive no open-hours bonus.
- The server uses a local HTTP API with no cloud account. Interactions are logged manually. The companion can launch individual phone or WhatsApp links, but automated sending, scheduled scraping and messaging flows are outside the scope of this release.
- Set the `LEAD_CRM_DATA_DIR` environment variable for a separate database location or `PORT` to change the default local port.

Run `npm test` from the project folder to check local persistence, duplicate merges, opening hours, CSV export, business discovery and schema migration. The browser workflows were also tested with fictional data. See [server.mjs](server.mjs), [store.mjs](store.mjs) and [discovery.mjs](discovery.mjs) for the local API, SQLite store and provider integration.
