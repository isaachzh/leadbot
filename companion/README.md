# Lead CRM Companion

The companion is the mobile layout for the local Lead CRM workspace. It reads and edits the same SQLite contacts through the desktop service. There is no account setup or cloud sync.

## Open the companion

From the project root, run `npm start` with Node.js 22.13 or later. Open [the companion](http://127.0.0.1:3040/companion/) in your browser. The sample contacts are loaded from **Load demo contacts** in the desktop workspace.

To try it on an Android phone over USB, install [Android Platform Tools](https://developer.android.com/tools/releases/platform-tools), enable USB debugging and connect your phone. Keep the CRM running and forward the port:

```sh
adb devices
adb reverse tcp:3040 tcp:3040
```

On the phone, open `http://127.0.0.1:3040/companion/`. Replace both ports in the command if the CRM uses a different port. Run `adb reverse --remove tcp:3040` when finished. The server binds to loopback, so this connection does not require opening a LAN port.

## Use it

- Search by name, category, area or phone. The **Due** filter shows open contacts due for a follow-up. Cards show a score and status.
- Open a contact to edit its status, follow-up date and notes. The phone can launch the dialler. An international phone number also supports opening WhatsApp. Choose whether to place a call or send a message in the app that opens.
- Record an activity while the desktop service is connected. This records the event in the journal without sending a message.
- After a successful connection, the browser keeps a device-local copy of the contacts. The companion can reopen offline once its page has been cached in a secure context such as loopback. Edits made while disconnected queue locally. Reconnect and choose **Refresh** to apply them. If the desktop edited the same fields first, the queued edit is kept for review instead of overwriting the newer values.
- Use **Clear saved phone data** before sharing a device. It clears only this browser’s copy and unsynced edits.

See the [Android reverse port forwarding guide](https://developer.android.com/develop/ui/views/layout/webapps/access-local-server) for setup details. The web flow was verified in a mobile Chromium viewport on loopback.
