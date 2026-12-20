/*
 * Spot Chess engine — pure game logic for the variant created by V. Duff.
 * Implements the official rules as frozen December 12, 2026:
 *  - Cross-shaped board: ranks 8,7,2,1 have only files c-f; ranks 6-3 are full a-h.
 *    Missing squares block slider lines like the edge of the board.
 *  - Armies: R, N, K, B + 4 pawns. No queens. Mirror/facing setup.
 *  - Pawns-first opening: every surviving pawn of a colour must move at least
 *    once before any back piece of that colour may move. A pawn captured
 *    before it moved does not hold the back pieces hostage.
 *  - Pawns move 1 straight; jump 2 on first move only, and not over a piece
 *    in front. No en passant. Pawns capture straight-forward and
 *    diagonally-forward ONLY (no sideways, never backward).
 *  - Every capture turns the victim's square into a permanent red spot.
 *    The capturer stands on the spot and cannot be captured while there.
 *    An empty spot can never be landed on again. Pieces may pass OVER spots.
 *    A piece standing on a spot counts as EMPTY for the opposing side
 *    (opposing sliders pass through it; it does not block their lines),
 *    but it still blocks its own side's sliders.
 *  - Knights: usual L (jumps anything) OR straight-3 (path squares must be
 *    open; a spot counts as open; a piece standing on a spot counts as empty).
 *  - Rooks slide straight; a rook may also capture one square diagonally
 *    (take-only, no quiet diagonal move).
 *  - Promotion: to knight, rook or bishop only. Promotion BY capture leaves
 *    a red spot and the promoted piece stands protected; a quiet promotion
 *    leaves no spot.
 *  - The Guiding Light: a pawn whose way forward is blocked by a sealed
 *    (empty) red spot directly ahead may hop over it to the square beyond,
 *    if that square is empty and on the board. Quiet move only, no capture,
 *    no double hop (two reds in a row = no-go). Promotion on the hop allowed.
 *    Availability is mode-dependent (opts.guidingLight).
 *  - A king on a spot IS in check as usual and must answer it; cornered in
 *    check on a spot is checkmate, not stalemate.
 *  - Draws: 20 full moves (40 half-moves) with no capture; threefold
 *    repetition; stalemate. If only the two kings remain, the player who
 *    made the last capture wins; if there was none, it is a draw.
 *
 * Works in the browser (window.SpotChess) and in Node (module.exports).
 */
