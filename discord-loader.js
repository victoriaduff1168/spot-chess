// Loads the Discord Activity hookup only when Discord launches the game
// (it adds ?frame_id=...). Plain web visits never download the SDK bundle.
(function () {
  if (!new URLSearchParams(window.location.search).has('frame_id')) return;
  var s = document.createElement('script');
  s.src = 'discord.bundle.js';
  document.head.appendChild(s);
})();
