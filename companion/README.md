# Lead CRM Companion

The companion is a mobile-friendly view of Lead CRM. It reads and edits the same contacts as the desktop workspace. Users can review their saved contacts and queue changes while disconnected, then synchronise them when the desktop is available again.

![Mobile companion with fictional contacts](../docs/companion-demo.png)

## Why use the companion?

The desktop dashboard remains the source of truth. The companion is useful when you're away from your desk and want to check a saved phone number, see due follow-ups, update a contact's outreach stage or add a note without running the desktop interface on a small screen.

- Search cached contacts and filter due follow-ups.
- Queue status, date and note changes when the desktop is temporarily disconnected.
- Sync the queue after reconnecting; conflicting fields remain for review rather than silently overwriting desktop changes.

Calls or WhatsApp links open the relevant phone app; the companion does not send messages automatically. Activity logging requires a connection. The optional Android USB setup keeps traffic local to the computer.

## Try it on your computer

1. Follow the [Lead CRM quick start](../README.md#quick-start). Keep the server running in your terminal.
2. In the desktop workspace, use **Load demo contacts** under the gear icon to create fictional contacts in an empty workspace.
3. Open [http://127.0.0.1:3040/companion/](http://127.0.0.1:3040/companion/) in your computer's browser. Your contact list should appear.

## Connect an Android phone (optional)

This setup sends the companion's local traffic over USB to the computer running Lead CRM. You do not need an account or a public web server.

1. Download [Android Platform Tools](https://developer.android.com/tools/releases/platform-tools) and extract the ZIP on your computer. This provides the `adb` command for connecting an Android device.
2. On a trusted Android phone, open Settings and enable USB debugging under Developer options. If Developer options is hidden, find **Build number** under **About phone** and tap it seven times. The exact setting varies by device. See the [Android developer options guide](https://developer.android.com/studio/debug/dev-options). Connect the phone using a USB data cable and accept the debugging permission if prompted.
3. Leave Lead CRM running. On Windows, open the extracted Platform Tools folder in File Explorer, click the address bar, type `powershell` and press Enter. Run:

   ```powershell
   .\adb.exe devices
   .\adb.exe reverse tcp:3040 tcp:3040
   ```

   The first command should show your authorised device. If it says `unauthorized`, accept the debugging prompt on the phone and retry. On macOS or Linux, open Terminal in the extracted Platform Tools folder and run `./adb devices` followed by `./adb reverse tcp:3040 tcp:3040`. If ADB is already installed and available anywhere in your terminal, use `adb` instead.

4. Open `http://127.0.0.1:3040/companion/` in your phone's browser. If you use a different CRM port, replace both numbers in the reverse command and the browser address.
5. After your test, remove the forwarding link by running the same ADB command with `reverse --remove tcp:3040`, for example, `.\adb.exe reverse --remove tcp:3040` on Windows. You can disable USB debugging when you finish.

See the [Android reverse port forwarding guide](https://developer.android.com/develop/ui/views/layout/webapps/access-local-server) for further setup details. The server listens only on the computer's loopback address, so USB forwarding does not require opening a local network port.

## Use the companion

- Search by name, category, area or phone. Select **Due** to see open contacts due for a follow-up.
- Open a contact, edit its status, follow-up date or notes, and select **Save contact**. The phone can open its dialler or WhatsApp for supported numbers.
- Select **Log activity** to record an interaction while connected to the desktop. This saves the event in the journal without sending a message.
- Open the companion while connected before working offline. The browser stores a device-local copy of the contacts and caches the page in a secure context such as loopback. It can queue status, follow-up date and note edits when disconnected. Reconnect, then select **Refresh** to sync them. Conflicting edits remain available for review.
- After saving any changes you want to keep, select **Clear saved phone data** before sharing the device. This removes the browser's cached contacts and unsynced edits without deleting the desktop database.

The mobile web workflow was verified in a mobile Chromium viewport over loopback.