(function (global) {
  'use strict';

  // ---------- language ----------
  // Player-visible strings come from window.I18N (i18n.js) when present;
  // the English fallback below keeps the engine usable standalone (Node/tests).
  var FALLBACK = {
    reasonKingsLastCapture: 'Only the kings remain — the last capturer wins.',
    reasonKingsDraw: 'Only the kings remain and no capture settles it — draw.',
    reasonCheckmate: 'Checkmate.',
    reasonStalemate: 'Stalemate — draw.',
    reasonNoCapture: 'Draw — 20 full moves with no capture.',
    reasonThreefold: 'Draw — threefold repetition.',
    errNoPiece: 'No piece there.',
    errNotYours: 'That is not your piece.',
    errPickSquare: 'Pick a square to move to.',
    errNotOnBoard: 'That square is not on the board.',
    errOwnPiece: 'Your own piece is standing there.',
    pawnsFirst: 'Pawns first — every pawn must move once before back pieces can move.',
    errEmptySpot: 'That square is a red spot — no piece may land on an empty spot.',
    errSpotProtected: 'That piece stands on a red spot — it cannot be captured there.',
    errPawnBackward: 'Pawns never move backward.',
    errPawnSideways: 'Pawns capture straight forward or diagonally forward only — no sideways captures.',
    errBlockedNoGuidingLight: 'That pawn is blocked by a red spot — the Guiding Light hop is not available in this mode.',
    errJumpFirstMoveOnly: 'A pawn may jump two squares only on its first move.',
    errJumpBlocked: 'The jump is blocked — a pawn cannot hop over a piece in front of it.',
    errLeavesKingInCheck: 'That move would leave your king in check.',
    errPathBlocked: 'That path is blocked, or the piece cannot move that way.',
    errKnightBlocked: 'The knight cannot land there — its straight path may be blocked.',
    errCannotMove: 'That piece cannot move there.'
  };
  function tr(key) {
    if (global.I18N && global.I18N.t) return global.I18N.t(key);
    return FALLBACK[key] || key;
  }

  // ---------- squares ----------
  function fileOf(sq) { return sq.charCodeAt(0) - 97; }        // a=0 .. h=7
  function rankOf(sq) { return sq.charCodeAt(1) - 48; }        // 1..8
  function makeSq(f, r) { return String.fromCharCode(97 + f) + String(r); }

  function exists(f, r) {
    if (r < 1 || r > 8 || f < 0 || f > 7) return false;
    if (r === 1 || r === 2 || r === 7 || r === 8) return f >= 2 && f <= 5; // c..f
    return true; // ranks 3-6 full width
  }
  function sqExists(sq) { return exists(fileOf(sq), rankOf(sq)); }

  function allSquares() {
    var out = [];
    for (var r = 1; r <= 8; r++) for (var f = 0; f < 8; f++) if (exists(f, r)) out.push(makeSq(f, r));
    return out;
  }

  // ---------- state ----------
  // state = {
  //   board: { sq: {type:'p'|'n'|'b'|'r'|'k', color:'w'|'b', moved:bool} },
  //   spots: { sq: true },              // red (blacked-out) squares
  //   turn: 'w'|'b',
  //   halfNoCapture: int,               // half-moves since last capture
  //   lastCaptureBy: 'w'|'b'|null,
  //   capturedBy: { w:[types], b:[types] },
  //   rep: { positionKey: count },
  //   moveNumber: int                   // full-move number (increments after Black)
  // }
  function initialState() {
    var board = {};
    function put(sq, type, color) { board[sq] = { type: type, color: color, moved: false }; }
    put('c1', 'r', 'w'); put('d1', 'n', 'w'); put('e1', 'k', 'w'); put('f1', 'b', 'w');
    put('c2', 'p', 'w'); put('d2', 'p', 'w'); put('e2', 'p', 'w'); put('f2', 'p', 'w');
    put('c8', 'r', 'b'); put('d8', 'n', 'b'); put('e8', 'k', 'b'); put('f8', 'b', 'b');
    put('c7', 'p', 'b'); put('d7', 'p', 'b'); put('e7', 'p', 'b'); put('f7', 'p', 'b');
    var st = {
      board: board, spots: {}, turn: 'w',
      halfNoCapture: 0, lastCaptureBy: null,
      capturedBy: { w: [], b: [] },
      rep: {}, moveNumber: 1
    };
    st.rep[positionKey(st)] = 1;
    return st;
  }

  function cloneState(st) {
    var board = {};
    for (var sq in st.board) {
      var p = st.board[sq];
      board[sq] = { type: p.type, color: p.color, moved: p.moved };
    }
    var spots = {};
    for (var s in st.spots) spots[s] = true;
    var rep = {};
    for (var k in st.rep) rep[k] = st.rep[k];
    return {
      board: board, spots: spots, turn: st.turn,
      halfNoCapture: st.halfNoCapture, lastCaptureBy: st.lastCaptureBy,
      capturedBy: { w: st.capturedBy.w.slice(), b: st.capturedBy.b.slice() },
      rep: rep, moveNumber: st.moveNumber
    };
  }

  function positionKey(st) {
    var parts = [];
    var squares = allSquares();
    for (var i = 0; i < squares.length; i++) {
      var sq = squares[i], p = st.board[sq];
      if (p) parts.push(sq + p.color + p.type + (p.type === 'p' && !p.moved ? 'u' : ''));
      if (st.spots[sq]) parts.push(sq + '#');
    }
    return st.turn + '|' + parts.join(',');
  }

  function other(color) { return color === 'w' ? 'b' : 'w'; }

  function kingSquare(st, color) {
    for (var sq in st.board) {
      var p = st.board[sq];
      if (p.type === 'k' && p.color === color) return sq;
    }
    return null;
  }

  function pieceCount(st) {
    var n = 0;
    for (var sq in st.board) n++;
    return n;
  }

  // ---------- opening rule ----------
  // Back pieces are locked while any surviving pawn of that colour is unmoved.
  function backPiecesLocked(st, color) {
    for (var sq in st.board) {
      var p = st.board[sq];
      if (p.color === color && p.type === 'p' && !p.moved) return true;
    }
    return false;
  }

  // ---------- attack detection ----------
  // Can the piece on `from` capture on `target`, judging lines by the
  // pass-through rules from the ATTACKER's point of view?
  // A piece standing on a spot counts as empty for the opposing colour
  // (so it never blocks an enemy line) but blocks its own colour's lines.
  function rayClear(st, from, to, attackerColor) {
    var f1 = fileOf(from), r1 = rankOf(from), f2 = fileOf(to), r2 = rankOf(to);
    var df = Math.sign(f2 - f1), dr = Math.sign(r2 - r1);
    var f = f1 + df, r = r1 + dr;
    while (f !== f2 || r !== r2) {
      if (!exists(f, r)) return false; // missing square blocks the line
      var sq = makeSq(f, r), occ = st.board[sq];
      if (occ) {
        if (st.spots[sq]) {
          if (occ.color === attackerColor) return false; // own piece on a spot blocks own side
          // enemy piece on a spot: counts as empty for the attacker — pass through
        } else {
          return false; // ordinary piece blocks
        }
      }
      f += df; r += dr;
    }
    return true;
  }

  function pieceAttacks(st, from, target) {
    var p = st.board[from];
    if (!p) return false;
    var f1 = fileOf(from), r1 = rankOf(from), f2 = fileOf(target), r2 = rankOf(target);
    var df = f2 - f1, dr = r2 - r1;
    var dir = p.color === 'w' ? 1 : -1;
    switch (p.type) {
      case 'p':
        return dr === dir && (df === 0 || Math.abs(df) === 1);
      case 'n': {
        var adf = Math.abs(df), adr = Math.abs(dr);
        if ((adf === 1 && adr === 2) || (adf === 2 && adr === 1)) return true; // L: jumps
        if ((adf === 3 && adr === 0) || (adf === 0 && adr === 3)) {
          // straight-3: path squares must be open (spot = open, piece on spot = empty)
          var sf = Math.sign(df), sr = Math.sign(dr);
          for (var i = 1; i <= 2; i++) {
            var f = f1 + sf * i, r = r1 + sr * i;
            if (!exists(f, r)) return false;
            var occ = st.board[makeSq(f, r)];
            if (occ && !st.spots[makeSq(f, r)]) return false;
          }
          return true;
        }
        return false;
      }
      case 'k':
        return Math.max(Math.abs(df), Math.abs(dr)) === 1;
      case 'b':
        return Math.abs(df) === Math.abs(dr) && df !== 0 && rayClear(st, from, target, p.color);
      case 'r':
        if ((df === 0) !== (dr === 0)) return rayClear(st, from, target, p.color); // straight
        if (Math.abs(df) === 1 && Math.abs(dr) === 1) return true; // diagonal capture range
        return false;
    }
    return false;
  }

  function isSquareAttacked(st, target, byColor) {
    for (var sq in st.board) {
      var p = st.board[sq];
      if (p.color === byColor && pieceAttacks(st, sq, target)) return true;
    }
    return false;
  }

  function inCheck(st, color) {
    var k = kingSquare(st, color);
    if (!k) return false;
    return isSquareAttacked(st, k, other(color));
  }

  // ---------- move generation ----------
  // Landing rules shared by every piece:
  //  - destination must exist;
  //  - cannot land on own piece;
  //  - cannot land on an EMPTY spot;
  //  - cannot capture a piece standing on a spot.
  function landKind(st, piece, to) {
    if (!sqExists(to)) return 'no';
    var occ = st.board[to];
    if (!occ) return st.spots[to] ? 'no' : 'quiet';
    if (occ.color === piece.color) return 'no';
    if (occ.type === 'k') return 'no'; // a king is never captured — check is answered, not taken
    if (st.spots[to]) return 'no'; // protected on its spot
    return 'capture';
  }

  function slideMoves(st, from, piece, dirs, moves) {
    var f1 = fileOf(from), r1 = rankOf(from);
    for (var d = 0; d < dirs.length; d++) {
      var df = dirs[d][0], dr = dirs[d][1];
      var f = f1 + df, r = r1 + dr;
      while (exists(f, r)) {
        var sq = makeSq(f, r), occ = st.board[sq];
        if (occ) {
          if (st.spots[sq]) {
            if (occ.color === piece.color) break; // own piece on a spot blocks own slider
            // enemy piece on a spot: counts as empty — pass through, cannot land or capture
          } else {
            if (occ.color !== piece.color && occ.type !== 'k') {
              moves.push({ from: from, to: sq, capture: occ.type });
            }
            break;
          }
        } else if (!st.spots[sq]) {
          moves.push({ from: from, to: sq });
        }
        // empty spot: pass over, never land
        f += df; r += dr;
      }
    }
  }

  function pawnMoves(st, from, piece, opts, moves) {
    var f = fileOf(from), r = rankOf(from);
    var dir = piece.color === 'w' ? 1 : -1;
    var lastRank = piece.color === 'w' ? 8 : 1;

    function push(to, extra) {
      var m = { from: from, to: to };
      if (extra) for (var k in extra) m[k] = extra[k];
      if (rankOf(to) === lastRank) m.promo = true;
      moves.push(m);
    }

    // one square ahead
    var oneF = f, oneR = r + dir;
    if (exists(oneF, oneR)) {
      var one = makeSq(oneF, oneR), occOne = st.board[one];
      if (!occOne) {
        if (!st.spots[one]) {
          push(one); // quiet move
          // jump two on first move: path square (one) must be empty of pieces
          if (!piece.moved) {
            var twoR = r + 2 * dir;
            if (exists(f, twoR)) {
              var two = makeSq(f, twoR);
              if (!st.board[two] && !st.spots[two]) push(two, { jump2: true });
            }
          }
        } else if (opts.guidingLight) {
          // Guiding Light: hop over the sealed (empty) spot to the square beyond
          var hopR = r + 2 * dir;
          if (exists(f, hopR)) {
            var hop = makeSq(f, hopR);
            if (!st.board[hop] && !st.spots[hop]) push(hop, { hop: true });
          }
        }
      } else if (occOne.color !== piece.color && !st.spots[one] && occOne.type !== 'k') {
        push(one, { capture: occOne.type }); // straight-forward capture
      }
      // captures diagonally forward
      for (var s = -1; s <= 1; s += 2) {
        var cf = f + s, cr = r + dir;
        if (!exists(cf, cr)) continue;
        var csq = makeSq(cf, cr), cocc = st.board[csq];
        if (cocc && cocc.color !== piece.color && !st.spots[csq] && cocc.type !== 'k') {
          push(csq, { capture: cocc.type });
        }
      }
    }
  }

  function knightMoves(st, from, piece, moves) {
    var f = fileOf(from), r = rankOf(from);
    var L = [[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]];
    var i, to, kind;
    for (i = 0; i < L.length; i++) {
      var nf = f + L[i][0], nr = r + L[i][1];
      if (!exists(nf, nr)) continue;
      to = makeSq(nf, nr);
      kind = landKind(st, piece, to);
      if (kind === 'quiet') moves.push({ from: from, to: to });
      else if (kind === 'capture') moves.push({ from: from, to: to, capture: st.board[to].type });
    }
    // straight-3, blockable
    var dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    for (i = 0; i < dirs.length; i++) {
      var df = dirs[i][0], dr = dirs[i][1], open = true;
      for (var step = 1; step <= 2; step++) {
        var pf = f + df * step, pr = r + dr * step;
        if (!exists(pf, pr)) { open = false; break; }
        var pocc = st.board[makeSq(pf, pr)];
        if (pocc && !st.spots[makeSq(pf, pr)]) { open = false; break; }
      }
      if (!open) continue;
      var tf = f + df * 3, tr = r + dr * 3;
      if (!exists(tf, tr)) continue;
      to = makeSq(tf, tr);
      kind = landKind(st, piece, to);
      if (kind === 'quiet') moves.push({ from: from, to: to, straight3: true });
      else if (kind === 'capture') moves.push({ from: from, to: to, capture: st.board[to].type, straight3: true });
    }
  }

  function kingMoves(st, from, piece, moves) {
    var f = fileOf(from), r = rankOf(from);
    for (var df = -1; df <= 1; df++) for (var dr = -1; dr <= 1; dr++) {
      if (df === 0 && dr === 0) continue;
      var nf = f + df, nr = r + dr;
      if (!exists(nf, nr)) continue;
      var to = makeSq(nf, nr), kind = landKind(st, piece, to);
      if (kind === 'quiet') moves.push({ from: from, to: to });
      else if (kind === 'capture') moves.push({ from: from, to: to, capture: st.board[to].type });
    }
  }

  function rookMoves(st, from, piece, moves) {
    slideMoves(st, from, piece, [[1, 0], [-1, 0], [0, 1], [0, -1]], moves);
    // diagonal capture, one square only, take-only
    var f = fileOf(from), r = rankOf(from);
    var diag = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
    for (var i = 0; i < diag.length; i++) {
      var nf = f + diag[i][0], nr = r + diag[i][1];
      if (!exists(nf, nr)) continue;
      var to = makeSq(nf, nr);
      if (landKind(st, piece, to) === 'capture') {
        moves.push({ from: from, to: to, capture: st.board[to].type, rookDiag: true });
      }
    }
  }

  function bishopMoves(st, from, piece, moves) {
    slideMoves(st, from, piece, [[1, 1], [1, -1], [-1, 1], [-1, -1]], moves);
  }

  // Pseudo-legal moves for one piece (spot/landing rules respected,
  // king-safety and the opening lock NOT yet applied).
  function pseudoMoves(st, from, opts) {
    var piece = st.board[from];
    if (!piece) return [];
    var moves = [];
    switch (piece.type) {
      case 'p': pawnMoves(st, from, piece, opts, moves); break;
      case 'n': knightMoves(st, from, piece, moves); break;
      case 'k': kingMoves(st, from, piece, moves); break;
      case 'r': rookMoves(st, from, piece, moves); break;
      case 'b': bishopMoves(st, from, piece, moves); break;
    }
    return moves;
  }

  // Fully legal moves for the side to move (or for `color` if given).
  function legalMoves(st, opts, color) {
    color = color || st.turn;
    var locked = backPiecesLocked(st, color);
    var out = [];
    for (var sq in st.board) {
      var piece = st.board[sq];
      if (piece.color !== color) continue;
      if (locked && piece.type !== 'p') continue; // pawns first
      var ms = pseudoMoves(st, sq, opts);
      for (var i = 0; i < ms.length; i++) {
        var next = applyMove(cloneState(st), ms[i], 'r');
        if (!inCheck(next, color)) out.push(ms[i]);
      }
    }
    return out;
  }

  function movesFrom(st, from, opts) {
    var piece = st.board[from];
    if (!piece || piece.color !== st.turn) return [];
    return legalMoves(st, opts).filter(function (m) { return m.from === from; });
  }

  // ---------- applying a move ----------
  // promoType: 'n' | 'r' | 'b' (defaults to 'r'). Assumes the move is legal.
  function applyMove(st, move, promoType) {
    var piece = st.board[move.from];
    var victim = st.board[move.to] || null;
    delete st.board[move.from];
    if (victim) {
      st.spots[move.to] = true; // the square the victim died on blacks out
      st.capturedBy[piece.color].push(victim.type);
      st.lastCaptureBy = piece.color;
      st.halfNoCapture = 0;
    } else {
      st.halfNoCapture++;
    }
    piece.moved = true;
    if (move.promo) piece = { type: promoType || 'r', color: piece.color, moved: true };
    st.board[move.to] = piece;
    if (st.turn === 'b') st.moveNumber++;
    st.turn = other(st.turn);
    var key = positionKey(st);
    st.rep[key] = (st.rep[key] || 0) + 1;
    return st;
  }

  // ---------- game status ----------
  // Returns { over, winner:'w'|'b'|null, draw:bool, reason:string, check:bool }
  function gameStatus(st, opts) {
    var check = inCheck(st, st.turn);
    if (pieceCount(st) === 2) {
      // only the two kings remain: last capturer wins, else draw
      if (st.lastCaptureBy) {
        return { over: true, winner: st.lastCaptureBy, draw: false, check: check,
                 reason: tr('reasonKingsLastCapture') };
      }
      return { over: true, winner: null, draw: true, check: check,
               reason: tr('reasonKingsDraw') };
    }
    var moves = legalMoves(st, opts);
    if (moves.length === 0) {
      if (check) {
        return { over: true, winner: other(st.turn), draw: false, check: true,
                 reason: tr('reasonCheckmate') };
      }
      return { over: true, winner: null, draw: true, check: false,
               reason: tr('reasonStalemate') };
    }
    if (st.halfNoCapture >= 40) {
      return { over: true, winner: null, draw: true, check: check,
               reason: tr('reasonNoCapture') };
    }
    if ((st.rep[positionKey(st)] || 0) >= 3) {
      return { over: true, winner: null, draw: true, check: check,
               reason: tr('reasonThreefold') };
    }
    return { over: false, winner: null, draw: false, check: check, reason: '' };
  }

  // ---------- refusal explanations ----------
  // Best-effort reason why `from` -> `to` is not legal, for the banner.
  function explainIllegal(st, from, to, opts) {
    var piece = st.board[from];
    if (!piece) return tr('errNoPiece');
    if (piece.color !== st.turn) return tr('errNotYours');
    if (from === to) return tr('errPickSquare');
    if (!sqExists(to)) return tr('errNotOnBoard');
    var target = st.board[to];
    if (target && target.color === piece.color) return tr('errOwnPiece');
    if (backPiecesLocked(st, piece.color) && piece.type !== 'p') {
      return tr('pawnsFirst');
    }
    if (!target && st.spots[to]) {
      return tr('errEmptySpot');
    }
    if (target && st.spots[to]) {
      return tr('errSpotProtected');
    }
    // pawn-specific plain-language cases
    if (piece.type === 'p') {
      var dir = piece.color === 'w' ? 1 : -1;
      var df = fileOf(to) - fileOf(from), dr = rankOf(to) - rankOf(from);
      if (dr === -dir || (dr === 0 && df === 0)) return tr('errPawnBackward');
      if (dr === 0 && df !== 0) {
        return tr('errPawnSideways');
      }
      if (dr === dir && df === 0 && !target && st.spots[to]) {
        return tr('errEmptySpot');
      }
      if (dr === 2 * dir && df === 0) {
        var midSq = makeSq(fileOf(from), rankOf(from) + dir);
        if (st.spots[midSq] && !st.board[midSq] && !opts.guidingLight) {
          return tr('errBlockedNoGuidingLight');
        }
        if (piece.moved) {
          return tr('errJumpFirstMoveOnly');
        }
        if (st.board[midSq]) {
          return tr('errJumpBlocked');
        }
      }
    }
    var pseudo = pseudoMoves(st, from, opts);
    for (var i = 0; i < pseudo.length; i++) {
      if (pseudo[i].to === to) return tr('errLeavesKingInCheck');
    }
    if (piece.type === 'b' || piece.type === 'r') return tr('errPathBlocked');
    if (piece.type === 'n') return tr('errKnightBlocked');
    return tr('errCannotMove');
  }

  var api = {
    exists: exists, sqExists: sqExists, allSquares: allSquares,
    fileOf: fileOf, rankOf: rankOf, makeSq: makeSq,
    initialState: initialState, cloneState: cloneState, positionKey: positionKey,
    other: other, kingSquare: kingSquare, pieceCount: pieceCount,
    backPiecesLocked: backPiecesLocked,
    isSquareAttacked: isSquareAttacked, inCheck: inCheck,
    pseudoMoves: pseudoMoves, legalMoves: legalMoves, movesFrom: movesFrom,
    applyMove: applyMove, gameStatus: gameStatus, explainIllegal: explainIllegal
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.SpotChess = api;
})(typeof window !== 'undefined' ? window : globalThis);
