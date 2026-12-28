# Live scan

Open **Project → Live scan** on both devices. A session joins two devices. Keep the project open on each device while collecting rooms.

## Pair two iPhones or iPads

1. In the native Sitefold app, choose **Host nearby** on one device.
2. On the other device choose **Find nearby device**, then select the Sitefold entry with the host's pairing code.
3. Confirm the invitation on the host. A device must grant Sitefold access to its local network to use nearby pairing.

The native option uses encrypted Multipeer Connectivity between Sitefold apps. For a browser or a mixed pair, use the invitation files below.

## Pair over local Wi-Fi

1. Connect the devices to the same Wi-Fi and choose **Create invitation** on the first device.
2. Send the invitation file to the second device. Under **Join with invitation**, open that file and share the reply file back. You can also copy and paste the full invitation and reply text.
3. Open the reply file on the first device. The connection status on both devices changes to **Connected**.

Exchange the files directly with the intended collaborator. They include connection details and may reveal local network addresses. Sitefold uses WebRTC host candidates, so pairing needs local device-to-device access. Some guest networks isolate connected devices and prevent pairing. The transfer uses the local network without a signaling server, STUN, TURN or a cloud account.

Open the reply within three minutes. If the connection times out, check local network access on both devices, create a fresh invitation and retry. If the network blocks pairing, use [Team file exchange](studio.md#share-a-site-without-a-server).

## Capture and review

Choose **Open room capture**, record or import a scan, then add it to your project. Sitefold sends the accepted geometry to the other device. Room scans can include names, walls, openings, fixtures and measurement context. Project notes, photos, video, floor-plan images and the project backup remain on each device.

For an in-progress view from RoomPlan on a LiDAR-equipped iPhone or iPad, turn on **Share live wall preview** before starting the capture. The collaborator can see the provisional walls while keeping Live scan open. Choose **Stop sharing live preview** to withdraw the preview during capture. It also clears when the room capture stops or the connection closes. A completed scan still arrives for review after the person scanning adds it on their device.

On the other device, reopen **Live scan** to see received captures and a plan preview. **Review scan** opens the normal room or floor review and alignment tools. Choose a destination and add the rooms when ready. Accepting a scan uses normal project history and can be undone. **Dismiss** removes the item from the inbox.

The session and inbox stay available when you close the studio to capture or edit. **End live session** disconnects the other device. Pending received scans remain available in the active project until you close or reload the editor or switch projects.

## Verification

Run `node --test tests/livePayload.test.js tests/liveNearby.test.js tests/liveSession.test.js` for payload, pairing and native adapter tests. Run `node scripts/live.mjs` for a two-process Chrome test of file pairing, capture in both directions, review, undo and disconnect. The browser test blocks HTTP and HTTPS and leaves the LAN available for WebRTC. It uses normal browser candidate handling by default. Set `LIVE_PEER_CHANNEL=msedge` to pair with Edge or `LIVE_PEER_CHANNEL=webkit` for an installed Playwright WebKit build. Use `SITEFOLD_URL` with a portable `file:` build to test an existing package. For isolated tests on a host without multicast DNS, `LIVE_RAW_HOST_TEST=1` enables raw local addresses in the two test processes. The distributed app never changes browser privacy settings.

On separate iPhones or iPads, enable Sitefold's local network permission, pair with the nearby controls, capture from each device, then open and accept the scan on its peer. Verify that cancelling an invitation or ending a session returns both apps to a usable pairing screen.
