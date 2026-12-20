/*
 * Spot Chess — UI and computer opponent.
 * Game logic lives in engine.js (window.SpotChess).
 * Modes: Vs Computer (Easy / Mid / Pro) and Pass & Play.
 * The Guiding Light hop is available in Pass & Play and on Mid/Pro,
 * but NOT on Easy — per the creator's amendment of December 9, 2026.
 */
(function () {
  'use strict';
  var E = window.SpotChess;

  var GLYPHS = { k: '♚', r: '♜', n: '♞', b: '♝', p: '♟' };
  var VALUES = { p: 100, n: 300, b: 320, r: 500, k: 100000 };

  // ---------- language ----------
  function T(key, params) {
    if (window.I18N && window.I18N.t) return window.I18N.t(key, params);
    return key;
  }
  function pieceName(type) { return T('piece_' + type); }
  function colorName(color) { return T(color === 'w' ? 'white' : 'black'); }

  // ---------- settings / state ----------
  var settings = {
    mode: 'computer',        // 'computer' | 'pass'
    difficulty: 'mid',       // 'easy' | 'mid' | 'pro'
    humanColor: 'w',
    autoFlip: false,
    sound: true
  };
  var state = null;
  var selected = null;         // selected square
  var selectedMoves = [];
  var history = [];            // notation strings, one per half-move
  var orientation = 'w';       // colour at the bottom
  var gameOver = false;
  var pendingPromo = null;     // move awaiting a promotion choice

  function guidingLightOn() {
    if (settings.mode === 'pass') return true;
    return settings.difficulty !== 'easy';
  }
  function opts() { return { guidingLight: guidingLightOn() }; }
  function isHumanTurn() {
    if (gameOver) return false;
    if (settings.mode === 'pass') return true;
    return state.turn === settings.humanColor;
  }

  // ---------- sound (tiny WebAudio beeps) ----------
  var audioCtx = null;
  function beep(freq, dur, type) {
    if (!settings.sound) return;
    try {
      if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      var o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.type = type || 'sine';
      o.frequency.value = freq;
      g.gain.setValueAtTime(0.08, audioCtx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + dur);
      o.connect(g); g.connect(audioCtx.destination);
      o.start(); o.stop(audioCtx.currentTime + dur);
    } catch (e) { /* sound is optional */ }
  }
  function sndMove() { beep(330, 0.08); }
  function sndCapture() { beep(160, 0.15, 'square'); setTimeout(function () { beep(90, 0.12, 'square'); }, 40); }
  function sndCheck() { beep(660, 0.1); setTimeout(function () { beep(660, 0.1); }, 130); }
  function sndBad() { beep(120, 0.15, 'sawtooth'); }

  // ---------- DOM ----------
  var $ = function (id) { return document.getElementById(id); };
  var boardEl, statusEl, msgEl, historyEl, spotsEl, capWEl, capBEl, modeLabelEl;

  // ---------- game flow ----------
  function newGame() {
    state = E.initialState();
    selected = null; selectedMoves = [];
    history = [];
    gameOver = false;
    pendingPromo = null;
    orientation = settings.mode === 'pass' ? 'w' : settings.humanColor;
    render();
    setMessage('');
    maybeComputerMove();
  }

  function notation(move, pieceType) {
    var s = move.from + (move.capture ? '×' : '–') + move.to;
    if (move.promo) s += '=' + (pendingPromoChoice || 'R').toUpperCase();
    if (move.hop) s += ' (' + T('noteGuidingLight') + ')';
    if (move.jump2) s += ' (' + T('noteJump') + ')';
    return s;
  }
  var pendingPromoChoice = null;

  function doMove(move, promoType) {
    var wasCapture = !!move.capture;
    pendingPromoChoice = promoType || null;
    history.push(notation(move));
    E.applyMove(state, move, promoType || 'r');
    selected = null; selectedMoves = [];
    if (wasCapture) sndCapture(); else sndMove();
    var status = E.gameStatus(state, opts());
    if (status.over) {
      gameOver = true;
    } else if (status.check) {
      sndCheck();
    }
    if (settings.mode === 'pass' && settings.autoFlip) orientation = state.turn;
    render();
    maybeComputerMove();
  }

  function maybeComputerMove() {
    if (settings.mode !== 'computer' || gameOver) return;
    if (state.turn === settings.humanColor) return;
    setStatus(T('thinking'));
    setTimeout(function () {
      var move = chooseComputerMove();
      if (move) doMove(move, bestPromo());
    }, 350);
  }

  // ---------- AI ----------
  function evaluate(st) {
    // score from the side-to-move's perspective is handled by negamax sign;
    // here: White-positive material + small positional terms.
    var score = 0;
    for (var sq in st.board) {
      var p = st.board[sq];
      var v = VALUES[p.type];
      if (p.type === 'p') v += (p.color === 'w' ? E.rankOf(sq) - 2 : 7 - E.rankOf(sq)) * 8;
      if (st.spots[sq]) v += 20; // standing on a spot = uncapturable
      score += p.color === 'w' ? v : -v;
    }
    return score;
  }

  function negamax(st, depth, alpha, beta, o) {
    var status = quickStatus(st, o);
    if (status !== null) return status;
    if (depth === 0) return (st.turn === 'w' ? 1 : -1) * evaluate(st);
    var moves = E.legalMoves(st, o);
    moves.sort(function (a, b) { return (b.capture ? VALUES[b.capture] : 0) - (a.capture ? VALUES[a.capture] : 0); });
    var best = -Infinity;
    for (var i = 0; i < moves.length; i++) {
      var next = E.applyMove(E.cloneState(st), moves[i], 'r');
      var sc = -negamax(next, depth - 1, -beta, -alpha, o);
      if (sc > best) best = sc;
      if (best > alpha) alpha = best;
      if (alpha >= beta) break;
    }
    return best;
  }

  // Terminal score or null if the game continues.
  function quickStatus(st, o) {
    if (E.pieceCount(st) === 2) {
      if (st.lastCaptureBy) return st.lastCaptureBy === st.turn ? 90000 : -90000;
      return 0;
    }
    if (st.halfNoCapture >= 40) return 0;
    if ((st.rep[E.positionKey(st)] || 0) >= 3) return 0;
    var moves = E.legalMoves(st, o);
    if (moves.length === 0) {
      if (E.inCheck(st, st.turn)) return -99999; // checkmated
      return 0; // stalemate
    }
    return null;
  }

  function bestPromo() { return 'r'; }

  function chooseComputerMove() {
    var o = opts();
    var moves = E.legalMoves(state, o);
    if (!moves.length) return null;
    var depth = settings.difficulty === 'easy' ? 1 : settings.difficulty === 'mid' ? 2 : 3;
    var scored = [];
    for (var i = 0; i < moves.length; i++) {
      var next = E.applyMove(E.cloneState(state), moves[i], 'r');
      var sc = -negamax(next, depth - 1, -Infinity, Infinity, o);
      scored.push({ move: moves[i], score: sc });
    }
    scored.sort(function (a, b) { return b.score - a.score; });
    if (settings.difficulty === 'easy') {
      // honest but fallible: sometimes a random move, else one of the best few
      if (Math.random() < 0.3) return moves[Math.floor(Math.random() * moves.length)];
      var top = scored.slice(0, Math.min(3, scored.length));
      return top[Math.floor(Math.random() * top.length)].move;
    }
    return scored[0].move;
  }

  // ---------- rendering ----------
  function render() {
    renderBoard();
    renderPanels();
  }

  function renderBoard() {
    boardEl.innerHTML = '';
    var ranks = [], files = [];
    var r, f;
    if (orientation === 'w') {
      for (r = 8; r >= 1; r--) ranks.push(r);
      for (f = 0; f < 8; f++) files.push(f);
    } else {
      for (r = 1; r <= 8; r++) ranks.push(r);
      for (f = 7; f >= 0; f--) files.push(f);
    }
    // file labels (top)
    boardEl.appendChild(cornerCell());
    for (var i = 0; i < 8; i++) boardEl.appendChild(labelCell(String.fromCharCode(97 + files[i])));
    for (var ri = 0; ri < 8; ri++) {
      boardEl.appendChild(labelCell(String(ranks[ri])));
      for (var fi = 0; fi < 8; fi++) {
        boardEl.appendChild(squareCell(E.makeSq(files[fi], ranks[ri])));
      }
    }
  }

  function cornerCell() { var d = document.createElement('div'); d.className = 'coord'; return d; }
  function labelCell(t) { var d = document.createElement('div'); d.className = 'coord'; d.textContent = t; return d; }

  function squareCell(sq) {
    var d = document.createElement('div');
    var f = E.fileOf(sq), r = E.rankOf(sq);
    if (!E.sqExists(sq)) { d.className = 'sq missing'; return d; }
    var isSpot = !!state.spots[sq];
    var piece = state.board[sq];
    d.className = 'sq ' + (((f + r) % 2 === 0) ? 'dark' : 'light') + (isSpot ? ' spot' : '');
    d.dataset.sq = sq;
    if (selected === sq) d.classList.add('selected');
    var move = findMove(sq);
    if (move) d.classList.add(move.capture ? 'capture-dot' : 'move-dot');
    if (piece) {
      var span = document.createElement('span');
      span.className = 'piece ' + (piece.color === 'w' ? 'pw' : 'pb');
      span.textContent = GLYPHS[piece.type];
      d.appendChild(span);
      if (isSpot) {
        var shield = document.createElement('span');
        shield.className = 'shield';
        shield.textContent = '🛡';
        shield.title = T('shieldTitle');
        d.appendChild(shield);
      }
    }
    d.addEventListener('click', function () { onSquareClick(sq); });
    return d;
  }

  function findMove(sq) {
    for (var i = 0; i < selectedMoves.length; i++) if (selectedMoves[i].to === sq) return selectedMoves[i];
    return null;
  }

  function renderPanels() {
    var status = E.gameStatus(state, opts());
    var turnName = colorName(state.turn);
    if (status.over) {
      if (status.draw) setStatus(T('gameOverDraw', { reason: status.reason }));
      else setStatus(T('gameOverWin', { winner: colorName(status.winner), reason: status.reason }));
    } else {
      var who = settings.mode === 'computer'
        ? (state.turn === settings.humanColor ? T('yourMove', { color: turnName }) : T('computerTurn', { color: turnName }))
        : T('toMove', { color: turnName });
      setStatus(who + (status.check ? T('checkSuffix') : ''));
      statusEl.classList.toggle('check', !!status.check);
    }
    if (status.over) statusEl.classList.remove('check');

    spotsEl.textContent = String(Object.keys(state.spots).length);
    capWEl.textContent = capturedText('w');
    capBEl.textContent = capturedText('b');
    modeLabelEl.textContent = settings.mode === 'pass'
      ? T('passPlayShort')
      : T('modeComputerLabel', { difficulty: T(settings.difficulty), color: colorName(settings.humanColor) });

    historyEl.innerHTML = '';
    for (var i = 0; i < history.length; i += 2) {
      var row = document.createElement('div');
      row.className = 'hrow';
      row.textContent = (i / 2 + 1) + '. ' + history[i] + (history[i + 1] ? '   ' + history[i + 1] : '');
      historyEl.appendChild(row);
    }
    historyEl.scrollTop = historyEl.scrollHeight;
  }

  function capturedText(color) {
    var taken = state.capturedBy[color];
    if (!taken.length) return '0';
    var icons = taken.map(function (t) { return GLYPHS[t]; }).join(' ');
    return taken.length + '  ' + icons;
  }

  function setStatus(t) { statusEl.textContent = t; }
  function setMessage(t) { msgEl.textContent = t; msgEl.style.display = t ? 'block' : 'none'; }

  // ---------- input ----------
  function onSquareClick(sq) {
    if (gameOver || pendingPromo) return;
    if (!isHumanTurn()) return;
    var piece = state.board[sq];

    if (selected) {
      var move = findMove(sq);
      if (move) {
        setMessage('');
        if (move.promo) { askPromotion(move); return; }
        doMove(move);
        return;
      }
      if (piece && piece.color === state.turn) { select(sq); return; }
      // refused move: explain why
      var reason = E.explainIllegal(state, selected, sq, opts());
      setMessage(reason);
      sndBad();
      return;
    }
    if (piece && piece.color === state.turn) select(sq);
  }

  function select(sq) {
    selected = sq;
    selectedMoves = E.movesFrom(state, sq, opts());
    if (!selectedMoves.length) {
      var piece = state.board[sq];
      if (piece && piece.type !== 'p' && E.backPiecesLocked(state, piece.color)) {
        setMessage(T('pawnsFirst'));
        sndBad();
      } else {
        setMessage(T('noMoves', { piece: pieceName(piece.type) }));
      }
    } else {
      setMessage('');
    }
    render();
  }

  // ---------- promotion chooser ----------
  function askPromotion(move) {
    pendingPromo = move;
    var box = $('promoBox');
    box.innerHTML = '';
    var promoTitle = document.createElement('div');
    promoTitle.className = 'promo-title';
    promoTitle.textContent = T('promoteTo');
    box.appendChild(promoTitle);
    ['n', 'r', 'b'].forEach(function (t) {
      var b = document.createElement('button');
      b.className = 'promo-btn';
      b.textContent = GLYPHS[t] + ' ' + pieceName(t);
      b.addEventListener('click', function () {
        var m = pendingPromo;
        pendingPromo = null;
        $('promoBox').style.display = 'none';
        doMove(m, t);
      });
      box.appendChild(b);
    });
    box.style.display = 'flex';
  }

  // ---------- setup screen ----------
  function readSetup() {
    settings.mode = document.querySelector('input[name="mode"]:checked').value;
    settings.difficulty = document.querySelector('input[name="difficulty"]:checked').value;
    settings.humanColor = document.querySelector('input[name="colour"]:checked').value;
    settings.autoFlip = $('autoFlip').checked;
  }

  function syncDifficultyVisibility() {
    var isComp = document.querySelector('input[name="mode"]:checked').value === 'computer';
    $('difficultyBlock').style.display = isComp ? 'block' : 'none';
    $('colourBlock').style.display = isComp ? 'block' : 'none';
    $('flipBlock').style.display = isComp ? 'none' : 'block';
  }

  // ---------- init ----------
  document.addEventListener('DOMContentLoaded', function () {
    boardEl = $('board'); statusEl = $('status'); msgEl = $('message');
    historyEl = $('history'); spotsEl = $('spotCount');
    capWEl = $('capByWhite'); capBEl = $('capByBlack'); modeLabelEl = $('modeLabel');

    var radios = document.querySelectorAll('input[name="mode"]');
    for (var i = 0; i < radios.length; i++) radios[i].addEventListener('change', syncDifficultyVisibility);
    syncDifficultyVisibility();

    $('startBtn').addEventListener('click', function () {
      readSetup();
      $('setup').style.display = 'none';
      $('game').style.display = 'block';
      newGame();
    });
    $('newGameBtn').addEventListener('click', function () {
      $('game').style.display = 'none';
      $('setup').style.display = 'block';
    });
    $('flipBtn').addEventListener('click', function () {
      orientation = orientation === 'w' ? 'b' : 'w';
      render();
    });
    $('soundBtn').addEventListener('click', function () {
      settings.sound = !settings.sound;
      $('soundBtn').textContent = settings.sound ? T('soundOn') : T('soundOff');
    });
    document.addEventListener('spotchess-langchange', function () {
      // i18n.apply() already refreshed the static labels; re-render the
      // dynamic ones (status, mode label, sound button) in the new language.
      $('soundBtn').textContent = settings.sound ? T('soundOn') : T('soundOff');
      if (state) render();
    });
    $('rulesBtn').addEventListener('click', function () {
      var p = $('rulesPanel');
      p.style.display = p.style.display === 'block' ? 'none' : 'block';
      if (p.style.display === 'block') p.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    var rsb = $('rulesBtnSetup');
    if (rsb) rsb.addEventListener('click', function () {
      var p = $('rulesPanel');
      p.style.display = p.style.display === 'block' ? 'none' : 'block';
      if (p.style.display === 'block') p.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  });
})();
