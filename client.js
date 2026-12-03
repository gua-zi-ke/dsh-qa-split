/**
 * Browser half of "问答双栏".
 *
 * The product renders a conversation as one flat column of rows, each row
 * carrying `data-chat-turn`. This module re-lays that same column as a two-track
 * grid — user-authored rows in the question track, every other row of the turn
 * in the answer track — and paints one coloured frame around each turn. A
 * draggable divider in `shell.overlay` moves the ratio between the tracks, and
 * the "fold older answers" option reuses the product's own `hidden="until-found"`
 * marker to tuck a finished turn's final answer away.
 *
 * Everything here is decoration: recorded session state, the stored transcript,
 * and the product's own fold markers are never changed, and turning the view off
 * restores every attribute this module wrote.
 */
window.__ModuleLoader__.load({
  id: '@local/dsh-qa-split',
  factory(require) {
    var React = require('react');
    var h = React.createElement;
    // The platform table seeds react-dom for the shipped UI; if it is ever
    // absent the menu still renders in place (fixed positioning).
    var ReactDOM = (function () {
      try {
        return require('react-dom');
      } catch (error) {
        return null;
      }
    })();

    var NS = 'qa-split';
    var STORAGE_KEY = 'dsh.qa-split/v1';
    var FLOW_ANCHOR = '[data-slot="conversation.chat.flow"]';
    /**
     * Flow kinds shown in the question track. A steering message is an
     * interjection sent while the answer was running: it belongs to the answer
     * track so the turn keeps one prompt and folds as a whole.
     */
    var QUESTION_KINDS = { user: true };
    var DEFAULT_RATIO = 0.38;
    var MIN_RATIO = 0.18;
    var MAX_RATIO = 0.82;
    /** Space above the first row of a turn, and the frame's own outward padding. */
    var TURN_GAP = 26;
    /** Full re-layout cadence while text streams; the tail follows every frame. */
    var FULL_PASS_MS = 120;
    var FRAME_PAD = 7;
    /** Below this transcript width the two tracks stop being readable. */
    var MIN_SPLIT_WIDTH = 480;

    var DICT = {
      zh: {
        'nav.label': '问答双栏',
        'nav.on': '问答双栏：开（左键关闭，右键设置）',
        'nav.off': '问答双栏：关（左键开启，右键设置）',
        'settings.split.title': '问答双栏',
        'settings.split.desc': '左栏是你的提问，右栏是对应的回答；拖动中间的分割线可以调整两栏宽度。',
        'settings.wide.title': '双栏填满宽度',
        'settings.wide.desc': '双栏开启时，会话列不再受宿主的阅读宽度限制，两栏铺满窗口两侧的空白；关闭则回到居中的阅读宽度。',
        'settings.fold.title': '折叠旧回答',
        'settings.fold.desc': '已完成且不是最新一轮的回答会收起，只保留该轮的过程摘要行；点开摘要行即可恢复。',
        'divider.label': '拖动调整问答两栏宽度',
        'reveal.label': '展开或收起这一回合',
      },
      en: {
        'nav.label': 'Q&A split',
        'nav.on': 'Q&A split: on (left click turns it off, right click opens settings)',
        'nav.off': 'Q&A split: off (left click turns it on, right click opens settings)',
        'settings.split.title': 'Q&A split view',
        'settings.split.desc': 'Your question sits in the left column and its answer in the right one; drag the divider to resize both.',
        'settings.wide.title': 'Fill the window width',
        'settings.wide.desc': 'While the split view is on, lets the transcript ignore the host reading width so both columns use the empty space at the sides; turn it off to return to the centered width.',
        'settings.fold.title': 'Fold older answers',
        'settings.fold.desc': 'A finished turn that is not the latest keeps only its process summary row; open that row to read the answer again.',
        'divider.label': 'Drag to resize the question and answer columns',
        'reveal.label': 'Expand or collapse this turn',
      },
    };

    // ---------------------------------------------------------------- styles

    /** The conversation column, flagged either on itself or on its scroll host. */
    var COL = ':is([data-chat-flow][data-qa-split],[data-qa-split] [data-chat-flow])';
    var COL_WIDE = ':is([data-chat-flow][data-qa-wide],[data-qa-wide] [data-chat-flow])';

    var CSS = [
      // The flow column becomes a two-track grid.
      COL_WIDE + '{max-width:none!important;width:100%!important;}',
      COL + '{display:grid!important;',
      'grid-template-columns:var(--dsh-qa-ratio,38%) minmax(0,1fr)!important;',
      'column-gap:16px!important;row-gap:0!important;align-items:start!important;}',
      COL + '>[data-qa-layer]{position:absolute;inset:0;',
      'pointer-events:none;z-index:0;}',
      // Question track: rows the person wrote. Descendant selectors so a
      // display:contents wrapper with any name still yields grid items; a
      // non-item row ignores the declaration.
      COL + ' [data-chat-flow-kind="user"],',
      COL + ' [data-submission-echo]{grid-column:1!important;}',
      COL + ' [data-chat-turn]:not([data-chat-flow-kind="user"]),',
      COL + ' [data-pending-steering]',
      '{grid-column:2!important;}',
      // Anything under the column that is not a turn row (history control, hints, status).
      COL + '>:not([data-qa-layer]):not([data-chat-turn])',
      '{grid-column:1/-1!important;}',
      // Only an answer that actually carries a table becomes a scroll container:
      // making every row one let a streaming reflow toggle a scrollbar and move
      // the frame edge.
      COL + ' [data-chat-flow-kind="assistant-step"]{min-width:0;}',
      COL + ' [data-chat-flow-kind="assistant-step"]:has(table){overflow-x:auto;}',
      // Breathing room between turns.
      COL + ' [data-qa-turn-start]{margin-top:'+TURN_GAP+'px!important;}',
      // One frame per turn, alternating two stable accent tints.
      '[data-qa-frame]{position:absolute;box-sizing:border-box;pointer-events:none;',
      'overflow:hidden;border:1.5px solid var(--dsw-alias-brand-primary);border-radius:14px;}',
      // The split divider lives inside each frame, so it never draws over the
      // empty space above the first card or below the last one.
      '[data-qa-frame]:after{content:"";position:absolute;top:0;bottom:0;',
      'left:calc(' + FRAME_PAD + 'px + var(--dsh-qa-divider-x,260px));width:1px;',
      'background:var(--dsw-alias-border-l4);}',
      '[data-chat-flow][data-qa-dragging] [data-qa-frame]:after{',
      'background:var(--dsw-alias-brand-primary);width:2px;margin-left:-0.5px;}',
      '[data-qa-reveal]{position:absolute;z-index:1;pointer-events:auto;padding:0;',
      'border:0;border-radius:8px;background:transparent;cursor:pointer;}',
      '[data-qa-reveal]:hover{background:color-mix(in oklab,var(--dsw-alias-brand-primary) 8%,transparent);}',
      '[data-qa-reveal]:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);}',
      '[data-qa-frame][data-qa-tone="b"]{border-color:color-mix(in oklab,var(--dsw-alias-brand-primary) 55%,transparent);}',
      '[data-qa-frame][data-qa-tone="a"]{border-color:color-mix(in oklab,var(--dsw-alias-brand-primary) 80%,transparent);}',
      // A transparent drag strip over the column gap, with one grip pill; the
      // visible boundary is drawn by the frames themselves.
      '.dsh-qa-divider{position:fixed;z-index:40;width:0;padding:0;margin:0;border:0;',
      'background:transparent;cursor:col-resize;touch-action:none;pointer-events:auto;outline:none;}',
      '.dsh-qa-divider:before{content:"";position:absolute;left:-3px;top:50%;',
      'transform:translateY(-50%);width:6px;height:44px;border-radius:999px;',
      'background:var(--dsw-alias-border-l3);opacity:.45;',
      'transition:opacity .12s ease,background .12s ease;}',
      '.dsh-qa-divider:after{content:"";position:absolute;top:0;bottom:0;left:-6px;right:-6px;}',
      '.dsh-qa-divider:hover:before,.dsh-qa-divider:focus-visible:before,.dsh-qa-divider[data-dragging]:before',
      '{opacity:1;background:var(--dsw-alias-brand-primary);}',
      // Sidebar entry.
      '.dsh-qa-nav{display:inline-flex;align-items:center;justify-content:center;gap:6px;',
      'height:28px;min-width:28px;padding:0 6px;border:0;border-radius:var(--dsw-radius-sm,6px);',
      'cursor:pointer;background:transparent;color:var(--dsw-alias-label-secondary);',
      'font:inherit;font-size:13px;white-space:nowrap;}',
      '.dsh-qa-nav:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary);}',
      '.dsh-qa-nav[aria-pressed="true"]{color:var(--dsw-alias-brand-primary);',
      'background:color-mix(in oklab,var(--dsw-alias-brand-primary) 12%,transparent);}',
      '.dsh-qa-nav-label{overflow:hidden;text-overflow:ellipsis;}',
      // Right-click quick settings, styled like the shared popup menu.
      '.dsh-qa-menu{position:fixed;z-index:1200;min-width:196px;padding:4px;',
      'border-radius:var(--dsw-radius-md,8px);background:var(--dsw-alias-bg-overlay);',
      'border:0.5px solid var(--dsw-alias-border-l2);box-shadow:var(--dsw-elevation-panel);}',
      '.dsh-qa-menu-item{display:flex;align-items:center;justify-content:space-between;gap:12px;',
      'width:100%;padding:7px 8px;border:0;border-radius:var(--dsw-radius-sm,6px);',
      'background:transparent;color:var(--dsw-alias-label-primary);font:inherit;',
      'font-size:13px;line-height:18px;text-align:left;cursor:pointer;}',
      '.dsh-qa-menu-item:hover{background:var(--dsw-alias-interactive-bg-hover);}',
      '.dsh-qa-menu-check{flex:0 0 auto;width:14px;height:14px;opacity:0;',
      'color:var(--dsw-alias-brand-primary);}',
      '.dsh-qa-menu-item[aria-checked="true"] .dsh-qa-menu-check{opacity:1;}',
      // Settings rows, matching the shipped preference row (16px rhythm, hairline
      // divider, 14px title, 12px description).
      '.dsh-qa-row{display:flex;align-items:center;gap:16px;padding:16px 0;',
      'border-bottom:0.5px solid var(--dsw-alias-border-l2);}',
      '.dsh-qa-row-text{flex:1;min-width:0;display:flex;flex-direction:column;gap:4px;}',
      '.dsh-qa-row-title{font-size:14px;font-weight:400;line-height:22px;',
      'color:var(--dsw-alias-label-primary);}',
      '.dsh-qa-row-desc{font-size:12px;font-weight:400;line-height:18px;',
      'color:var(--dsw-alias-label-tertiary,var(--dsw-alias-label-secondary));}',
      // Switch, matching the shipped one: 36x20 track, 16px thumb, brand when on.
      '.dsh-qa-switch{position:relative;flex:0 0 auto;width:36px;height:20px;padding:2px;',
      'border:0;border-radius:999px;background:var(--dsw-alias-border-l3);cursor:pointer;}',
      '.dsh-qa-switch[aria-checked="true"]{background:var(--dsw-alias-brand-primary);}',
      '.dsh-qa-switch:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:2px;}',
      '.dsh-qa-switch-knob{display:block;width:16px;height:16px;border-radius:50%;',
      'background:var(--dsw-alias-switch-thumb);transition:transform .12s ease;}',
      '.dsh-qa-switch[aria-checked="true"] .dsh-qa-switch-knob{',
      'background:var(--dsw-alias-label-primary-foreground);transform:translate(16px);}',
    ].join('');

    // ----------------------------------------------------------------- store

    function clamp(value, low, high) {
      return value < low ? low : value > high ? high : value;
    }

    function readStored() {
      var fallback = { split: true, fold: false, wide: true, ratio: DEFAULT_RATIO };
      try {
        var raw = window.localStorage.getItem(STORAGE_KEY);
        if (raw === null) return fallback;
        var parsed = JSON.parse(raw);
        if (parsed === null || typeof parsed !== 'object') return fallback;
        return {
          split: parsed.split !== false,
          fold: parsed.fold === true,
          wide: parsed.wide !== false,
          ratio: typeof parsed.ratio === 'number' && Number.isFinite(parsed.ratio)
            ? clamp(parsed.ratio, MIN_RATIO, MAX_RATIO)
            : DEFAULT_RATIO,
        };
      } catch (error) {
        return fallback;
      }
    }

    function createStore() {
      var state = readStored();
      var listeners = new Set();
      var saveTimer = 0;
      return {
        get: function () {
          return state;
        },
        set: function (patch) {
          var next = Object.assign({}, state, patch);
          if (next.split === state.split && next.fold === state.fold
            && next.wide === state.wide && next.ratio === state.ratio) return;
          state = next;
          if (saveTimer === 0) {
            saveTimer = window.setTimeout(function () {
              saveTimer = 0;
              try {
                window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
              } catch (error) {
                /* Storage may be unavailable; the view still works for this page. */
              }
            }, 250);
          }
          listeners.forEach(function (listener) {
            listener();
          });
        },
        subscribe: function (listener) {
          listeners.add(listener);
          return function () {
            listeners.delete(listener);
          };
        },
      };
    }

    function useStore(store) {
      var pair = React.useState(store.get());
      var value = pair[0];
      var setValue = pair[1];
      React.useEffect(function () {
        return store.subscribe(function () {
          setValue(store.get());
        });
      }, [store]);
      return value;
    }

    // ------------------------------------------------------------ DOM layout

    /** The visible conversation flow column: the largest measurable one. */
    function findFlow() {
      var nodes = document.querySelectorAll('[data-chat-flow]');
      var best = null;
      var bestArea = 0;
      for (var i = 0; i < nodes.length; i += 1) {
        var node = nodes[i];
        if (!node.isConnected) continue;
        var rect = node.getBoundingClientRect();
        if (rect.width < 240 || rect.height < 40) continue;
        var style = window.getComputedStyle(node);
        if (style.display === 'none' || style.visibility === 'hidden') continue;
        var area = rect.width * rect.height;
        if (area > bestArea) {
          best = node;
          bestArea = area;
        }
      }
      return best;
    }

    /** Whether a direct child forwards layout to its children (slot anchor). */
    var contentsSeen = new WeakMap();
    function forwardsLayout(el) {
      if (el.matches(FLOW_ANCHOR)) return true;
      var known = contentsSeen.get(el);
      if (known !== undefined) return known;
      var value = false;
      try {
        value = window.getComputedStyle(el).display === 'contents';
      } catch (error) {
        value = false;
      }
      contentsSeen.set(el, value);
      return value;
    }

    function flowRows(flow) {
      var rows = [];
      for (var i = 0; i < flow.children.length; i += 1) {
        var child = flow.children[i];
        if (child.hasAttribute('data-qa-layer')) continue;
        if (forwardsLayout(child)) {
          for (var j = 0; j < child.children.length; j += 1) rows.push(child.children[j]);
          continue;
        }
        rows.push(child);
      }
      return rows;
    }

    function turnOf(el) {
      var raw = el.getAttribute('data-chat-turn');
      if (raw === null || raw === '' || raw === 'null') return null;
      var value = Number(raw);
      return Number.isFinite(value) ? value : null;
    }

    /**
     * The one row per turn that acts as its summary: the process row when the turn
     * renders flat, or the process-group root (no flow kind) when it is grouped.
     */
    function summaryRows(rows) {
      var map = new Map();
      for (var index = 0; index < rows.length; index += 1) {
        var el = rows[index];
        var turn = turnOf(el);
        if (turn === null || map.has(turn)) continue;
        var kind = el.getAttribute('data-chat-flow-kind');
        if (kind !== null && kind !== 'turn-process') continue;
        map.set(turn, el);
      }
      return map;
    }

    /**
     * Disclosure state of a turn's summary row.
     * - `open` / `closed`: the product owns a working toggle; the answer follows it.
     * - `static`: the row is a plain "已用 X" label the product will not collapse
     *   (no process content), so the plugin needs its own reveal control.
     * - `unknown`: no summary row was found; leave the turn alone.
     */
    function summaryState(summary) {
      var button = summary.querySelector('button');
      if (button !== null) {
        if (button.disabled) return 'static';
        var expanded = button.getAttribute('aria-expanded');
        if (expanded === null) return 'static';
        return expanded === 'true' ? 'open' : 'closed';
      }
      if (summary.hasAttribute('data-open') || summary.getAttribute('aria-expanded') === 'true') return 'static';
      return 'closed';
    }

    function createController(store, t) {
      var flow = null;
      var layer = null;
      var observer = null;
      var resizer = null;
      var rafId = 0;
      var lastPass = 0;
      /** A full pass is due (structure or disclosure changed). */
      var needsFull = true;
      /** Rows of the last turn, followed on every frame while an answer streams. */
      var tail = null;
      /** When the column first showed content this plugin could not recognize. */
      var emptySince = 0;
      var placed = new Set();
      var marked = new Set();
      var ourHidden = new Set();
      /** Scroll host carrying the split flags for the current column. */
      var hostEl = null;
      /** Static-summary turns and the row that toggles them. */
      var staticRows = new Map();
      /** Turns the reader reopened through that toggle. */
      var revealedTurns = new Set();
      var frames = new Map();
      var geometryListeners = new Set();
      var enabled = false;
      var shownRatio = '';

      function emitGeometry() {
        geometryListeners.forEach(function (listener) {
          listener();
        });
      }

      /** Publish the grid ratio and the exact pixel x of the column boundary. */
      function syncRatio() {
        var ratio = store.get().ratio;
        var width = flow === null ? 0 : flow.clientWidth;
        var x = Math.round((width * ratio + 8) * 10) / 10;
        var text = (ratio * 100).toFixed(3) + '%';
        var key = text + '@' + x;
        if (key === shownRatio) return;
        shownRatio = key;
        document.documentElement.style.setProperty('--dsh-qa-ratio', text);
        document.documentElement.style.setProperty('--dsh-qa-divider-x', x + 'px');
      }

      function clearAll() {
        placed.forEach(function (el) {
          el.style.gridRowStart = '';
          el.style.gridRowEnd = '';
          el.style.gridColumn = '';
        });
        marked.forEach(function (el) {
          el.removeAttribute('data-qa-turn-start');
        });
        placed = new Set();
        marked = new Set();
      }

      function place(el, row, column, span) {
        var rowText = String(row);
        var endText = span === undefined || span <= 1 ? '' : 'span ' + span;
        if (el.style.gridRowStart !== rowText) el.style.gridRowStart = rowText;
        if (el.style.gridRowEnd !== endText) el.style.gridRowEnd = endText;
        if (el.style.gridColumn !== column) el.style.gridColumn = column;
        placed.add(el);
      }

      function restoreHidden() {
        ourHidden.forEach(function (el) {
          if (el.getAttribute('hidden') !== 'until-found') return;
          el.removeAttribute('hidden');
        });
        ourHidden = new Set();
      }

      /**
       * Fold a finished, non-latest turn down to its own summary row: every row
       * of that turn except the prompt and the summary is hidden, so a long turn
       * reads as one line. Opening the product's summary restores it; a turn whose
       * summary is a static duration label uses the plugin's own reveal control;
       * a turn with no readable summary is left alone.
       */
      function foldPass() {
        var rows = flowRows(flow);
        var latest = null;
        for (var index = 0; index < rows.length; index += 1) {
          if (rows[index].getAttribute('data-chat-flow-kind') !== 'assistant-step') continue;
          var head = turnOf(rows[index]);
          if (head !== null && (latest === null || head > latest)) latest = head;
        }
        staticRows = new Map();
        if (!store.get().fold || latest === null) {
          restoreHidden();
          return;
        }
        var summaries = summaryRows(rows);
        for (var i = 0; i < rows.length; i += 1) {
          var row = rows[i];
          var turn = turnOf(row);
          if (turn === null || turn >= latest || row.hasAttribute('data-submission-echo')
            || row.hasAttribute('data-pending-steering') || QUESTION_KINDS[row.getAttribute('data-chat-flow-kind')] === true) {
            reveal(row);
            continue;
          }
          var summary = summaries.get(turn);
          if (summary === undefined) {
            reveal(row);
            continue;
          }
          var state = summaryState(summary);
          if (state === 'static') staticRows.set(turn, summary);
          if (row === summary || state === 'open' || revealedTurns.has(turn)) {
            reveal(row);
            continue;
          }
          if (!row.hasAttribute('hidden')) {
            row.setAttribute('hidden', 'until-found');
            ourHidden.add(row);
          }
        }
        ourHidden.forEach(function (el) {
          if (!el.isConnected) ourHidden.delete(el);
        });
      }

      /** Restore a row this plugin hid, leaving the product's own state alone. */
      function reveal(row) {
        if (!ourHidden.has(row)) return;
        if (row.getAttribute('hidden') === 'until-found') row.removeAttribute('hidden');
        ourHidden.delete(row);
      }

      /**
       * Layout box of `el` relative to the conversation column. Walking
       * offsetParent ignores CSS transforms and scrolling, unlike
       * getBoundingClientRect, which let a streaming row's motion move the frame.
       * Returns undefined for an unrendered element, null when the walk misses
       * the column.
       */
      function layoutBox(el, root) {
        if (el.getClientRects().length === 0) return undefined;
        var top = 0;
        var node = el;
        while (node !== null && node !== root) {
          top += node.offsetTop;
          node = node.offsetParent;
        }
        if (node !== root) return null;
        return { top: top, bottom: top + el.offsetHeight };
      }

      /** Flow-relative box; falls back to rects for wrapped rows the walk misses. */
      function boxInFlow(el, cache) {
        var box = layoutBox(el, flow);
        if (box !== undefined && box !== null) return box;
        if (box === undefined) return null;
        if (cache.rect === null) cache.rect = flow.getBoundingClientRect();
        var rect = el.getBoundingClientRect();
        if (rect.height <= 0 && rect.width <= 0) return null;
        return { top: rect.top - cache.rect.top, bottom: rect.bottom - cache.rect.top };
      }

      /**
       * A transparent hit area over a static summary row: the product renders it
       * as a disabled button, so the plugin makes that line toggle the turn.
       */
      function positionReveal(frame, turn, summary, cache, t) {
        var hot = frame.querySelector('[data-qa-reveal]');
        if (summary === undefined) {
          if (hot !== null) hot.remove();
          return;
        }
        if (hot === null) {
          hot = document.createElement('button');
          hot.type = 'button';
          hot.setAttribute('data-qa-reveal', '');
          hot.setAttribute('aria-label', t('reveal.label'));
          hot.addEventListener('click', function () {
            if (revealedTurns.has(turn)) revealedTurns.delete(turn);
            else revealedTurns.add(turn);
            schedule();
          });
          frame.appendChild(hot);
        }
        var box = boxInFlow(summary, cache);
        if (box !== null) {
          hot.style.top = (box.top + FRAME_PAD - 2) + 'px';
          hot.style.height = (box.bottom - box.top + 4) + 'px';
        }
        if (cache.rect === null) cache.rect = flow.getBoundingClientRect();
        var rect = summary.getBoundingClientRect();
        hot.style.left = (rect.left - cache.rect.left + FRAME_PAD - 4) + 'px';
        hot.style.width = (rect.width + 8) + 'px';
      }

      /** Whole-pixel frame geometry, written only when it actually changes. */
      function applyFrameSize(frame, top, bottom) {
        var nextTop = Math.round(top - FRAME_PAD);
        var nextHeight = Math.round(bottom - top + FRAME_PAD * 2);
        if (frame.__qaTop !== nextTop) {
          frame.style.top = nextTop + 'px';
          frame.__qaTop = nextTop;
        }
        if (frame.__qaHeight !== nextHeight) {
          frame.style.height = nextHeight + 'px';
          frame.__qaHeight = nextHeight;
        }
      }

      function paintFrames(blocks, t) {
        var cache = { rect: null };
        // A turn can be split into several blocks by a row that carries no turn
        // (a local echo, a status line); it still owns exactly one frame.
        var merged = new Map();
        for (var index = 0; index < blocks.length; index += 1) {
          var block = blocks[index];
          if (block.turn === null) continue;
          var top = Infinity;
          var bottom = -Infinity;
          for (var i = 0; i < block.rows.length; i += 1) {
            var box = boxInFlow(block.rows[i].el, cache);
            if (box === null) continue;
            if (box.top < top) top = box.top;
            if (box.bottom > bottom) bottom = box.bottom;
          }
          if (!Number.isFinite(top) || !Number.isFinite(bottom)) continue;
          var known = merged.get(block.turn);
          if (known === undefined) {
            merged.set(block.turn, { top: top, bottom: bottom });
          } else {
            if (top < known.top) known.top = top;
            if (bottom > known.bottom) known.bottom = bottom;
          }
        }
        var boxes = [];
        merged.forEach(function (value, turn) {
          boxes.push({ turn: turn, top: value.top, bottom: value.bottom });
        });
        boxes.sort(function (left, right) {
          return left.top - right.top;
        });
        // Never let two frames touch or overlap.
        for (var pass = 0; pass < boxes.length - 1; pass += 1) {
          var next = boxes[pass + 1];
          var limit = next.top - FRAME_PAD * 2 - 4;
          if (boxes[pass].bottom > limit) boxes[pass].bottom = limit;
        }
        var live = new Set();
        boxes.forEach(function (box) {
          if (box.bottom - box.top < 6) return;
          live.add(box.turn);
          var frame = frames.get(box.turn);
          if (!frame) {
            frame = document.createElement('div');
            frame.setAttribute('data-qa-frame', '');
            frame.style.left = -FRAME_PAD + 'px';
            frame.style.width = 'calc(100% + ' + FRAME_PAD * 2 + 'px)';
            layer.appendChild(frame);
            frames.set(box.turn, frame);
          }
          var tone = box.turn % 2 === 0 ? 'a' : 'b';
          if (frame.getAttribute('data-qa-tone') !== tone) frame.setAttribute('data-qa-tone', tone);
          applyFrameSize(frame, box.top, box.bottom);
          positionReveal(frame, box.turn, staticRows.get(box.turn), cache, t);
        });
        frames.forEach(function (frame, turn) {
          if (live.has(turn)) return;
          frame.remove();
          frames.delete(turn);
        });
      }

      function pass() {
        rafId = 0;
        if (flow === null || !flow.isConnected) return;
        lastPass = Date.now();
        needsFull = false;
        // A transient zero width (mid-switch, hidden panel) must not tear the
        // decoration down, or the next frame paints the single-column layout.
        var width = flow.clientWidth;
        var split = store.get().split && (width === 0 || width >= MIN_SPLIT_WIDTH);
        syncSplit(split);
        if (split) syncRatio();
        foldPass();
        if (!split) {
          tail = null;
          emitGeometry();
          return;
        }
        var rows = flowRows(flow);
        var hasTurnRow = false;
        for (var probe = 0; probe < rows.length; probe += 1) {
          if (turnOf(rows[probe]) !== null) {
            hasTurnRow = true;
            break;
          }
        }
        if (!hasTurnRow) {
          // History is still loading, or the markup changed shape. Keep the grid
          // on while the rows may still arrive, and fall back to the product's
          // single column only after content stays unrecognizable.
          if (flow.children.length > 1) {
            if (emptySince === 0) emptySince = Date.now();
            else if (Date.now() - emptySince > 2000) {
              syncSplit(false);
              emptySince = 0;
            }
          }
          tail = null;
          emitGeometry();
          return;
        }
        emptySince = 0;
        var blocks = [];
        var current = null;
        for (var i = 0; i < rows.length; i += 1) {
          var el = rows[i];
          var turn = turnOf(el);
          var kind = el.getAttribute('data-chat-flow-kind');
          if (turn !== null && current !== null && current.turn === turn) {
            current.rows.push({ el: el, kind: kind });
          } else {
            current = { turn: turn, rows: [{ el: el, kind: kind }] };
            blocks.push(current);
          }
        }

        var row = 1;
        var heads = [];
        var gapTurns = new Set();
        blocks.forEach(function (block, index) {
          if (block.turn === null) {
            var echo = block.rows[0].el.hasAttribute('data-submission-echo');
            var steering = block.rows[0].el.hasAttribute('data-pending-steering');
            var column = echo ? '1' : steering ? '2' : '1 / -1';
            block.rows.forEach(function (entry) {
              place(entry.el, row, column);
            });
            row += 1;
            return;
          }
          var questions = [];
          var answers = [];
          block.rows.forEach(function (entry) {
            if (QUESTION_KINDS[entry.kind] === true) questions.push(entry.el);
            else answers.push(entry.el);
          });
          var questionHead = questions.length > 0 ? questions[0] : null;
          var answerHead = answers.length > 0 ? answers[0] : null;
          if (questions.length <= 1) {
            // The usual turn: one prompt spanning every row of its answer stack,
            // so a tall prompt does not leave a blank block under the first row.
            for (var ai = 0; ai < answers.length; ai += 1) {
              place(answers[ai], row + ai, '2');
            }
            var span = Math.max(answers.length, 1);
            if (questionHead !== null) place(questionHead, row, '1', span);
            row += span;
          } else {
            // Several prompts in one turn (a steering message): keep the document
            // order, so an interjection sits exactly where it arrived. The first
            // prompt still stretches beside the answers up to that point.
            var firstQuestion = -1;
            var secondQuestion = -1;
            for (var ri = 0; ri < block.rows.length; ri += 1) {
              var entry = block.rows[ri];
              var isQuestion = QUESTION_KINDS[entry.kind] === true;
              place(entry.el, row + ri, isQuestion ? '1' : '2');
              if (isQuestion) {
                if (firstQuestion < 0) firstQuestion = ri;
                else if (secondQuestion < 0) secondQuestion = ri;
              }
            }
            if (firstQuestion >= 0) {
              var leadSpan = secondQuestion > firstQuestion ? secondQuestion - firstQuestion : 1;
              place(block.rows[firstQuestion].el, row + firstQuestion, '1', leadSpan);
            }
            // The card's first row carries the gap between cards.
            questionHead = block.rows.length > 0 ? block.rows[0].el : null;
            answerHead = null;
            row += Math.max(block.rows.length, 1);
          }
          if (index > 0 && !gapTurns.has(block.turn)) {
            gapTurns.add(block.turn);
            if (questionHead !== null) heads.push(questionHead);
            if (answerHead !== null) heads.push(answerHead);
          }
        });

        // Keep the inter-turn gap on exactly this pass's turn heads.
        var nextHeads = new Set(heads);
        marked.forEach(function (el) {
          if (!nextHeads.has(el)) el.removeAttribute('data-qa-turn-start');
        });
        nextHeads.forEach(function (el) {
          if (!marked.has(el)) el.setAttribute('data-qa-turn-start', '');
        });
        marked = nextHeads;

        // Drop bookkeeping for rows that left the transcript.
        placed.forEach(function (el) {
          if (!el.isConnected) placed.delete(el);
        });

        paintFrames(blocks, t);
        // Remember the last turn so a streaming answer can follow it every frame.
        var tailTurn = null;
        for (var tb = blocks.length - 1; tb >= 0; tb -= 1) {
          if (blocks[tb].turn !== null) {
            tailTurn = blocks[tb].turn;
            break;
          }
        }
        if (tailTurn === null) {
          tail = null;
        } else {
          var tailRows = [];
          for (var tc = 0; tc < blocks.length; tc += 1) {
            if (blocks[tc].turn !== tailTurn) continue;
            for (var tr = 0; tr < blocks[tc].rows.length; tr += 1) {
              tailRows.push(blocks[tc].rows[tr].el);
            }
          }
          tail = { turn: tailTurn, rows: tailRows };
        }
        emitGeometry();
      }

      function schedule() {
        if (flow === null || rafId !== 0) return;
        rafId = window.requestAnimationFrame(tick);
      }

      function tick() {
        rafId = 0;
        if (flow === null || !flow.isConnected) return;
        // Streaming text only grows the last turn, so its frame follows on every
        // frame; a full pass (placement, frames, folding) keeps a slower cadence.
        if (needsFull || tail === null || Date.now() - lastPass >= FULL_PASS_MS) {
          pass();
          return;
        }
        followTail();
      }

      /** Re-measure only the last turn and move its frame edge to match. */
      function followTail() {
        var cache = { rect: null };
        var top = Infinity;
        var bottom = -Infinity;
        for (var i = 0; i < tail.rows.length; i += 1) {
          var row = tail.rows[i];
          if (!row.isConnected) {
            tail = null;
            return;
          }
          var box = boxInFlow(row, cache);
          if (box === null) continue;
          if (box.top < top) top = box.top;
          if (box.bottom > bottom) bottom = box.bottom;
        }
        if (!Number.isFinite(top) || !Number.isFinite(bottom)) return;
        if (bottom - top < 6) return;
        var frame = frames.get(tail.turn);
        if (frame === undefined) return;
        applyFrameSize(frame, top, bottom);
      }

      /** Geometry or disclosure changed: the next frame needs a full pass. */
      function invalidate() {
        needsFull = true;
        schedule();
      }

      function attach(target) {
        flow = target;
        observer = new MutationObserver(function (records) {
          // Structure and disclosure need a full pass; streaming text does not,
          // because the tick follows the last turn's frame every frame.
          for (var i = 0; i < records.length; i += 1) {
            if (records[i].type !== 'characterData') {
              needsFull = true;
              break;
            }
          }
          schedule();
        });
        observer.observe(flow, {
          subtree: true,
          childList: true,
          characterData: true,
          attributes: true,
          attributeFilter: [
            'data-chat-turn',
            'data-chat-flow-kind',
            'hidden',
            'data-open',
            'aria-expanded',
          ],
        });
        resizer = new ResizeObserver(invalidate);
        resizer.observe(flow);
        window.addEventListener('resize', invalidate);
        pass();
      }

      /** Add or clear one empty marker attribute. */
      function setFlag(el, name, on) {
        if (el === null) return;
        if (on) {
          if (el.getAttribute(name) === null) el.setAttribute(name, '');
        } else if (el.getAttribute(name) !== null) {
          el.removeAttribute(name);
        }
      }

      /** The stable scrolling host of the current column, when there is one. */
      function hostOf() {
        if (hostEl !== null) return hostEl;
        var host = flow.closest('[data-conversation-scroll]');
        return host === flow ? null : host;
      }

      /** Add or remove the split-view decoration without restarting the observer. */
      function syncSplit(split) {
        var wide = split && store.get().wide;
        var host = hostOf();
        if (split && host !== null) hostEl = host;
        // Flag the scroll host as well: a column recreated by a session switch
        // then picks up the two-track grid before its first row is painted.
        setFlag(flow, 'data-qa-split', split);
        setFlag(flow, 'data-qa-wide', wide);
        setFlag(host, 'data-qa-split', split);
        setFlag(host, 'data-qa-wide', wide);
        if (!split) {
          setFlag(flow, 'data-qa-dragging', false);
          if (layer !== null) {
            frames.forEach(function (frame) {
              frame.remove();
            });
            frames.clear();
            layer.remove();
            layer = null;
          }
          hostEl = null;
          clearAll();
          return;
        }
        if (layer === null) {
          layer = document.createElement('div');
          layer.setAttribute('data-qa-layer', '');
          flow.appendChild(layer);
        }
      }

      /** Drop the flag this plugin left on the scroll host. */
      function releaseHost() {
        if (hostEl === null) return;
        setFlag(hostEl, 'data-qa-split', false);
        setFlag(hostEl, 'data-qa-wide', false);
        hostEl = null;
      }

      function detach() {
        if (rafId !== 0) {
          window.cancelAnimationFrame(rafId);
          rafId = 0;
        }
        if (observer !== null) observer.disconnect();
        if (resizer !== null) resizer.disconnect();
        observer = null;
        resizer = null;
        restoreHidden();
        clearAll();
        staticRows = new Map();
        revealedTurns = new Set();
        tail = null;
        needsFull = true;
        frames.forEach(function (frame) {
          frame.remove();
        });
        frames.clear();
        if (layer !== null) layer.remove();
        layer = null;
        if (flow !== null) {
          flow.removeAttribute('data-qa-split');
          flow.removeAttribute('data-qa-wide');
          flow.removeAttribute('data-qa-dragging');
        }
        releaseHost();
        flow = null;
        window.removeEventListener('resize', invalidate);
        emitGeometry();
      }

      function locate() {
        // Attach as soon as a column exists, even before its history renders:
        // the grid can then be in place before the first row is painted.
        var next = findFlow();
        if (next === flow) {
          emitGeometry();
          return;
        }
        if (flow !== null) detach();
        if (next !== null) attach(next);
        emitGeometry();
      }

      var documentObserver = null;
      var lastLocate = 0;

      function watchDocument() {
        if (documentObserver !== null) return;
        documentObserver = new MutationObserver(function () {
          if (flow !== null && flow.isConnected) return;
          var now = Date.now();
          if (now - lastLocate < 40) return;
          lastLocate = now;
          locate();
        });
        documentObserver.observe(document.body, { childList: true, subtree: true });
      }

      function unwatchDocument() {
        if (documentObserver === null) return;
        documentObserver.disconnect();
        documentObserver = null;
      }

      return {
        setEnabled: function (value) {
          if (value === enabled) return;
          enabled = value;
          if (enabled) {
            watchDocument();
            locate();
          } else {
            unwatchDocument();
            if (flow !== null) detach();
          }
        },
        /** Mark the frame dividers while the handle is hovered or dragged. */
        highlight: function (on) {
          if (flow === null) return;
          if (on) {
            if (flow.getAttribute('data-qa-dragging') === null) flow.setAttribute('data-qa-dragging', '');
          } else if (flow.getAttribute('data-qa-dragging') !== null) {
            flow.removeAttribute('data-qa-dragging');
          }
        },
        refresh: function () {
          if (!enabled) return;
          syncRatio();
          schedule();
        },
        onGeometry: function (listener) {
          geometryListeners.add(listener);
          return function () {
            geometryListeners.delete(listener);
          };
        },
        dispose: function () {
          enabled = false;
          unwatchDocument();
          if (flow !== null) detach();
          geometryListeners.clear();
        },
      };
    }

    // ------------------------------------------------------------- components

    var SplitIcon = function () {
      return h('svg', {
        viewBox: '0 0 16 16',
        width: 16,
        height: 16,
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.4,
        strokeLinejoin: 'round',
        'aria-hidden': true,
        style: { display: 'block', flex: '0 0 auto' },
      },
        h('rect', { x: 1.8, y: 2.4, width: 12.4, height: 11.2, rx: 2.6 }),
        h('path', { d: 'M6.4 2.4v11.2' }),
      );
    };

    function CheckIcon() {
      return h('svg', {
        className: 'dsh-qa-menu-check',
        viewBox: '0 0 16 16',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.8,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': true,
      }, h('path', { d: 'M3.5 8.5 6.5 11.5 12.5 5' }));
    }

    /** Right-click settings: the same three switches, without leaving the conversation. */
    function QuickMenu(props) {
      var state = useStore(store);
      var t = props.t;
      var ref = React.useRef(null);
      React.useEffect(function () {
        function onPointerDown(event) {
          if (ref.current !== null && ref.current.contains(event.target)) return;
          props.onClose();
        }
        function onKeyDown(event) {
          if (event.key === 'Escape') props.onClose();
        }
        document.addEventListener('pointerdown', onPointerDown, true);
        document.addEventListener('keydown', onKeyDown, true);
        return function () {
          document.removeEventListener('pointerdown', onPointerDown, true);
          document.removeEventListener('keydown', onKeyDown, true);
        };
      }, [props.onClose]);
      var items = [
        { key: 'split', label: t('nav.label'), checked: state.split, set: function (value) { store.set({ split: value }); } },
        { key: 'fold', label: t('settings.fold.title'), checked: state.fold, set: function (value) { store.set({ fold: value }); } },
        { key: 'wide', label: t('settings.wide.title'), checked: state.wide, set: function (value) { store.set({ wide: value }); } },
      ];
      return h('div', {
        className: 'dsh-qa-menu',
        role: 'menu',
        ref: ref,
        style: { left: props.x + 'px', top: props.y + 'px' },
      }, items.map(function (item) {
        return h('button', {
          key: item.key,
          type: 'button',
          role: 'menuitemcheckbox',
          'aria-checked': item.checked ? 'true' : 'false',
          className: 'dsh-qa-menu-item',
          onClick: function () {
            item.set(!item.checked);
          },
        }, h('span', null, item.label), h(CheckIcon, null));
      }));
    }

    function NavEntry(props) {
      var state = useStore(store);
      var t = props.t;
      var menuPair = React.useState(null);
      var menuAt = menuPair[0];
      var setMenuAt = menuPair[1];
      var buttonRef = React.useRef(null);
      var closeMenu = React.useCallback(function () {
        setMenuAt(null);
      }, []);

      function openMenu(x, y) {
        var width = 210;
        var height = 140;
        setMenuAt({
          x: Math.max(8, Math.min(x, window.innerWidth - width - 8)),
          y: Math.max(8, Math.min(y, window.innerHeight - height - 8)),
        });
      }

      var button = h('button', {
        ref: buttonRef,
        type: 'button',
        className: 'dsh-qa-nav',
        'aria-label': t('nav.label'),
        'aria-haspopup': 'menu',
        'aria-expanded': menuAt === null ? 'false' : 'true',
        'aria-pressed': state.split ? 'true' : 'false',
        title: state.split ? t('nav.on') : t('nav.off'),
        onClick: function () {
          store.set({ split: !store.get().split });
        },
        onContextMenu: function (event) {
          event.preventDefault();
          openMenu(event.clientX, event.clientY);
        },
        onKeyDown: function (event) {
          if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return;
          event.preventDefault();
          var rect = buttonRef.current === null ? null : buttonRef.current.getBoundingClientRect();
          if (rect === null) return;
          openMenu(rect.left, rect.bottom + 4);
        },
      },
        h(SplitIcon, null),
        props.wide === true ? h('span', { className: 'dsh-qa-nav-label' }, t('nav.label')) : null,
      );

      if (menuAt === null) return button;
      var menu = h(QuickMenu, { x: menuAt.x, y: menuAt.y, t: t, onClose: closeMenu });
      return h(React.Fragment, null,
        button,
        ReactDOM !== null ? ReactDOM.createPortal(menu, document.body) : menu);
    }

    function Switch(props) {
      return h('button', {
        type: 'button',
        role: 'switch',
        className: 'dsh-qa-switch',
        'aria-checked': props.checked ? 'true' : 'false',
        'aria-label': props.label,
        onClick: function () {
          props.onChange(!props.checked);
        },
      }, h('span', { className: 'dsh-qa-switch-knob', 'aria-hidden': true }));
    }

    function SwitchRow(props) {
      return h('div', { className: 'dsh-qa-row' },
        h('div', { className: 'dsh-qa-row-text' },
          h('div', { className: 'dsh-qa-row-title' }, props.title),
          h('div', { className: 'dsh-qa-row-desc' }, props.desc),
        ),
        h(Switch, { checked: props.checked, label: props.title, onChange: props.onChange }),
      );
    }

    function Divider(props) {
      var state = useStore(store);
      var t = props.t;
      var boxPair = React.useState(null);
      var box = boxPair[0];
      var setBox = boxPair[1];
      var dragRef = React.useRef(null);
      var draggingPair = React.useState(false);
      var dragging = draggingPair[0];
      var setDragging = draggingPair[1];

      React.useEffect(function () {
        function measure() {
          var flow = findFlow();
          if (flow === null) {
            setBox(function (previous) {
              return previous === null ? previous : null;
            });
            return;
          }
          var rect = flow.getBoundingClientRect();
          if (rect.width < MIN_SPLIT_WIDTH) {
            setBox(function (previous) {
              return previous === null ? previous : null;
            });
            return;
          }
          var scroller = flow.closest('[data-conversation-scroll]');
          var view = (scroller || flow).getBoundingClientRect();
          var next = { left: rect.left, width: rect.width, top: view.top, height: view.height };
          setBox(function (previous) {
            if (previous !== null
              && Math.abs(previous.left - next.left) < 0.5
              && Math.abs(previous.width - next.width) < 0.5
              && Math.abs(previous.top - next.top) < 0.5
              && Math.abs(previous.height - next.height) < 0.5) return previous;
            return next;
          });
        }
        measure();
        var unsubscribe = props.controller.onGeometry(measure);
        window.addEventListener('resize', measure);
        return function () {
          unsubscribe();
          window.removeEventListener('resize', measure);
          props.controller.highlight(false);
        };
      }, [props.controller, state.split]);

      if (!state.split || box === null) return null;

      var center = box.left + box.width * state.ratio + 8;

      function onPointerDown(event) {
        if (event.button !== 0) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        dragRef.current = { startX: event.clientX, startRatio: state.ratio };
        setDragging(true);
        props.controller.highlight(true);
      }

      function onPointerMove(event) {
        var drag = dragRef.current;
        if (drag === null || box === null) return;
        var next = drag.startRatio + (event.clientX - drag.startX) / box.width;
        store.set({ ratio: clamp(next, MIN_RATIO, MAX_RATIO) });
      }

      function onPointerUp(event) {
        dragRef.current = null;
        setDragging(false);
        props.controller.highlight(false);
        try {
          event.currentTarget.releasePointerCapture(event.pointerId);
        } catch (error) {
          /* The capture may already be gone. */
        }
      }

      return h('div', {
        className: 'dsh-qa-divider',
        role: 'separator',
        'aria-orientation': 'vertical',
        'aria-label': t('divider.label'),
        'aria-valuenow': Math.round(state.ratio * 100),
        'aria-valuemin': Math.round(MIN_RATIO * 100),
        'aria-valuemax': Math.round(MAX_RATIO * 100),
        tabIndex: 0,
        'data-dragging': dragging ? '' : undefined,
        style: {
          left: center,
          top: box.top,
          height: box.height,
        },
        onPointerEnter: function () {
          if (dragRef.current === null) props.controller.highlight(true);
        },
        onPointerLeave: function () {
          if (dragRef.current === null) props.controller.highlight(false);
        },
        onPointerDown: onPointerDown,
        onPointerMove: onPointerMove,
        onPointerUp: onPointerUp,
        onPointerCancel: onPointerUp,
        onKeyDown: function (event) {
          if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
          event.preventDefault();
          var step = event.shiftKey ? 0.06 : 0.02;
          var delta = event.key === 'ArrowLeft' ? -step : step;
          store.set({ ratio: clamp(store.get().ratio + delta, MIN_RATIO, MAX_RATIO) });
        },
      });
    }

    // ------------------------------------------------------------------ apply

    var store = createStore();

    return {
      inject: ['slots', 'locale'],
      apply: function (ctx) {
        var t = ctx.locale.bind(NS);
        var controller = createController(store, t);

        ctx.effect(function () {
          return ctx.locale.register(NS, DICT);
        }, 'qa-split: dictionaries');

        ctx.effect(function () {
          var style = document.createElement('style');
          style.setAttribute('data-qa-split-style', '');
          style.textContent = CSS;
          document.head.appendChild(style);
          document.documentElement.style.setProperty(
            '--dsh-qa-ratio', (store.get().ratio * 100).toFixed(3) + '%',
          );
          return function () {
            style.remove();
            document.documentElement.style.removeProperty('--dsh-qa-ratio');
          };
        }, 'qa-split: stylesheet');

        ctx.effect(function () {
          var state = store.get();
          controller.setEnabled(state.split || state.fold);
          var unsubscribe = store.subscribe(function () {
            var next = store.get();
            controller.setEnabled(next.split || next.fold);
            controller.refresh();
          });
          return function () {
            unsubscribe();
            controller.dispose();
          };
        }, 'qa-split: layout');

        var SplitRow = function () {
          var state = useStore(store);
          useLocaleTick(ctx.locale);
          return h(SwitchRow, {
            title: t('settings.split.title'),
            desc: t('settings.split.desc'),
            checked: state.split,
            onChange: function (next) {
              store.set({ split: next });
            },
          });
        };

        var WideRow = function () {
          var state = useStore(store);
          useLocaleTick(ctx.locale);
          return h(SwitchRow, {
            title: t('settings.wide.title'),
            desc: t('settings.wide.desc'),
            checked: state.wide,
            onChange: function (next) {
              store.set({ wide: next });
            },
          });
        };

        var FoldRow = function () {
          var state = useStore(store);
          useLocaleTick(ctx.locale);
          return h(SwitchRow, {
            title: t('settings.fold.title'),
            desc: t('settings.fold.desc'),
            checked: state.fold,
            onChange: function (next) {
              store.set({ fold: next });
            },
          });
        };

        var DividerEntry = function () {
          useLocaleTick(ctx.locale);
          return h(Divider, { controller: controller, t: t });
        };

        ctx.slots.inject('sidebar.footer.action', function () {
          return ctx.slots.register({
            name: 'sidebar.footer.action',
            id: 'qa-split',
            order: 60,
            label: function () {
              return t('nav.label');
            },
          }, function (props) {
            useLocaleTick(ctx.locale);
            return h(NavEntry, { t: t, wide: props.wide });
          });
        });

        ctx.slots.inject('shell.overlay', function () {
          return ctx.slots.register({
            name: 'shell.overlay',
            id: 'qa-split.divider',
            order: 12,
          }, DividerEntry);
        });

        // The switches live on this bundle's own page in Plugin Manager, keyed by
        // the package name; the `summary` view is a one-liner and stays empty.
        var BundleConfig = function (props) {
          if (props.view !== 'page') return null;
          return h(React.Fragment, null,
            h(SplitRow),
            h(FoldRow),
            h(WideRow),
          );
        };

        ctx.slots.inject('plugins.bundle.config', function () {
          return ctx.slots.register({
            name: 'plugins.bundle.config',
            key: '@local/dsh-qa-split',
          }, BundleConfig);
        });
      },
    };

    /** Re-render on a locale switch; `t` reads the active locale at call time. */
    function useLocaleTick(locale) {
      var pair = React.useState(0);
      var setVersion = pair[1];
      React.useEffect(function () {
        return locale.subscribe(function () {
          setVersion(function (version) {
            return version + 1;
          });
        });
      }, [locale]);
    }
  },
});
