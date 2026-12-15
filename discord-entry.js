// Spot Chess — Discord Activity hookup.
// Only runs inside Discord (Discord adds ?frame_id=... when it launches an
// Activity). On the plain web version this does nothing, so the public
// GitHub Pages game keeps working exactly as before.
// No sign-in/auth here yet: that needs a small backend to trade the OAuth
// code for a token (client secret must never ship in browser code).
// This handshake is what lets Discord launch the game and tells the game
// which instance/channel/guild it is running in — the base multiplayer
// will build on.
import { DiscordSDK } from '@discord/embedded-app-sdk';

const CLIENT_ID = '1582469443316093043'; // Spot Chess app, created 2026-12-15

const params = new URLSearchParams(window.location.search);
if (params.has('frame_id')) {
  const sdk = new DiscordSDK(CLIENT_ID);
  window.__spotChessDiscord = { sdk, ready: false };
  sdk.ready().then(() => {
    window.__spotChessDiscord.ready = true;
    window.__spotChessDiscord.instanceId = sdk.instanceId;
    window.__spotChessDiscord.channelId = sdk.channelId;
    window.__spotChessDiscord.guildId = sdk.guildId;
    window.__spotChessDiscord.platform = sdk.platform;
    const byline = document.querySelector('.byline');
    if (byline && !byline.textContent.includes('Discord')) {
      byline.textContent += ' · playing in Discord';
    }
    window.dispatchEvent(new CustomEvent('spot-chess-discord-ready'));
  }).catch((err) => {
    // Never block the game on Discord plumbing.
    console.warn('Spot Chess: Discord handshake failed, game continues', err);
  });
}
