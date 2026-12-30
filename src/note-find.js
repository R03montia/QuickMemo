// Search only the selected note; highlights never alter its saved Markdown.
const NoteFind = (() => {
  const ALL = 'qm-note-find';
  const ACTIVE = 'qm-note-find-active';
  const SOURCE_ALL = 'qm-source-find';
  const SOURCE_ACTIVE = 'qm-source-find-active';
  const HIGHLIGHT_LIMIT = 2000;
  const BLOCKS = new Set(['P', 'DIV', 'LI', 'UL', 'OL', 'PRE', 'BLOCKQUOTE', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'TABLE', 'TR', 'TD', 'TH', 'SECTION', 'ARTICLE', 'HR']);
  let config, bar, input, count, prev, next, button;
  let target = null, mirror = null, resizeObserver = null;
  let matches = [], current = -1, runs = [], sourceNode = null;
  let timer = null, switching = false, composing = false;

  function literalMatches(text, query) {
    if (!query) return [];
    const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return Array.from(text.matchAll(new RegExp(escaped, 'giu')), m => ({ start: m.index, end: m.index + m[0].length }));
  }

  // Keep inline formatting searchable as one phrase, but separate block boundaries.
  function previewText(root) {
    let text = '';
    const runs = [];
    const boundary = () => { if (text && !text.endsWith('\n')) text += '\n'; };
    function visit(node) {
      if (node.nodeType === Node.TEXT_NODE) {
        const value = node.nodeValue || '';
        if (value) {
          runs.push({ node, start: text.length, end: text.length + value.length });
          text += value;
        }
      } else if (node.nodeType === Node.ELEMENT_NODE) {
        if (node.hidden || node.classList.contains('md-preview-notice') || ['SCRIPT', 'STYLE'].includes(node.tagName)) return;
        const block = BLOCKS.has(node.tagName);
        if (block || node.tagName === 'BR') boundary();
        for (const child of node.childNodes) visit(child);
        if (block) boundary();
      }
    }
    for (const child of root.childNodes) visit(child);
    return { text, runs };
  }

  function runAt(offset) {
    let lo = 0, hi = runs.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1, r = runs[mid];
      if (offset < r.start) hi = mid - 1;
      else if (offset >= r.end) lo = mid + 1;
      else return r;
    }
    return null;
  }

  function toRange(hit) {
    if (!hit) return null;
    const r = document.createRange();
    if (sourceNode) {
      r.setStart(sourceNode, hit.start);
      r.setEnd(sourceNode, hit.end);
    } else {
      const start = runAt(hit.start), end = runAt(hit.end - 1);
      if (!start || !end) return null;
      r.setStart(start.node, hit.start - start.start);
      r.setEnd(end.node, hit.end - end.start);
    }
    return r;
  }

  function clearHighlights() {
    for (const name of [ALL, ACTIVE, SOURCE_ALL, SOURCE_ACTIVE]) CSS.highlights?.delete(name);
  }

  function syncMirror() {
    if (!mirror || !target) return;
    const style = getComputedStyle(target);
    for (const key of ['fontFamily', 'fontSize', 'fontStyle', 'fontWeight', 'lineHeight', 'letterSpacing', 'wordSpacing', 'textIndent', 'textAlign', 'whiteSpace', 'overflowWrap', 'wordBreak', 'tabSize', 'padding', 'direction']) {
      mirror.style[key] = style[key];
    }
    // Keep unitless line-height unitless. Converting 1.7 to the rounded
    // computed '23.8px' changes Blink's subpixel rounding on every line,
    // so the find highlight can drift several pixels down long notes.
    const lineHeight = target.computedStyleMap?.().get('line-height');
    if (lineHeight) mirror.style.lineHeight = lineHeight.toString();
    // clientWidth/clientHeight are integers; retain the fractional viewport
    // dimensions so wrapping stays identical at Windows display scaling.
    const rect = target.getBoundingClientRect();
    mirror.style.width = (rect.width - (target.offsetWidth - target.clientWidth)) + 'px';
    mirror.style.height = (rect.height - (target.offsetHeight - target.clientHeight)) + 'px';
    mirror.scrollTop = target.scrollTop;
    mirror.scrollLeft = target.scrollLeft;
  }

  function releaseTarget() {
    target?.removeEventListener('scroll', syncMirror);
    resizeObserver?.disconnect();
    resizeObserver = null;
    mirror?.remove();
    mirror = null;
    sourceNode = null;
    runs = [];
    target = null;
    clearHighlights();
  }

  function paint() {
    clearHighlights();
    if (!matches.length || !target || !CSS.highlights || typeof Highlight === 'undefined') return;
    // Limit rendered highlight ranges, not the match count or navigation.
    const half = Math.floor(HIGHLIGHT_LIMIT / 2);
    const start = Math.max(0, Math.min(current - half, matches.length - HIGHLIGHT_LIMIT));
    const ranges = matches.slice(start, start + HIGHLIGHT_LIMIT).map(toRange).filter(Boolean);
    const active = toRange(matches[current]);
    const allHighlight = new Highlight(...ranges);
    const activeHighlight = new Highlight(...(active ? [active] : []));
    activeHighlight.priority = 1;
    CSS.highlights.set(mirror ? SOURCE_ALL : ALL, allHighlight);
    CSS.highlights.set(mirror ? SOURCE_ACTIVE : ACTIVE, activeHighlight);
  }

  function reveal() {
    const range = toRange(matches[current]);
    if (!range || !target) return;
    syncMirror();
    const rect = range.getBoundingClientRect();
    const viewport = target.getBoundingClientRect();
    // Keep the search field focused and move only the note's own scrollable area.
    if (rect.top < viewport.top + 8 || rect.bottom > viewport.top + target.clientHeight - 8) {
      target.scrollTop += rect.top - viewport.top - target.clientHeight * 0.35;
      syncMirror();
    }
  }

  function updateCount() {
    count.textContent = !input.value ? '' : matches.length ? (current + 1) + ' / ' + matches.length : '0 / 0';
    count.classList.toggle('no-results', !!input.value && !matches.length);
    prev.disabled = next.disabled = !matches.length;
  }

  function refresh(preserve = false) {
    if (!bar || bar.hidden || switching || !config.isEditor()) return;
    clearTimeout(timer); timer = null;
    const query = input.value;
    const oldTarget = target;
    const oldIndex = current;
    let newTarget = config.getTarget();
    if (query && newTarget?.querySelector('.md-preview-notice')) {
      switching = true;
      config.ensureFullText();
      switching = false;
      newTarget = config.getTarget();
      requestAnimationFrame(() => { if (!bar.hidden) input.focus({ preventScroll: true }); });
    }
    releaseTarget();
    matches = [];
    current = -1;
    if (!query || !newTarget) { updateCount(); return; }
    target = newTarget;
    let text;
    if (target.tagName === 'TEXTAREA') {
      text = target.value;
      mirror = document.createElement('div');
      mirror.className = 'note-find-mirror';
      mirror.setAttribute('aria-hidden', 'true');
      sourceNode = document.createTextNode(text + (text.endsWith('\n') ? '\u200b' : ''));
      mirror.appendChild(sourceNode);
      target.before(mirror);
      syncMirror();
      target.addEventListener('scroll', syncMirror, { passive: true });
      resizeObserver = new ResizeObserver(syncMirror);
      resizeObserver.observe(target);
    } else {
      const result = previewText(target);
      text = result.text;
      runs = result.runs;
    }
    matches = literalMatches(text, query);
    if (matches.length) current = preserve && oldTarget === target ? Math.max(0, Math.min(oldIndex, matches.length - 1)) : 0;
    updateCount();
    paint();
    // For typing inside the editor, refresh counts without taking the user's scroll position.
    if (current >= 0 && !preserve) reveal();
  }

  function schedule(preserve = false) {
    if (!bar || bar.hidden || composing || switching) return;
    clearTimeout(timer);
    timer = setTimeout(() => refresh(preserve), 80);
  }

  function step(direction) {
    if (!bar || bar.hidden) return;
    if (timer) { clearTimeout(timer); timer = null; refresh(false); }
    if (!matches.length) return;
    current = (current + direction + matches.length) % matches.length;
    updateCount();
    paint();
    reveal();
  }

  function open() {
    if (!bar || !config.isEditor()) return;
    if (bar.hidden) {
      bar.hidden = false;
      button.setAttribute('aria-expanded', 'true');
      refresh();
      requestAnimationFrame(() => config.onLayout?.());
    }
    input.focus({ preventScroll: true });
    input.select();
    // The editor may be mounting a new textarea in this frame.
    requestAnimationFrame(() => {
      if (!bar.hidden && config.isEditor()) input.focus({ preventScroll: true });
    });
  }

  function close(restoreFocus = true) {
    if (!bar || bar.hidden) return;
    clearTimeout(timer); timer = null;
    releaseTarget();
    matches = []; current = -1;
    bar.hidden = true;
    button.setAttribute('aria-expanded', 'false');
    updateCount();
    requestAnimationFrame(() => config.onLayout?.());
    if (restoreFocus) button.focus({ preventScroll: true });
  }

  function setup(options) {
    config = options;
    bar = document.getElementById('note-find-bar');
    input = document.getElementById('note-find-input');
    count = document.getElementById('note-find-count');
    prev = document.getElementById('btn-find-prev');
    next = document.getElementById('btn-find-next');
    button = document.getElementById('btn-note-find');
    if (!bar || !input || !button) return;
    button.addEventListener('click', () => bar.hidden ? open() : close());
    input.addEventListener('input', () => schedule());
    input.addEventListener('compositionstart', () => { composing = true; });
    input.addEventListener('compositionend', () => { composing = false; schedule(); });
    input.addEventListener('keydown', e => {
      if (e.isComposing || e.key !== 'Enter') return;
      e.preventDefault();
      // Finish a pending query before stepping, so first Enter does not skip result 1.
      if (timer) { clearTimeout(timer); timer = null; refresh(false); }
      else step(e.shiftKey ? -1 : 1);
    });
    prev.addEventListener('click', () => { step(-1); input.focus({ preventScroll: true }); });
    next.addEventListener('click', () => { step(1); input.focus({ preventScroll: true }); });
    document.getElementById('btn-find-close').addEventListener('click', () => close());
    document.addEventListener('keydown', e => {
      if (!config.isEditor() || e.isComposing || e.defaultPrevented) return;
      const modal = [...document.querySelectorAll('.dialog-overlay')].some(el => getComputedStyle(el).display !== 'none');
      if (modal) return;
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'f') {
        e.preventDefault(); open();
      } else if (e.key === 'Escape' && !bar.hidden) {
        e.preventDefault(); close();
      }
    });
    updateCount();
  }

  return { setup, refresh, schedule, close, literalMatches };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = NoteFind;
