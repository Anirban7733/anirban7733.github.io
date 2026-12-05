/* bridge.js: card-table widgets for the bridge lessons.
   Widgets are declared in the page as
     <div class="bt" data-kind="diagram|replay|quiz|play" data-src="ID"></div>
     <script type="application/json" id="ID">{ ... }</script>
   No dependencies. The double-dummy search at the bottom is used by
   "play" widgets to choose the defenders' cards. */
(function () {
  'use strict';

  var SUITS = ['S', 'H', 'D', 'C'];
  var SYM = ['♠︎', '♥︎', '♦︎', '♣︎'];
  var SUIT_WORD = ['spade', 'heart', 'diamond', 'club'];
  var RANKS = '23456789TJQKA';
  var RANK_WORD = ['two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
                   'jack', 'queen', 'king', 'ace'];
  var SEATS = ['N', 'E', 'S', 'W'];
  var SEAT_NAME = ['North', 'East', 'South', 'West'];

  /* ---------- cards and deals ---------- */

  function rankLabel(r) { return r === 8 ? '10' : RANKS[r]; }
  function cardStr(s, r) { return SUITS[s] + RANKS[r]; }
  function parseCard(c) {
    var s = SUITS.indexOf(c[0].toUpperCase());
    var r = RANKS.indexOf(c.slice(1).toUpperCase().replace('10', 'T'));
    if (s < 0 || r < 0) throw new Error('Bad card: ' + c);
    return { s: s, r: r };
  }
  function seatIndex(x) {
    var i = SEATS.indexOf(String(x).charAt(0).toUpperCase());
    if (i < 0) throw new Error('Bad seat: ' + x);
    return i;
  }
  function pc(x) { var n = 0; while (x) { x &= x - 1; n++; } return n; }
  function emptyHands() { return [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]]; }
  function copyHands(h) { return h.map(function (a) { return a.slice(); }); }

  // "N:AKQ.64.A543.7654 765.K875.76.JT98 ..." ; "-" marks an unknown hand
  function parseDeal(pbn) {
    var first = seatIndex(pbn.charAt(0));
    var parts = pbn.slice(2).trim().split(/\s+/);
    var hands = emptyHands(), known = [true, true, true, true];
    parts.forEach(function (txt, i) {
      var p = (first + i) % 4;
      if (txt === '-') { known[p] = false; return; }
      var suits = txt.split('.');
      if (suits.length !== 4) throw new Error('Bad hand: ' + txt);
      suits.forEach(function (str, s) {
        for (var k = 0; k < str.length; k++) {
          var r = RANKS.indexOf(str.charAt(k).toUpperCase());
          if (r < 0) throw new Error('Bad rank in ' + txt);
          hands[p][s] |= 1 << r;
        }
      });
    });
    // sanity checks: no card twice, equal hand sizes
    var seen = [0, 0, 0, 0], size = -1;
    for (var p = 0; p < 4; p++) {
      if (!known[p]) continue;
      var n = 0;
      for (var s = 0; s < 4; s++) {
        if (seen[s] & hands[p][s]) throw new Error('Card dealt twice in ' + pbn);
        seen[s] |= hands[p][s]; n += pc(hands[p][s]);
      }
      if (size < 0) size = n; else if (n !== size) throw new Error('Hands of unequal size in ' + pbn);
    }
    return { hands: hands, known: known };
  }

  function trickWinner(trick, trump) {
    var best = trick[0];
    for (var i = 1; i < trick.length; i++) {
      var c = trick[i];
      if (c.s === best.s) { if (c.r > best.r) best = c; }
      else if (c.s === trump) best = c;
    }
    return best.p;
  }

  /* ---------- game state ---------- */

  function Game(deal, trump, leader) {
    this.orig = copyHands(deal.hands);
    this.hands = copyHands(deal.hands);
    this.known = deal.known.slice();
    this.trump = trump;
    this.leader = leader;
    this.trick = [];      // cards of the trick in progress
    this.last = null;     // last completed trick {cards, winner}
    this.tricks = [];     // completed tricks
    this.ns = 0; this.ew = 0;
    this.base = 0;        // tricks played before this position (an ending)
  }
  Game.prototype.toPlay = function () { return (this.leader + this.trick.length) % 4; };
  Game.prototype.cardsLeft = function () {
    var p = this.toPlay(), h = this.hands[p];
    return pc(h[0]) + pc(h[1]) + pc(h[2]) + pc(h[3]);
  };
  Game.prototype.isOver = function () {
    for (var p = 0; p < 4; p++) for (var s = 0; s < 4; s++) if (this.hands[p][s]) return false;
    return true;
  };
  Game.prototype.isLegal = function (p, s, r) {
    if (p !== this.toPlay()) return false;
    if (!(this.hands[p][s] & (1 << r))) return false;
    if (this.trick.length) {
      var ls = this.trick[0].s;
      if (s !== ls && this.hands[p][ls]) return false;
    }
    return true;
  };
  Game.prototype.play = function (s, r) {
    var p = this.toPlay();
    if (!this.isLegal(p, s, r)) throw new Error('Illegal card ' + cardStr(s, r) + ' by ' + SEATS[p]);
    if (this.trick.length === 0) this.last = null;
    this.hands[p][s] &= ~(1 << r);
    this.trick.push({ p: p, s: s, r: r });
    if (this.trick.length === 4) {
      var w = trickWinner(this.trick, this.trump);
      if (w % 2 === 0) this.ns++; else this.ew++;
      this.last = { cards: this.trick, winner: w };
      this.tricks.push(this.last);
      this.trick = [];
      this.leader = w;
    }
  };
  Game.prototype.playStr = function (c) { var x = parseCard(c); this.play(x.s, x.r); };
  Game.prototype.shownTrick = function () {
    if (this.trick.length) return { cards: this.trick, winner: null };
    return this.last;
  };
  Game.prototype.trickNo = function () { return this.tricks.length + (this.trick.length ? 1 : 0); };

  /* ---------- double-dummy search ----------
     can(need): can North-South take at least `need` of the remaining tricks
     against best defence? Alpha-beta on a boolean target, transposition
     table at trick boundaries, and equal cards (no outstanding card between
     them) searched once. */

  function Solver(trump) { this.trump = trump; this.tt = new Map(); }

  function genMoves(h, p, trick, trump) {
    var ls = trick.length ? trick[0].s : -1;
    var suits = (ls >= 0 && h[p * 4 + ls]) ? [ls] : [0, 1, 2, 3];
    var moves = [];
    for (var i = 0; i < suits.length; i++) {
      var s = suits[i], mine = h[p * 4 + s];
      if (!mine) continue;
      var all = h[s] | h[4 + s] | h[8 + s] | h[12 + s];
      for (var t = 0; t < trick.length; t++) if (trick[t].s === s) all |= 1 << trick[t].r;
      var inSeq = false;
      for (var r = 12; r >= 0; r--) {
        var b = 1 << r;
        if (!(all & b)) continue;
        if (mine & b) { if (!inSeq) moves.push({ s: s, r: r }); inSeq = true; }
        else inSeq = false;
      }
    }
    if (trick.length) {
      var w = trick[0];
      for (var k = 1; k < trick.length; k++) {
        var c = trick[k];
        if ((c.s === w.s && c.r > w.r) || (c.s === trump && w.s !== trump)) w = c;
      }
      var partnerWins = (w.p % 2) === (p % 2);
      moves.forEach(function (m) {
        var beats = (m.s === w.s && m.r > w.r) || (m.s === trump && w.s !== trump);
        m.k = partnerWins ? -m.r : (beats ? 100 - m.r : -m.r - 20);
      });
    } else {
      moves.forEach(function (m) { m.k = m.r; });
    }
    moves.sort(function (a, b) { return b.k - a.k; });
    return moves;
  }

  Solver.prototype.search = function (h, leader, trick, need, left) {
    if (need <= 0) return true;
    if (need > left) return false;
    var key = null, e = null;
    if (trick.length === 0) {
      key = leader + '|' + h.join(',');
      e = this.tt.get(key);
      if (e) { if (e[0] >= need) return true; if (e[1] < need) return false; }
    }
    var p = (leader + trick.length) % 4, nsMove = (p % 2 === 0);
    var moves = genMoves(h, p, trick, this.trump);
    var result = !nsMove;
    for (var i = 0; i < moves.length; i++) {
      var m = moves[i], idx = p * 4 + m.s, b = 1 << m.r, r;
      h[idx] &= ~b;
      trick.push({ p: p, s: m.s, r: m.r });
      if (trick.length === 4) {
        var w = trickWinner(trick, this.trump);
        var saved = trick.splice(0, 4);
        r = this.search(h, w, trick, need - (w % 2 === 0 ? 1 : 0), left - 1);
        Array.prototype.push.apply(trick, saved);
      } else {
        r = this.search(h, leader, trick, need, left);
      }
      trick.pop();
      h[idx] |= b;
      if (nsMove && r) { result = true; break; }
      if (!nsMove && !r) { result = false; break; }
    }
    if (key !== null) {
      if (!e) { e = [0, left]; this.tt.set(key, e); }
      if (result) { if (need > e[0]) e[0] = need; }
      else if (need - 1 < e[1]) e[1] = need - 1;
    }
    return result;
  };

  function flat(hands) { var a = []; for (var p = 0; p < 4; p++) for (var s = 0; s < 4; s++) a.push(hands[p][s]); return a; }
  function trickCopy(t) { return t.map(function (c) { return { p: c.p, s: c.s, r: c.r }; }); }

  // can NS still take `need` more tricks from the game's current position?
  Solver.prototype.canMake = function (game, need) {
    return this.search(flat(game.hands), game.leader, trickCopy(game.trick), need, game.cardsLeft());
  };

  // the defender's card: one that beats the contract if there is one, else the lowest
  Solver.prototype.defenderCard = function (game, need) {
    var p = game.toPlay(), h = flat(game.hands), trick = trickCopy(game.trick);
    var left = game.cardsLeft();
    var reps = genMoves(h, p, trick, this.trump);
    var self = this, scored = [];
    reps.forEach(function (m) {
      var low = lowestEquivalent(h, p, m.s, m.r, trick);
      h[p * 4 + m.s] &= ~(1 << m.r);
      trick.push({ p: p, s: m.s, r: m.r });
      var ok;
      if (trick.length === 4) {
        var w = trickWinner(trick, self.trump);
        ok = self.search(h, w, [], need - (w % 2 === 0 ? 1 : 0), left - 1);
      } else ok = self.search(h, game.leader, trick, need, left);
      trick.pop();
      h[p * 4 + m.s] |= 1 << m.r;
      scored.push({ s: m.s, r: low, beats: !ok });
    });
    var pool = scored.filter(function (x) { return x.beats; });
    if (!pool.length) pool = scored;
    pool.sort(function (a, b) { return a.r - b.r || a.s - b.s; });
    return pool[0];
  };

  function lowestEquivalent(h, p, s, r, trick) {
    var mine = h[p * 4 + s], all = h[s] | h[4 + s] | h[8 + s] | h[12 + s];
    for (var t = 0; t < trick.length; t++) if (trick[t].s === s) all |= 1 << trick[t].r;
    var low = r;
    for (var q = r - 1; q >= 0; q--) {
      var b = 1 << q;
      if (!(all & b)) continue;
      if (mine & b) low = q; else break;
    }
    return low;
  }

  /* ---------- DOM helpers ---------- */

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  // inline markup in notes: !S !H !D !C become suit symbols; **x** bold
  function rich(text) {
    var span = el('span');
    var html = String(text)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/!([SHDC])/g, function (_, x) { return symHtml(SUITS.indexOf(x)); })
      .replace(/[\u2660\u2665\u2666\u2663]\uFE0E?/g, function (x) { return symHtml(SYM_CHARS.indexOf(x.charAt(0))); });
    span.innerHTML = html;
    return span;
  }
  var SYM_CHARS = '\u2660\u2665\u2666\u2663';
  function symHtml(s) { return '<span class="bt-sym bt-' + SUITS[s] + '">' + SYM[s] + '</span>'; }

  // colour suit symbols in ordinary page text (outside the widgets)
  function colorizeText(root) {
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: function (n) {
        if (!/[\u2660\u2665\u2666\u2663]/.test(n.nodeValue)) return NodeFilter.FILTER_REJECT;
        for (var p = n.parentNode; p && p !== root; p = p.parentNode) {
          if (p.nodeType === 1 && (p.classList.contains('bt') || p.classList.contains('bt-sym') || /^(SCRIPT|STYLE|TITLE)$/.test(p.tagName))) return NodeFilter.FILTER_REJECT;
        }
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    var nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    nodes.forEach(function (n) {
      var frag = document.createDocumentFragment(), txt = n.nodeValue, last = 0;
      txt.replace(/[\u2660\u2665\u2666\u2663]\uFE0E?/g, function (m, i) {
        if (i > last) frag.appendChild(document.createTextNode(txt.slice(last, i)));
        var k = SYM_CHARS.indexOf(m.charAt(0));
        frag.appendChild(el('span', 'bt-sym bt-' + SUITS[k], SYM[k]));
        last = i + m.length;
      });
      if (last < txt.length) frag.appendChild(document.createTextNode(txt.slice(last)));
      n.parentNode.replaceChild(frag, n);
    });
  }

  function suitSym(s) { var e = el('span', 'bt-sym bt-' + SUITS[s], SYM[s]); e.setAttribute('aria-hidden', 'true'); return e; }
  function contractText(c) {
    // "6S" -> 6♠, "3NT"
    var m = /^(\d)(NT|[SHDC])/i.exec(c.contract);
    var frag = document.createDocumentFragment();
    frag.appendChild(document.createTextNode(m[1]));
    if (m[2].toUpperCase() === 'NT') frag.appendChild(document.createTextNode('NT'));
    else frag.appendChild(suitSym(SUITS.indexOf(m[2].toUpperCase())));
    return frag;
  }
  function trumpOf(c) {
    var m = /^(\d)(NT|[SHDC])/i.exec(c.contract);
    return m[2].toUpperCase() === 'NT' ? -1 : SUITS.indexOf(m[2].toUpperCase());
  }
  function levelOf(c) { return parseInt(c.contract, 10); }

  /* ---------- the table ---------- */
  // opts: game, visible[4], names[4], badge (data), clickable {p, onPick}, mark (card key -> class)
  function renderTable(opts) {
    var g = opts.game;
    var table = el('div', 'bt-table' + (opts.interactive ? ' bt-interactive' : ''));
    if (opts.badge) {
      var b = el('div', 'bt-badge');
      var c = el('span', 'bt-badge-c'); c.appendChild(contractText(opts.badge));
      b.appendChild(c);
      b.appendChild(el('span', 'bt-badge-d', SEAT_NAME[seatIndex(opts.badge.declarer)]));
      table.appendChild(b);
    }
    var toPlay = g.isOver() ? -1 : g.toPlay();
    for (var p = 0; p < 4; p++) {
      var seat = el('div', 'bt-seat bt-at-' + SEATS[p].toLowerCase());
      var label = el('div', 'bt-label', (opts.names && opts.names[p]) || SEAT_NAME[p]);
      if (p === toPlay && opts.showTurn) seat.classList.add('bt-turn');
      seat.appendChild(label);
      if (opts.visible[p] && g.known[p]) seat.appendChild(renderHand(g, p, opts));
      else if (!opts.visible[p]) seat.classList.add('bt-hidden');
      table.appendChild(seat);
    }
    var center = el('div', 'bt-center');
    var shown = opts.hideTrick ? null : g.shownTrick();
    if (shown) {
      var n = shown.cards.length;
      shown.cards.forEach(function (c, i) {
        var t = el('div', 'bt-tile bt-pos-' + SEATS[c.p].toLowerCase() + ' bt-suit-' + SUITS[c.s]);
        if (shown.winner === c.p && !opts.noWinner) t.classList.add('bt-won');
        if (opts.enter && i >= n - opts.enter) t.classList.add('bt-enter');
        if (opts.sweep && shown.winner != null) {
          // slide every card of the finished trick toward the winner's side
          var a = ANCHOR[c.p], w = ANCHOR[shown.winner];
          t.style.setProperty('--bt-dx', (w[0] * 1.4 - a[0]).toFixed(2) + 'rem');
          t.style.setProperty('--bt-dy', (w[1] * 1.4 - a[1]).toFixed(2) + 'rem');
          t.classList.add('bt-sweep');
        }
        var ix = el('span', 'bt-ix');
        ix.appendChild(el('span', 'bt-tile-r', rankLabel(c.r)));
        ix.appendChild(suitSym(c.s));
        t.appendChild(ix);
        var pip = suitSym(c.s); pip.classList.add('bt-pip');
        t.appendChild(pip);
        t.setAttribute('role', 'img');
        t.setAttribute('aria-label', SEAT_NAME[c.p] + ': ' + SUIT_WORD[c.s] + ' ' + RANK_WORD[c.r]);
        center.appendChild(t);
      });
    }
    table.appendChild(center);
    if (opts.footer) { table.classList.add('bt-has-foot'); table.appendChild(scoreboard(g, opts.upcoming)); }
    return table;
  }

  // footer of the table: which trick, one pip per trick (filled by the side that won it), and the score
  function scoreboard(g, upcoming) {
    var foot = el('div', 'bt-foot');
    var n = g.trickNo();
    // between tricks, name the next trick when asked to (or at the start of an ending)
    var between = !g.trick.length && !g.isOver();
    if (between && (upcoming || (g.base && !g.tricks.length))) n = g.tricks.length + 1;
    n += g.base;
    var label = g.isOver() ? 'Hand over'
      : (!g.base && g.tricks.length === 0 && g.trick.length <= 1 && !upcoming) ? 'Opening lead'
      : 'Trick ' + n + ' of 13';
    foot.appendChild(el('span', 'bt-foot-t', label));
    var sc = el('span', 'bt-foot-s');
    [['N-S', g.ns, 'bt-chip-ns'], ['E-W', g.ew, 'bt-chip-ew']].forEach(function (x) {
      var chip = el('span', 'bt-chip ' + x[2]);
      chip.appendChild(el('small', null, x[0]));
      chip.appendChild(el('b', null, String(x[1])));
      chip.setAttribute('aria-label', x[0] + ' ' + x[1] + (x[1] === 1 ? ' trick' : ' tricks'));
      sc.appendChild(chip);
    });
    foot.appendChild(sc);
    return foot;
  }

  // approximate card positions in the middle (rem, from the centre): N E S W
  var ANCHOR = [[0, -2.35], [3.1, 0], [0, 2.35], [-3.1, 0]];

  // animation timings (ms); much shorter if the reader prefers reduced motion
  var REDUCED = typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var T = REDUCED ? { card: 60, hold: 350, sweep: 0, think: 120 } : { card: 360, hold: 750, sweep: 400, think: 260 };

  function renderHand(g, p, opts) {
    var hand = el('div', 'bt-hand' + (opts.clickSeats && opts.clickSeats.indexOf(p) >= 0 ? ' bt-hand-click' : ''));
    var click = opts.clickable && opts.clickable.p === p && g.toPlay() === p ? opts.clickable : null;
    for (var s = 0; s < 4; s++) {
      var row = el('div', 'bt-row');
      row.appendChild(suitSym(s));
      var orig = g.orig[p][s], cur = g.hands[p][s];
      if (!orig && opts.hideVoids) continue;
      if (!orig && !opts.emptyVoids) row.appendChild(el('span', 'bt-void', '—'));
      for (var r = 12; r >= 0; r--) {
        if (!(orig & (1 << r))) continue;
        var played = !(cur & (1 << r));
        if (played && opts.hidePlayed) continue;
        var key = cardStr(s, r), node;
        var label = SUIT_WORD[s] + ' ' + RANK_WORD[r];
        if (!played && click) {
          node = el('button', 'bt-card bt-' + SUITS[s], rankLabel(r));
          node.type = 'button';
          node.setAttribute('aria-label', label);
          node.setAttribute('data-card', key);
          if (g.isLegal(p, s, r)) {
            node.classList.add('bt-legal');
            (function (s, r) { node.addEventListener('click', function () { click.onPick(s, r); }); })(s, r);
          } else node.disabled = true;
        } else {
          node = el('span', 'bt-card', rankLabel(r));
          node.setAttribute('aria-label', label + (played ? ' (played)' : ''));
          if (played) node.classList.add('bt-played');
        }
        if (opts.unlift && opts.unlift.indexOf(key) >= 0 && !node.classList.contains('bt-legal')) node.classList.add('bt-unlift');
        if (opts.mark && opts.mark[key]) node.classList.add(opts.mark[key]);
        row.appendChild(node);
      }
      hand.appendChild(row);
    }
    return hand;
  }

  function legalKeys(g, p) {
    var out = [];
    if (g.isOver() || g.toPlay() !== p) return out;
    for (var s = 0; s < 4; s++) for (var r = 0; r < 13; r++) if (g.isLegal(p, s, r)) out.push(cardStr(s, r));
    return out;
  }

  // record of the play: one row per trick, cards in the order played
  var RECORD_KEY = 'bt-show-record';
  function recordShown() {
    try { return localStorage.getItem(RECORD_KEY) !== 'off'; } catch (e) { return true; }
  }
  // a "Play so far" block: header with a switch; the table only when switched on
  function recordBlock(g) {
    var box = el('div', 'bt-record');
    var head = el('div', 'bt-record-top');
    head.appendChild(el('span', 'bt-record-h', 'Play so far'));
    var lab = el('label', 'bt-switch');
    var cb = el('input'); cb.type = 'checkbox'; cb.checked = recordShown();
    lab.appendChild(cb);
    lab.appendChild(el('span', 'bt-switch-ui'));
    lab.appendChild(el('span', 'bt-switch-t', 'Show'));
    head.appendChild(lab);
    box.appendChild(head);
    if (cb.checked) box.appendChild(playRecord(g));
    else box.appendChild(el('p', 'bt-record-off', 'Hidden. Keep track of the play yourself.'));
    cb.addEventListener('change', function () {
      try { localStorage.setItem(RECORD_KEY, cb.checked ? 'on' : 'off'); } catch (e) {}
      document.dispatchEvent(new CustomEvent('bt-record-pref'));
    });
    return box;
  }

  function playRecord(g, firstTrick) {
    var wrap = el('div', 'bt-record-body');
    if (g.base) wrap.appendChild(el('p', 'bt-record-off', 'Tricks 1\u2013' + g.base + ' are not shown. North-South have won ' +
      g.baseNS + ' of them, East-West ' + (g.base - g.baseNS) + '.'));
    var tbl = el('table');
    var head = el('tr');
    ['', 'Lead', 'Cards in order', 'Won'].forEach(function (h) { head.appendChild(el('th', null, h)); });
    var thead = el('thead'); thead.appendChild(head); tbl.appendChild(thead);
    var body = el('tbody');
    var rows = g.tricks.map(function (t) { return { cards: t.cards, winner: t.winner }; });
    if (g.trick.length) rows.push({ cards: g.trick, winner: null, current: true });
    if (!rows.length) return wrap;
    rows.forEach(function (t, k) {
      if (k < (firstTrick || 0)) return;
      var tr = el('tr', t.current ? 'bt-rec-now' : (k === rows.length - 1 ? 'bt-rec-last' : null));
      tr.appendChild(el('td', 'bt-rec-n', String(g.base + k + 1)));
      tr.appendChild(el('td', 'bt-rec-seat', SEATS[t.cards[0].p]));
      var cells = el('td', 'bt-rec-cards');
      t.cards.forEach(function (c) {
        var span = el('span', 'bt-rec-card' + (t.winner === c.p ? ' bt-rec-win' : ''));
        span.appendChild(suitSym(c.s));
        span.appendChild(document.createTextNode(rankLabel(c.r)));
        span.setAttribute('aria-label', SEAT_NAME[c.p] + ' ' + SUIT_WORD[c.s] + ' ' + RANK_WORD[c.r]);
        cells.appendChild(span);
      });
      tr.appendChild(cells);
      tr.appendChild(el('td', 'bt-rec-seat', t.winner == null ? '' : SEATS[t.winner]));
      body.appendChild(tr);
    });
    tbl.appendChild(body);
    wrap.appendChild(tbl);
    return wrap;
  }

  function gameFrom(data, upto) {
    var deal = parseDeal(data.deal);
    var leader = data.leader ? seatIndex(data.leader) : (seatIndex(data.declarer) + 1) % 4;
    var g = new Game(deal, trumpOf(data), leader);
    if (data.offset) {
      g.base = data.offset.tricks || 0;
      g.ns = g.baseNS = data.offset.ns || 0;
      g.ew = data.offset.ew || 0;
    }
    var cards = playList(data);
    var n = upto == null ? cards.length : upto;
    for (var i = 0; i < n; i++) g.playStr(cards[i]);
    return g;
  }
  function playList(data) {
    return (data.play || []).join(' ').split(/\s+/).filter(Boolean);
  }
  function visibleSeats(list) {
    var v = [false, false, false, false];
    (list || SEATS).forEach(function (x) { v[seatIndex(x)] = true; });
    return v;
  }

  /* ---------- widget: static diagram ---------- */
  function Diagram(root, data) {
    var g = gameFrom(data);
    var t = renderTable({ game: g, visible: visibleSeats(data.show), badge: data.badge === false ? null : data, showTurn: !!data.showTurn, hideVoids: !!data.hideVoids, emptyVoids: !!data.emptyVoids });
    if (data.portrait) t.classList.add('bt-portrait');
    root.appendChild(t);
    if (data.caption) { var cap = el('p', 'bt-caption'); cap.appendChild(rich(data.caption)); root.appendChild(cap); }
  }

  /* ---------- widget: step-through replay ----------
     data.steps (optional): number of cards played at each step, with data.notes one per
     step; otherwise the first lead of trick startTrick + 1 and then the end of every trick.
     data.branch (optional): {prompt, options: [{label, play, steps?, notes, branch?}]}. At the
     last step of the main line the reader chooses how the play goes on; an option may end
     in a further choice. An option's steps count the cards from the start of that option;
     by default an option that ends in a choice is one step, otherwise one step per trick. */
  function Replay(root, data) {
    var start = data.startTrick || 0;
    var explicit = !!data.steps;
    var path = [];                 // option chosen at each choice point so far
    var steps = [], notes = [], choices = [], allCards = [], terminal = true;
    var i = 0;
    var useRecord = data.record !== false;
    var wrap = el('div', 'bt-replay bt-3col' + (useRecord ? '' : ' bt-norec'));
    var main = el('div', 'bt-main');
    var side = el('div', 'bt-side');
    var recCol = el('div', 'bt-rec-col');
    var stepper = el('div', 'bt-stepper');
    var prev = el('button', 'bt-btn bt-prev', '‹ Prev'); prev.type = 'button';
    var next = el('button', 'bt-btn bt-next', 'Next ›'); next.type = 'button';
    var info = el('div', 'bt-step-info');
    var holder = el('div', 'bt-holder');
    var noteBox = el('div', 'bt-note');
    var counter = el('div', 'bt-step-k');
    info.appendChild(counter);
    stepper.appendChild(prev); stepper.appendChild(info); stepper.appendChild(next);
    main.appendChild(holder); main.appendChild(stepper);
    side.appendChild(noteBox);
    if (useRecord) wrap.appendChild(recCol);
    wrap.appendChild(main); wrap.appendChild(side);
    root.appendChild(wrap);

    function trickEnds(from, total) {
      var out = [];
      for (var t = Math.floor(from / 4) + 1; t * 4 <= total; t++) out.push(t * 4);
      return out;
    }
    // walk the chosen path: cards, steps, notes, and where the choices are
    function build() {
      var node = data;
      allCards = []; steps = []; notes = []; choices = [];
      for (var d = 0; ; d++) {
        var base = allCards.length, own = playList(node), st;
        if (d === 0) st = explicit ? data.steps.slice() : [Math.min(start * 4 + 1, own.length)].concat(trickEnds(start * 4, own.length));
        else if (node.steps) st = node.steps.map(function (x) { return x + base; });
        else if (node.branch) st = [base + own.length];
        else st = trickEnds(base, base + own.length);
        allCards = allCards.concat(own);
        st.forEach(function (x, k) {
          steps.push(x);
          notes.push((node.notes || [])[k + (d === 0 && !explicit ? start : 0)] || '');
        });
        if (!node.branch) { terminal = true; break; }
        choices.push({ step: steps.length - 1, branch: node.branch, depth: d });
        if (d >= path.length) { terminal = false; break; }
        node = node.branch.options[path[d]];
      }
    }
    function cur() {
      var d = {};
      for (var k in data) d[k] = data[k];
      d.play = allCards;
      return d;
    }
    function choiceAt(k) {
      for (var j = 0; j < choices.length; j++) if (choices[j].step === k) return choices[j];
      return null;
    }

    var gen = 0;   // bumping this cancels a running animation

    function render(n, extra) {
      var o = { game: gameFrom(cur(), n), visible: visibleSeats(data.show), badge: data, footer: true };
      for (var k in extra) o[k] = extra[k];
      holder.innerHTML = '';
      holder.appendChild(renderTable(o));
    }
    function choiceBox(c) {
      var box = el('div', 'bt-choice');
      var q = el('p', 'bt-choice-q'); q.appendChild(rich(c.branch.prompt)); box.appendChild(q);
      var opts = el('div', 'bt-options');
      c.branch.options.forEach(function (o, j) {
        var picked = path[c.depth] === j;
        var b = el('button', 'bt-opt' + (picked ? ' bt-chosen' : '')); b.type = 'button';
        b.appendChild(rich(o.label));
        b.setAttribute('aria-pressed', picked ? 'true' : 'false');
        b.addEventListener('click', function () { choose(c, j); });
        opts.appendChild(b);
      });
      box.appendChild(opts);
      return box;
    }
    // at the end of a line: what East chose, and a way back to the first choice
    function endBox() {
      var box = el('div', 'bt-lines');
      var t = el('p');
      t.appendChild(el('span', 'bt-note-k', 'This line'));
      t.appendChild(document.createTextNode(' '));
      var node = data, parts = [];
      path.forEach(function (j) { node = node.branch.options[j]; parts.push(node.label); });
      // "He discards (…)", "He ruffs (…)" read as "East discards (…), then ruffs (…)."
      if (parts.every(function (x) { return /^He /.test(x); }))
        parts = parts.map(function (x, k) { return (k ? '' : 'East ') + x.slice(3); });
      t.appendChild(rich(parts.join(', then ') + '.'));
      box.appendChild(t);
      var b = el('button', 'bt-linkbtn'); b.type = 'button';
      b.textContent = choices.length > 1 ? 'Go back to the first choice' : 'Go back to the choice';
      b.addEventListener('click', function () { i = choices[0].step; draw(); });
      box.appendChild(b);
      return box;
    }
    function drawText() {
      var g = gameFrom(cur(), steps[i]);
      prev.disabled = i === 0; next.disabled = i === steps.length - 1;
      counter.textContent = 'Step ' + (i + 1) + (terminal ? ' of ' + steps.length : '');
      noteBox.innerHTML = '';
      notes[i].split(/\n\n/).forEach(function (para) {
        if (!para) return;
        var pEl = el('p'); pEl.appendChild(rich(para)); noteBox.appendChild(pEl);
      });
      var c = choiceAt(i);
      if (c) noteBox.appendChild(choiceBox(c));
      else if (terminal && choices.length && i === steps.length - 1) noteBox.appendChild(endBox());
      recCol.innerHTML = '';
      if (useRecord) recCol.appendChild(recordBlock(g));
    }
    document.addEventListener('bt-record-pref', function () { drawText(); });
    function draw() { gen++; render(steps[i], {}); drawText(); }

    // step forward: sweep the finished trick away, then play the next cards one at a time
    function forward() {
      var from = steps[i], to = steps[i + 1];
      i++;
      var my = ++gen, seq = [];
      if (from > 0 && from % 4 === 0) seq.push({ n: from, o: { sweep: true }, d: T.sweep });
      for (var k = from + 1; k <= to; k++) {
        seq.push({ n: k, o: { enter: 1, noWinner: true }, d: T.card });
        if (k % 4 === 0 && k < to) {      // a trick finishes inside this step
          seq.push({ n: k, o: {}, d: T.hold });
          seq.push({ n: k, o: { sweep: true }, d: T.sweep });
        }
      }
      seq.push({ n: to, o: {}, d: 0 });
      drawText();
      (function run(j) {
        if (my !== gen) return;
        render(seq[j].n, seq[j].o);
        if (j + 1 < seq.length) setTimeout(function () { run(j + 1); }, seq[j].d);
      })(0);
    }
    // choose (or change) the option at a choice point, then play it
    function choose(c, j) {
      path = path.slice(0, c.depth).concat([j]);
      build();
      i = c.step;
      gen++; render(steps[i], {});
      forward();
    }
    prev.addEventListener('click', function () { if (i > 0) { i--; draw(); } });
    next.addEventListener('click', function () { if (i < steps.length - 1) forward(); });
    wrap.tabIndex = 0;
    wrap.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowRight') { next.click(); e.preventDefault(); }
      if (e.key === 'ArrowLeft') { prev.click(); e.preventDefault(); }
    });
    build();
    draw();
  }

  /* ---------- widget: questions ---------- */
  function Quiz(root, data) {
    var qs = data.questions || [], i = 0, n = 0;
    if (data.table != null) {
      var row = el('div', 'bt-split'), left = el('div', 'bt-main'), right = el('div', 'bt-side');
      var g0 = gameFrom(data, data.table * 4);
      left.appendChild(renderTable({ game: g0, visible: visibleSeats(data.show), badge: data, footer: true }));
      row.appendChild(left); row.appendChild(right); root.appendChild(row);
      while (i < qs.length && qs[i].type !== 'card') { right.appendChild(question(qs[i], ++n)); i++; }
    }
    for (; i < qs.length; i++) root.appendChild(question(qs[i], ++n));

    function question(q, num) {
      var box = el('div', 'bt-q');
      var text = el('div');
      var head = el('div', 'bt-q-head');
      head.appendChild(el('span', 'bt-q-n', 'Question ' + num));
      text.appendChild(head);
      if (q.intro) q.intro.split(/\n\n/).forEach(function (para) { var pEl = el('p', 'bt-q-intro'); pEl.appendChild(rich(para)); text.appendChild(pEl); });
      var prompt = el('p', 'bt-q-text'); prompt.appendChild(rich(q.text)); text.appendChild(prompt);
      var fb = makeFeedback();
      if (q.type === 'card') {
        var row = el('div', 'bt-split'), left = el('div', 'bt-main'), right = el('div', 'bt-side');
        right.appendChild(text); right.appendChild(fb.wrapEl);
        row.appendChild(left); row.appendChild(right); box.appendChild(row);
        cardQuestion(left, q, data, fb);
      } else {
        box.appendChild(text);
        choiceQuestion(box, q, fb);
        box.appendChild(fb.wrapEl);
      }
      return box;
    }

    if (data.reveal) {
      var btn = el('button', 'bt-btn', data.reveal.label || 'Show the whole hand'); btn.type = 'button';
      var holder = el('div', 'bt-solution');
      btn.addEventListener('click', function () {
        btn.remove();
        var d = {};
        for (var k in data.reveal) d[k] = data.reveal[k];
        d.deal = data.deal; d.contract = data.contract; d.declarer = data.declarer; d.play = data.reveal.play || data.play;
        var box = el('div', 'bt'); holder.appendChild(box);
        Replay(box, d);
      });
      root.appendChild(btn); root.appendChild(holder);
    }
  }

  // feedback box that slides open instead of appearing at full height at once
  function makeFeedback() {
    var wrap = el('div', 'bt-fb'), clip = el('div', 'bt-fb-clip'), box = el('div', 'bt-feedback');
    clip.appendChild(box); wrap.appendChild(clip);
    box.wrapEl = wrap;
    return box;
  }
  function showFeedback(fb, ok, text) {
    fb.innerHTML = '';
    fb.className = 'bt-feedback ' + (ok ? 'bt-ok' : 'bt-no');
    var lead = el('strong', null, ok ? 'Right. ' : 'Not quite. ');
    var pEl = el('p'); pEl.appendChild(lead); pEl.appendChild(rich(text || ''));
    fb.appendChild(pEl);
    if (fb.wrapEl) fb.wrapEl.classList.add('bt-open');
  }

  function choiceQuestion(box, q, fb) {
    var opts = el('div', 'bt-options');
    q.options.forEach(function (o, k) {
      var b = el('button', 'bt-opt'); b.type = 'button'; b.appendChild(rich(o));
      b.addEventListener('click', function () {
        var ok = k === q.answer;
        Array.prototype.forEach.call(opts.children, function (x) { x.classList.remove('bt-picked-no'); });
        b.classList.add(ok ? 'bt-picked-ok' : 'bt-picked-no');
        if (ok) Array.prototype.forEach.call(opts.children, function (x) { x.disabled = true; });
        showFeedback(fb, ok, ok ? q.explain : (q.wrong && q.wrong[k]) || 'Try again.');
      });
      opts.appendChild(b);
    });
    box.appendChild(opts);
  }

  function cardQuestion(box, q, data, fb) {
    var g = gameFrom(data, q.after * 4);
    var holder = el('div', 'bt-holder');
    var solved = false, mark = {}, lastLegal = [];
    function draw() {
      var legal = solved ? [] : legalKeys(g, g.toPlay());
      holder.innerHTML = '';
      holder.appendChild(renderTable({
        game: g, visible: visibleSeats(q.show || data.show), badge: data, showTurn: true, mark: mark,
        clickSeats: [g.toPlay()], unlift: lastLegal.filter(function (k) { return legal.indexOf(k) < 0; }),
        footer: true, upcoming: true,
        clickable: solved ? null : { p: g.toPlay(), onPick: pick }
      }));
      lastLegal = legal;
    }
    function pick(s, r) {
      var key = cardStr(s, r);
      var ok = q.correct.indexOf(key) >= 0;
      mark = {}; mark[key] = ok ? 'bt-mark-ok' : 'bt-mark-no';
      if (ok) solved = true;
      showFeedback(fb, ok, ok ? q.explain : (q.feedback && q.feedback[key]) || q.otherwise || 'Try again.');
      draw();
    }
    draw();
    box.appendChild(holder);
  }

  /* ---------- widget: one board, the hand told in stages ----------
     stages: [{after, intro, questions, next}, ..., {walk: true, start, show, notes}]
     The board stays put; the right-hand column changes, and moving on plays
     the next tricks on the same board, card by card. */
  function Story(root, data) {
    var stages = data.stages || [];
    var cards = playList(data);
    var wrap = el('div', 'bt-split bt-story');
    var main = el('div', 'bt-main'), side = el('div', 'bt-side');
    var holder = el('div', 'bt-holder'), under = el('div', 'bt-under');
    main.appendChild(holder); main.appendChild(under);
    wrap.appendChild(main); wrap.appendChild(side);
    root.appendChild(wrap);

    var si = 0, n = 0, gen = 0, qn = 0, animating = false;
    var cq = null, lastLegal = [], eng = null;
    var decl = seatIndex(data.declarer);

    function render(extra) {
      var st = stages[si] || {};
      if (eng) {
        var reveal = eng.finished && !eng.stopped;
        var e = eng.tableOpts();
        e.visible = visibleSeats(reveal ? SEATS : (st.show || data.show));
        e.badge = data; e.footer = true; e.upcoming = true;
        e.clickSeats = [decl, (decl + 2) % 4];
        for (var x in extra) e[x] = extra[x];
        holder.innerHTML = '';
        holder.appendChild(renderTable(e));
        return;
      }
      var g = gameFrom(data, n);
      var canClick = !!(cq && !cq.solved && !animating);
      var legal = canClick ? legalKeys(g, g.toPlay()) : [];
      var o = {
        game: g, visible: visibleSeats(st.show || data.show), badge: data,
        footer: true, upcoming: !!cq, clickSeats: [decl, (decl + 2) % 4],
        showTurn: canClick, mark: cq ? cq.mark : null,
        unlift: lastLegal.filter(function (k) { return legal.indexOf(k) < 0; }),
        clickable: canClick ? { p: g.toPlay(), onPick: pickCard } : null
      };
      lastLegal = legal;
      for (var k in extra) o[k] = extra[k];
      holder.innerHTML = '';
      holder.appendChild(renderTable(o));
    }

    // play cards n+1 .. to on the board, sweeping each finished trick toward its winner
    function animateTo(to, done) {
      var my = ++gen, seq = [];
      for (var k = n + 1; k <= to; k++) {
        if ((k - 1) % 4 === 0 && k > 1) seq.push({ n: k - 1, o: { sweep: true }, d: T.sweep });
        seq.push({ n: k, o: { enter: 1, noWinner: true }, d: T.card });
        if (k % 4 === 0 && k < to) seq.push({ n: k, o: {}, d: Math.round(T.hold * 0.6) });
      }
      animating = true;
      (function run(j) {
        if (my !== gen) return;
        if (j >= seq.length) { animating = false; n = to; render({}); if (done) done(); return; }
        n = seq[j].n; render(seq[j].o);
        setTimeout(function () { run(j + 1); }, seq[j].d);
      })(0);
    }

    function paragraphs(parent, txt, cls) {
      (txt || '').split(/\n\n/).forEach(function (para) {
        if (!para) return;
        var pEl = el('p', cls); pEl.appendChild(rich(para)); parent.appendChild(pEl);
      });
    }

    function question(q) {
      var box = el('div', 'bt-q');
      var head = el('div', 'bt-q-head'); head.appendChild(el('span', 'bt-q-n', 'Question ' + (++qn)));
      box.appendChild(head);
      paragraphs(box, q.intro, 'bt-q-intro');
      var prompt = el('p', 'bt-q-text'); prompt.appendChild(rich(q.text)); box.appendChild(prompt);
      var fb = makeFeedback();
      if (q.type === 'card') cq = { q: q, fb: fb, solved: false, mark: {} };
      else choiceQuestion(box, q, fb);
      box.appendChild(fb.wrapEl);
      return box;
    }
    function pickCard(s, r) {
      var key = cardStr(s, r), q = cq.q, ok = q.correct.indexOf(key) >= 0;
      cq.mark = {}; cq.mark[key] = ok ? 'bt-mark-ok' : 'bt-mark-no';
      if (ok) cq.solved = true;
      showFeedback(cq.fb, ok, ok ? q.explain : (q.feedback && q.feedback[key]) || q.otherwise || 'Try again.');
      render({});
    }

    function nextButton(k, st, parent) {
      if (k + 1 >= stages.length) return;
      var nb = el('button', 'bt-btn bt-continue', (st.next || 'Continue') + ' ›'); nb.type = 'button';
      nb.addEventListener('click', function () { nb.disabled = true; enterStage(k + 1, true); });
      parent.appendChild(nb);
    }

    function enterStage(k, animate) {
      if (eng) { eng.stop(); n = eng.g.tricks.length * 4 + eng.g.trick.length; eng = null; }
      si = k; cq = null;
      var st = stages[k];
      side.innerHTML = ''; under.innerHTML = '';
      var body = el('div', 'bt-stage bt-appear');
      side.appendChild(body);
      if (st.walk) { walkStage(st, body); return; }
      if (st.play) { playStage(k, st, body); return; }
      paragraphs(body, st.intro, 'bt-q-intro');
      function showQuestions() {
        var qbox = el('div', 'bt-appear');
        (st.questions || []).forEach(function (q) { qbox.appendChild(question(q)); });
        nextButton(k, st, qbox);
        body.appendChild(qbox);
        render({});
      }
      var target = (st.after || 0) * 4;
      if (animate && target > n) { render({}); animateTo(target, showQuestions); }
      else { gen++; n = target; showQuestions(); }
    }

    // you finish the hand yourself from the current position; defenders play double-dummy
    function playStage(k, st, body) {
      var need = levelOf(data) + 6, startN = n;
      paragraphs(body, st.intro, 'bt-q-intro');
      var panel = el('div', 'bt-panel'), status = el('div', 'bt-status'), tally = el('div', 'bt-tally');
      tally.appendChild(el('p', null, 'You need ' + need + ' tricks in all.'));
      panel.appendChild(status); panel.appendChild(tally);
      var result = el('div', 'bt-result');
      var bar = el('div', 'bt-bar');
      var again = el('button', 'bt-btn', 'Start again from here'); again.type = 'button';
      bar.appendChild(again);
      nextButton(k, st, bar);
      body.appendChild(panel); body.appendChild(bar); body.appendChild(result);
      eng = new PlayEngine({
        trump: trumpOf(data), need: need,
        makeGame: function () { return gameFrom(data, startN); },
        render: function (extra) {
          render(extra);
          panel.classList.toggle('bt-yours', !eng.finished && !eng.busy);
          status.textContent = eng.statusText();
        },
        end: function (info) {
          result.className = 'bt-result ' + (info.made ? 'bt-ok' : 'bt-no');
          result.innerHTML = '';
          var pEl = el('p');
          pEl.appendChild(rich(info.made ? (st.success || '**' + contractLabel(data) + ' made.**') : endMessage(info, { contract: data.contract }, need)));
          result.appendChild(pEl);
          render({});
          panel.classList.remove('bt-yours');
          status.textContent = eng.statusText();
        }
      });
      again.addEventListener('click', function () { result.innerHTML = ''; result.className = 'bt-result'; eng.reset(); });
      eng.reset();
    }

    function walkStage(st, body) {
      var steps = [Math.min(1, cards.length)];
      for (var t = 1; t * 4 <= cards.length; t++) steps.push(t * 4);
      var i = Math.max(0, Math.min(st.start || 0, steps.length - 1));
      var notes = st.notes || [];
      paragraphs(body, st.intro, 'bt-q-intro');
      var noteBox = el('div', 'bt-note');
      body.appendChild(noteBox);
      var stepper = el('div', 'bt-stepper');
      var prev = el('button', 'bt-btn bt-prev', '‹ Prev'); prev.type = 'button';
      var next = el('button', 'bt-btn bt-next', 'Next ›'); next.type = 'button';
      var info = el('div', 'bt-step-info'), counter = el('div', 'bt-step-k');
      info.appendChild(counter);
      stepper.appendChild(prev); stepper.appendChild(info); stepper.appendChild(next);
      under.appendChild(stepper);
      function text() {
        prev.disabled = i === 0; next.disabled = i === steps.length - 1;
        counter.textContent = 'Step ' + (i + 1) + ' of ' + steps.length;
        noteBox.innerHTML = '';
        paragraphs(noteBox, notes[i] || '');
      }
      prev.addEventListener('click', function () { if (i > 0) { i--; gen++; animating = false; n = steps[i]; render({}); text(); } });
      next.addEventListener('click', function () { if (i < steps.length - 1) { i++; text(); animateTo(steps[i]); } });
      gen++; n = steps[i]; render({}); text();
    }

    enterStage(0, false);
  }

  /* ---------- play engine: you play North-South, the defenders play double-dummy ----------
     cfg: makeGame(), need (N-S tricks for the contract), trump, render(extra), end(info)
     Once a card of yours makes the contract impossible against best defence, the
     current trick is finished and the attempt stops (info.early = true). */
  function PlayEngine(cfg) { this.cfg = cfg; this.solver = new Solver(cfg.trump); this.gen = 0; }
  PlayEngine.prototype.later = function (ms, fn) {
    var self = this, my = this.gen;
    setTimeout(function () { if (my === self.gen) fn(); }, ms);
  };
  PlayEngine.prototype.reset = function () {
    this.gen++;
    this.g = this.cfg.makeGame();
    this.busy = false; this.finished = false; this.stopped = false;
    this.cleared = false; this.doomed = false; this.lastLegal = [];
    this.continueTurn();
  };
  PlayEngine.prototype.stop = function () { this.gen++; };
  PlayEngine.prototype.tableOpts = function () {
    var g = this.g, active = !this.finished && !this.busy;
    var legal = active ? legalKeys(g, g.toPlay()) : [];
    var o = {
      game: g, showTurn: active,
      hideTrick: this.cleared && g.trick.length === 0,
      unlift: this.lastLegal.filter(function (k) { return legal.indexOf(k) < 0; }),
      clickable: active ? { p: g.toPlay(), onPick: this.userPick.bind(this) } : null
    };
    this.lastLegal = legal;
    return o;
  };
  PlayEngine.prototype.userPick = function (s, r) {
    if (this.busy || this.finished) return;
    this.playCard(s, r, true);
  };
  PlayEngine.prototype.playCard = function (s, r, byUser) {
    var self = this, g = this.g;
    g.play(s, r);
    this.cleared = false; this.busy = true;
    if (byUser && !this.doomed && !g.isOver()) this.doomed = !this.solver.canMake(g, this.cfg.need - g.ns);
    this.cfg.render({ enter: 1, noWinner: true });
    if (g.trick.length) { this.later(T.card, function () { self.continueTurn(); }); return; }
    this.later(T.card, function () {
      self.cfg.render({});
      if (g.isOver()) { self.end(false); return; }
      if (self.doomed) { self.end(true); return; }
      self.later(T.hold, function () {
        self.cfg.render({ sweep: true });
        self.later(T.sweep, function () { self.cleared = true; self.continueTurn(); });
      });
    });
  };
  PlayEngine.prototype.continueTurn = function () {
    var self = this, g = this.g;
    if (g.isOver()) { this.end(false); return; }
    if (g.toPlay() % 2 === 0) { this.busy = false; this.cfg.render({}); return; }
    this.busy = true; this.cfg.render({});
    this.later(T.think, function () {
      if (g.toPlay() % 2 !== 1) return;
      var c = self.solver.defenderCard(g, self.cfg.need - g.ns);
      self.playCard(c.s, c.r, false);
    });
  };
  // the most tricks North-South can still end up with, against best defence
  PlayEngine.prototype.bestTotal = function () {
    var g = this.g, left = g.isOver() ? 0 : g.cardsLeft(), lo = 0, hi = left;
    while (lo < hi) { var m = (lo + hi + 1) >> 1; if (this.solver.canMake(g, m)) lo = m; else hi = m - 1; }
    return g.ns + lo;
  };
  PlayEngine.prototype.end = function (early) {
    this.finished = true; this.busy = false; this.stopped = early;
    this.cfg.end({ early: early, made: this.g.ns >= this.cfg.need, ns: this.g.ns, best: early ? this.bestTotal() : this.g.ns });
  };
  PlayEngine.prototype.statusText = function () {
    var g = this.g;
    if (this.stopped) return 'The contract can no longer be made.';
    if (this.finished) return 'Hand over.';
    if (this.busy) return (g.toPlay() % 2 === 1 && g.trick.length) ? SEAT_NAME[g.toPlay()] + ' to play…' : ' ';
    return g.toPlay() === 0 ? 'Your turn: play from dummy.' : 'Your turn: play from your hand.';
  };
  // message shown when an attempt ends
  function endMessage(info, data, need) {
    var c = contractLabel(data);
    if (info.made) return data.success || ('**' + c + ' made.**');
    if (info.early) return '**' + c + ' can no longer be made.** Against the best defence the most you can now take is ' +
      info.best + ' tricks, so there is no point playing on. Start again' + (data.solution ? ', or look at the solution.' : '.');
    return 'Down ' + (need - info.ns) + ': ' + info.ns + ' tricks. ' + (data.failure || 'Start again.');
  }
  function contractLabel(data) {
    var m = /^(\d)(NT|[SHDC])/i.exec(data.contract);
    return m[1] + (m[2].toUpperCase() === 'NT' ? 'NT' : SYM_CHARS.charAt(SUITS.indexOf(m[2].toUpperCase())));
  }

  function closeButton(label, onClose) {
    var b = el('button', 'bt-close', '\u00d7'); b.type = 'button';
    b.setAttribute('aria-label', label); b.title = label;
    b.addEventListener('click', onClose);
    return b;
  }

  /* ---------- widget: play it out ---------- */
  function Play(root, data) {
    var need = levelOf(data) + 6;
    var pre = playList({ play: data.pre });
    var hints = data.hints || (data.hint ? [data.hint] : []);
    var attempts = 0, hintsSeen = 0;
    var wrap = el('div', 'bt-play bt-3col');
    var main = el('div', 'bt-main');
    var side = el('div', 'bt-side');
    var recCol = el('div', 'bt-rec-col');
    var holder = el('div', 'bt-holder');
    var status = el('div', 'bt-status');
    var bar = el('div', 'bt-bar');
    var restart = el('button', 'bt-btn', 'Start again'); restart.type = 'button';
    var hintB = el('button', 'bt-btn', 'Hint'); hintB.type = 'button';
    var solB = el('button', 'bt-btn', 'Show solution'); solB.type = 'button';
    bar.appendChild(restart); if (hints.length) bar.appendChild(hintB); if (data.solution) bar.appendChild(solB);
    var hintBox = el('div', 'bt-hint');
    var tally = el('div', 'bt-tally');
    var result = el('div', 'bt-result');
    var record = el('div');
    var panel = el('div', 'bt-panel');
    var solHolder = el('div', 'bt-solution');
    main.appendChild(holder);
    panel.appendChild(status); panel.appendChild(tally);
    side.appendChild(panel); side.appendChild(bar); side.appendChild(result); side.appendChild(hintBox);
    recCol.appendChild(record);
    wrap.appendChild(recCol); wrap.appendChild(main); wrap.appendChild(side);
    root.appendChild(wrap);
    root.appendChild(solHolder);

    function makeGame() {
      var g = gameFrom({ deal: data.deal, contract: data.contract, declarer: data.declarer, leader: data.leader, offset: data.offset, play: [] });
      pre.forEach(function (c) { g.playStr(c); });
      return g;
    }
    var g0 = makeGame();
    var still = need - g0.ns, left = 13 - g0.base - g0.tricks.length;
    var eng = new PlayEngine({
      trump: trumpOf(data), need: need,
      makeGame: makeGame,
      render: draw,
      end: function (info) {
        result.className = 'bt-result ' + (info.made ? 'bt-ok' : 'bt-no');
        result.innerHTML = '';
        var pEl = el('p'); pEl.appendChild(rich(endMessage(info, data, need)));
        result.appendChild(pEl);
        draw({});
      }
    });

    function draw(extra) {
      var reveal = eng.finished && !eng.stopped;
      var o = eng.tableOpts();
      o.visible = reveal ? [true, true, true, true] : [true, false, true, false];
      o.badge = data; o.footer = true; o.upcoming = true;
      o.clickSeats = reveal ? [] : [0, 2];
      for (var k in extra) o[k] = extra[k];
      holder.innerHTML = '';
      holder.appendChild(renderTable(o));

      tally.innerHTML = '';
      var t1 = el('p');
      t1.appendChild(el('strong', null, 'You need ' + need + ' tricks.'));
      if (data.offset) {
        t1.appendChild(document.createTextNode(still === left ? ' That is all ' + left + ' of the tricks still to be played.'
          : ' That is ' + still + ' of the ' + left + ' tricks still to be played.'));
      }
      tally.appendChild(t1);
      if (attempts > 0) tally.appendChild(el('p', 'bt-muted', 'Attempt ' + (attempts + 1)));
      panel.classList.toggle('bt-yours', !eng.finished && !eng.busy);
      status.textContent = eng.statusText();
      drawRecord();
    }
    function drawRecord() { record.innerHTML = ''; record.appendChild(recordBlock(eng.g)); }
    document.addEventListener('bt-record-pref', function () { if (eng.g) drawRecord(); });

    restart.addEventListener('click', function () {
      attempts++;
      result.innerHTML = ''; result.className = 'bt-result';
      eng.reset();
    });
    // hints are revealed one at a time; closing the box keeps the ones already seen
    function drawHints() {
      hintBox.innerHTML = '';
      hintBox.appendChild(closeButton(hints.length > 1 ? 'Close the hints' : 'Close the hint', function () { hintBox.innerHTML = ''; }));
      for (var k = 0; k < hintsSeen; k++) {
        var pEl = el('p', k === hintsSeen - 1 && k > 0 ? 'bt-appear' : null);
        pEl.appendChild(el('strong', null, hints.length > 1 ? 'Hint ' + (k + 1) + ' of ' + hints.length + '. ' : 'Hint. '));
        pEl.appendChild(rich(hints[k]));
        hintBox.appendChild(pEl);
      }
      if (hintsSeen < hints.length) {
        var more = el('button', 'bt-btn bt-more', 'Next hint'); more.type = 'button';
        more.addEventListener('click', function () { hintsSeen++; drawHints(); hintBox.querySelector('.bt-close').focus(); });
        hintBox.appendChild(more);
      }
    }
    hintB.addEventListener('click', function () { if (!hintsSeen) hintsSeen = 1; drawHints(); });
    // the solution replaces the board in place; the × brings your attempt back as you left it
    function keepInView() {
      var top = root.getBoundingClientRect().top;
      if (top < 0) root.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    solB.addEventListener('click', function () {
      var d = {};
      for (var k in data.solution) d[k] = data.solution[k];
      d.deal = data.deal; d.contract = data.contract; d.declarer = data.declarer;
      d.leader = data.leader; d.offset = data.offset;
      solHolder.innerHTML = '';
      var head = el('div', 'bt-sol-top');
      head.appendChild(el('h4', 'bt-sol-h', 'Solution'));
      var back = closeButton('Close the solution and go back to your attempt', function () {
        solHolder.innerHTML = ''; wrap.hidden = false;
        keepInView();
        solB.focus();
      });
      head.appendChild(back);
      solHolder.appendChild(head);
      var box = el('div', 'bt'); solHolder.appendChild(box);
      Replay(box, d);
      wrap.hidden = true;
      keepInView();
      back.focus();
    });
    eng.reset();
  }

  /* ---------- boot ---------- */
  var KINDS = { diagram: Diagram, replay: Replay, quiz: Quiz, story: Story, play: Play };
  function boot() {
    var main = document.querySelector('main');
    if (main) colorizeText(main);
    var nodes = document.querySelectorAll('.bt[data-src]');
    Array.prototype.forEach.call(nodes, function (node) {
      try {
        var src = document.getElementById(node.getAttribute('data-src'));
        var data = JSON.parse(src.textContent);
        KINDS[node.getAttribute('data-kind')](node, data);
      } catch (err) {
        node.appendChild(el('p', 'bt-error', 'This diagram could not be drawn: ' + err.message));
        if (window.console) console.error(err);
      }
    });
  }

  var api = { parseDeal: parseDeal, Game: Game, Solver: Solver, parseCard: parseCard, cardStr: cardStr };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') {
    window.BridgeTable = api;
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
    else boot();
  }
})();
