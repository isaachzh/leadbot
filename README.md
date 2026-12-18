# Lead CRM

A local business contact manager with discovery, lead scoring, follow-up tracking and a mobile companion. A new workspace starts with an empty SQLite database.

![Lead CRM desktop showing fictional business search results and one saved contact](docs/desktop-demo.png)

## Run locally

Use Node.js 22.13 or newer. Download the ZIP from GitHub and extract it. From the project folder, run:

```sh
npm start
```

The desktop workspace opens at [http://127.0.0.1:3040](http://127.0.0.1:3040). The [mobile companion](companion/) shares that workspace at [http://127.0.0.1:3040/companion/](http://127.0.0.1:3040/companion/). The app uses Node's built-in SQLite module and has no npm dependencies to install.

## Test the workflow

1. Under **Find businesses**, choose a category, enter **Sample District**, and use **Fictional demo**. Search results stay in the preview until you choose **Review contact** and save one.
2. Open the saved contact to set a follow-up and log a note, call, email or meeting. The dashboard shows contacts due for follow-up and won contacts by score band.
3. Open **Companion** to work with the same lead list on a narrow screen. Update a status, follow-up date or note. Reopen the contact on the desktop to see the update.
4. For a duplicate, review both records and choose which to retain. Both activity histories move into the retained record.

You can also use **Load demo contacts** on an empty workspace to try the contacts and analytics screens directly.

## Live business discovery

The live source is optional. Set `LEAD_CRM_OVERPASS_URL` to an HTTPS Overpass endpoint whose terms allow your use, then restart the server. The example below uses the [dresel.systems Asia instance](https://wiki.openstreetmap.org/wiki/Overpass_API#Instances_with_data_only_for_a_specific_region), which serves the region used in the live check.

```powershell
$env:LEAD_CRM_OVERPASS_URL = "https://ovp.dresel.systems/api-as/interpreter"
npm start
```

In a POSIX shell, use `export LEAD_CRM_OVERPASS_URL=https://ovp.dresel.systems/api-as/interpreter` before starting. Choose **OpenStreetMap** in the discovery form. The search sends the public business category and city or town to the configured provider. For the Asia endpoint, try **Cafes** in **Kuala Lumpur**. Use the exact administrative area name as recorded by OpenStreetMap. Some cities or categories may return few results. Limit repeated searches and follow your provider's usage terms.

Available records can include a business name, address, phone, website, public business email and opening hours. OpenStreetMap generally does not provide ratings or review counts. Those remain unavailable in live previews and can be entered manually where known. The demo source has fictional ratings and review counts. Results include OpenStreetMap attribution. [Map data licence](https://www.openstreetmap.org/copyright)

## Use the companion on a phone

[See the fictional mobile preview](docs/companion-demo.png). For an Android USB test, install [Android Platform Tools](https://developer.android.com/tools/releases/platform-tools), enable USB debugging on a trusted device, and connect it to the computer running Lead CRM. Once the device authorises the connection, run:

```sh
adb reverse tcp:3040 tcp:3040
```

In the phone browser, open **http://127.0.0.1:3040/companion/**. If you changed the server port, update both forwarding ports and the URL. The app remains bound to loopback. [Chrome's USB port forwarding guide](https://developer.chrome.com/docs/devtools/remote-debugging/local-server)

Open the companion while connected before working offline. It can show the last synced contacts and queue status, follow-up and note edits locally. Open it again while connected to sync. If the desktop changed the same field in the meantime, the companion asks you to resolve the conflict. Activity logging requires a connection. Cached contacts and pending edits are stored in that browser profile. Use it on a trusted phone.

## Storage and checks

The app creates `data/leads.sqlite`. To back up or restore it, stop the server before copying the file. Set `LEAD_CRM_DATA_DIR` for a separate workspace or `PORT` for a different local port. Keep database files, exports and backups out of Git.

Contact priority uses rating, review volume and website presence, with extra weight for overdue and new leads in the follow-up list. Interactions are recorded manually. There is no cloud account, Firebase deployment or automated messaging.

Run `npm test` for the disposable database and discovery tests. The local API, discovery provider and SQLite store are in [server.mjs](server.mjs), [discovery.mjs](discovery.mjs) and [store.mjs](store.mjs).
