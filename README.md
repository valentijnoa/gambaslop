# Lantern Chips
Needs Node.js 18 or newer. No `npm install`.

1. Run `node server.js` and open http://localhost:3000. Enter the room code shown in the terminal.
2. Test multiplayer with a second browser tab and another name.
3. For friends elsewhere, install cloudflared and run `cloudflared tunnel --url http://localhost:3000`. Send them the link and room code privately. Close both when you finish.

Walk with WASD, drag to look around, scroll to zoom. Press E by a chair to sit, E again to play, Space to stand. The page loads three.js from jsDelivr, so it needs internet.

Scores reset when the server restarts. Refreshing the page means joining again under a new name.
Anyone with the link and code can join, so share them only with friends.
Set your own code with the ROOM_CODE environment variable. Change payouts in server.js and the matching labels in public/index.html.
