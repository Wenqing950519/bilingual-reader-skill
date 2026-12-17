/* Personal annotations: local DOM + localStorage only. No network calls. */
(() => {
  'use strict';
  const reading = document.getElementById('reading');
  const panel = document.getElementById('notes-panel');
  if (!reading || !panel || window.readerAnnotations) return;
  const $ = id => document.getElementById(id);
  const root = document.documentElement;
  const documentId = reading.dataset.documentId;
  if (!documentId) return;
  const key = 'bilingual-notes:v1:' + documentId;
  const colors = ['yellow', 'green', 'blue', 'pink'];
  const anchors = new Map();
  const empty = () => ({version: 1, documentId, title: document.title, sourceUrl: reading.dataset.sourceUrl || '', annotations: [], deleted: {}});
  let state = empty(), activeId = null, pending = [], paletteId = null, palettePinned = false, removed = null, unavailable = false, orphanCount = 0;
  let statusText = '筆記只儲存在此瀏覽器；可匯出備份。';
  const clone = value => JSON.parse(JSON.stringify(value));
  const stamp = previous => new Date(Math.max(Date.now(), (Date.parse(previous) || 0) + 1)).toISOString();
  function status(message, error = false) {
    if (message) statusText = message;
    const messageText = statusText + (orphanCount ? ` 有 ${orphanCount} 筆標記無法定位，筆記仍完整保留。` : '');
    if ($('annotation-status').textContent !== messageText) $('annotation-status').textContent = messageText;
    $('annotation-status').dataset.error = String(error || unavailable || orphanCount > 0);
  }
  function validate(data) {
    if (!data || data.version !== 1 || data.documentId !== documentId || !Array.isArray(data.annotations) || data.annotations.length > 3000) throw Error('備份格式不符，或不屬於這篇文章。');
    const ids = new Set();
    for (const a of data.annotations) {
      if (!a || typeof a.id !== 'string' || !/^[\w-]{1,100}$/.test(a.id) || ids.has(a.id) || !colors.includes(a.color) || typeof a.note !== 'string' || a.note.length > 20000 || !Number.isFinite(Date.parse(a.updatedAt)) || !Number.isFinite(Date.parse(a.createdAt)) || !Array.isArray(a.targets) || a.targets.length > 2000) throw Error('筆記資料不完整，未匯入任何變更。');
      ids.add(a.id);
      if (a.highlighted !== undefined && typeof a.highlighted !== 'boolean') throw Error('螢光標記狀態格式不符。');
      for (const t of a.targets) if (!t || typeof t.anchor !== 'string' || !/^[\w:.-]{1,200}$/.test(t.anchor) || !Number.isInteger(t.start) || !Number.isInteger(t.end) || t.start < 0 || t.end <= t.start || t.end > 10000000 || typeof t.quote !== 'string' || !t.quote || t.quote.length > 100000 || (t.evidence !== undefined && (typeof t.evidence !== 'string' || t.evidence.length > 100000)) || typeof t.prefix !== 'string' || typeof t.suffix !== 'string' || t.prefix.length > 100 || t.suffix.length > 100) throw Error('標記位置資料不完整，未匯入任何變更。');
    }
    const deleted = data.deleted || {};
    if (typeof deleted !== 'object' || Array.isArray(deleted) || Object.keys(deleted).length > 10000) throw Error('刪除紀錄格式不符。');
    for (const [id, when] of Object.entries(deleted)) if (!/^[\w-]{1,100}$/.test(id) || !Number.isFinite(Date.parse(when))) throw Error('刪除紀錄格式不符。');
    return {...empty(), annotations: clone(data.annotations), deleted: {...deleted}};
  }
  function merge(first, second) {
    const map = new Map(first.annotations.map(a => [a.id, a]));
    const deleted = {...first.deleted};
    for (const [id, time] of Object.entries(second.deleted)) if (!deleted[id] || time > deleted[id]) deleted[id] = time;
    for (const a of second.annotations) if (!map.has(a.id) || a.updatedAt >= map.get(a.id).updatedAt) map.set(a.id, a);
    return {...empty(), deleted, annotations: [...map.values()].filter(a => !deleted[a.id] || a.updatedAt > deleted[a.id])};
  }
  function persist() {
    if (unavailable) { status('無法寫入瀏覽器儲存空間；請匯出備份或另存含筆記 HTML。', true); return; }
    try {
      const stored = localStorage.getItem(key);
      if (stored) state = merge(validate(JSON.parse(stored)), state);
      localStorage.setItem(key, JSON.stringify(state));
      status('已自動儲存在此瀏覽器。');
    } catch { unavailable = true; status('無法寫入瀏覽器儲存空間；請匯出備份或另存含筆記 HTML。', true); }
  }
  function register() {
    for (const node of reading.querySelectorAll('[data-segment]')) {
      const en = [...node.children].find(c => c.classList.contains('original-text')) || node;
      en.dataset.annotationAnchor = node.dataset.segment + ':en';
      anchors.set(en.dataset.annotationAnchor, en);
    }
    for (const node of reading.querySelectorAll('[data-translation]')) { node.dataset.annotationAnchor = node.dataset.translation + ':zh'; anchors.set(node.dataset.annotationAnchor, node); }
    for (const node of reading.querySelectorAll('[data-annotation-anchor]')) if (!node.closest('[data-reader-ui]')) anchors.set(node.dataset.annotationAnchor, node);
    let extra = 0;
    for (const node of reading.querySelectorAll('p,td,th,li,figcaption,pre,h1,h2,h3,h4,h5,h6')) {
      if (node.closest('[data-annotation-anchor],[data-reader-ui],.source-meta,.endnote') || node.querySelector('[data-annotation-anchor],p,td,th,li,pre')) continue;
      do { extra++; } while (anchors.has('raw:extra-' + extra));
      node.dataset.annotationAnchor = 'raw:extra-' + extra;
      anchors.set(node.dataset.annotationAnchor, node);
    }
  }
  function textNodes(element) {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT, {acceptNode(node) {
      return node.parentElement.closest('math,svg,script,style,textarea,[data-reader-ui]') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT;
    }});
    const nodes = []; let node;
    while ((node = walker.nextNode())) nodes.push(node);
    return nodes;
  }
  const textOf = element => textNodes(element).map(n => n.data).join('');
  const quoted = target => target.evidence || target.quote;
  function selectedEvidence(range, element) {
    // Keep MathML out of mutable highlight offsets, but preserve its evidence in notes.
    const clipped = document.createRange(); clipped.selectNodeContents(element);
    if (element.contains(range.startContainer)) clipped.setStart(range.startContainer, range.startOffset);
    if (element.contains(range.endContainer)) clipped.setEnd(range.endContainer, range.endOffset);
    const fragment = clipped.cloneContents();
    const originalMath = [...element.querySelectorAll('math')].filter(math => clipped.intersectsNode(math));
    const copiedMath = [...fragment.querySelectorAll('math')];
    for (const node of fragment.querySelectorAll('script,style,textarea,[data-reader-ui]')) node.remove();
    for (const [index, math] of copiedMath.entries()) {
      const original = originalMath.length === copiedMath.length && originalMath[index];
      const fullRange = document.createRange(); if (original) fullRange.selectNode(original);
      const complete = original && clipped.compareBoundaryPoints(Range.START_TO_START, fullRange) <= 0 && clipped.compareBoundaryPoints(Range.END_TO_END, fullRange) >= 0;
      const tex = complete && (math.getAttribute('alttext') || math.querySelector('annotation[encoding="application/x-tex"]')?.textContent);
      for (const annotation of math.querySelectorAll('annotation,annotation-xml')) annotation.remove();
      math.replaceWith(document.createTextNode(tex ? ' $' + tex + '$ ' : math.textContent));
    }
    return fragment.textContent;
  }
  function visible(element, anchor) {
    if ((root.dataset.mode === 'original' && anchor.endsWith(':zh')) || (root.dataset.mode === 'translation' && anchor.endsWith(':en'))) return false;
    for (let node = element; node && node !== reading; node = node.parentElement) if (node.hidden || getComputedStyle(node).display === 'none') return false;
    return true;
  }
  function capture() {
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || !selection.rangeCount) return [];
    const range = selection.getRangeAt(0), targets = [];
    for (const [anchor, element] of anchors) {
      if (!range.intersectsNode(element) || !visible(element, anchor)) continue;
      let offset = 0, start = null, end = null;
      for (const node of textNodes(element)) {
        if (range.intersectsNode(node)) {
          const from = range.startContainer === node ? range.startOffset : 0;
          const to = range.endContainer === node ? range.endOffset : node.length;
          if (to > from) { if (start === null) start = offset + from; end = offset + to; }
        }
        offset += node.length;
      }
      if (start !== null && end > start) {
        const text = textOf(element), quote = text.slice(start, end);
        if (quote.trim()) {
          const target = {anchor, start, end, quote, prefix: text.slice(Math.max(0, start - 32), start), suffix: text.slice(end, end + 32)};
          const evidence = selectedEvidence(range, element);
          if (evidence !== quote) target.evidence = evidence;
          targets.push(target);
        }
      }
    }
    return targets;
  }
  function exactMatches(targets) {
    return state.annotations.filter(a => a.targets.length === targets.length && targets.length && targets.every(target => a.targets.some(saved => {
      if (saved.anchor !== target.anchor || saved.quote !== target.quote) return false;
      const element = anchors.get(saved.anchor), text = element && textOf(element);
      const position = element && locate(saved, text), selected = element && locate(target, text);
      return position && selected && position.start === selected.start && position.end === selected.end;
    })));
  }
  function updatePalette() {
    const a = state.annotations.find(item => item.id === paletteId);
    for (const button of document.querySelectorAll('[data-highlight]')) {
      const pressed = !!a && a.highlighted !== false && a.color === button.dataset.highlight;
      button.setAttribute('aria-pressed', String(pressed));
      const label = {yellow:'黃色',green:'綠色',blue:'藍色',pink:'粉色'}[button.dataset.highlight];
      button.title = pressed ? '取消' + label + '螢光（保留筆記）' : (a ? '改為' : '劃上') + label + '螢光';
      button.setAttribute('aria-label', button.title);
    }
    document.querySelector('[data-add-selection-note]').textContent = a?.note ? '編輯筆記' : '加筆記';
  }
  function showPalette(rect) {
    const tools = $('selection-tools'); tools.hidden = false;
    updatePalette();
    const width = tools.offsetWidth || 274, height = tools.offsetHeight || 58;
    tools.style.left = Math.max(8, Math.min(innerWidth - width - 8, rect.left)) + 'px';
    tools.style.top = Math.max(72, Math.min(innerHeight - height - 8, rect.top > height + 72 ? rect.top - height - 8 : rect.bottom + 8)) + 'px';
  }
  function hidePalette() { $('selection-tools').hidden = true; palettePinned = false; paletteId = null; pending = []; }
  function selectionChanged() {
    if (panel.contains(document.activeElement)) return;
    const targets = capture();
    if (!targets.length) { if (!palettePinned) hidePalette(); return; }
    pending = targets; palettePinned = false;
    const matches = exactMatches(targets); paletteId = (matches.findLast(a => a.highlighted !== false) || matches.at(-1))?.id || null;
    const range = window.getSelection().getRangeAt(0);
    showPalette(range.getBoundingClientRect ? range.getBoundingClientRect() : {left: 20, top: 100, bottom: 125});
  }
  function locate(target, text) {
    const context = i => (!target.prefix || text.slice(Math.max(0, i - target.prefix.length), i) === target.prefix) && (!target.suffix || text.slice(i + target.quote.length, i + target.quote.length + target.suffix.length) === target.suffix);
    if (text.slice(target.start, target.end) === target.quote && context(target.start)) return {start: target.start, end: target.end};
    const found = []; let at = -1;
    while ((at = text.indexOf(target.quote, at + 1)) !== -1 && found.length < 1000) found.push(at);
    const matched = found.filter(context);
    const start = matched.length === 1 ? matched[0] : found.length === 1 ? found[0] : null;
    return start === null ? null : {start, end: start + target.quote.length};
  }
  function clearMarks(container) {
    for (const mark of container.querySelectorAll('mark[data-annotation-ids]')) { const parent = mark.parentNode; mark.replaceWith(...mark.childNodes); parent.normalize(); }
  }
  function renderHighlights() {
    clearMarks(reading); orphanCount = 0;
    const ranges = new Map();
    for (const a of state.annotations) for (const target of a.highlighted === false ? [] : a.targets) {
      const element = anchors.get(target.anchor), located = element && locate(target, textOf(element));
      if (!located) { orphanCount++; continue; }
      if (!ranges.has(target.anchor)) ranges.set(target.anchor, []);
      ranges.get(target.anchor).push({...located, annotation: a});
    }
    for (const [anchor, spans] of ranges) {
      const element = anchors.get(anchor); let offset = 0;
      for (const node of textNodes(element)) {
        const start = offset, end = offset + node.length, hits = spans.filter(s => s.start < end && s.end > start); offset = end;
        if (!hits.length) continue;
        const cuts = [...new Set([start, end, ...hits.flatMap(s => [Math.max(start, s.start), Math.min(end, s.end)])])].sort((a, b) => a - b);
        const fragment = document.createDocumentFragment();
        for (let i = 0; i < cuts.length - 1; i++) {
          const from = cuts[i], to = cuts[i + 1], covering = hits.filter(s => s.start < to && s.end > from).map(s => s.annotation);
          const text = document.createTextNode(node.data.slice(from - start, to - start));
          if (!covering.length) { fragment.append(text); continue; }
          const mark = document.createElement('mark'), top = covering[covering.length - 1];
          mark.dataset.annotationIds = [...new Set(covering.map(a => a.id))].join(' ');
          mark.dataset.color = top.color; mark.tabIndex = 0; mark.setAttribute('role', 'button'); mark.setAttribute('aria-label', top.note ? '檢視筆記：' + top.note.slice(0, 50) : '檢視或編輯螢光標記'); mark.title = top.note || '點一下新增筆記或修改標記'; mark.append(text); fragment.append(mark);
        }
        node.replaceWith(fragment);
      }
    }
  }
  function renderList() {
    const list = $('annotation-list'), query = $('annotation-search').value.trim().toLowerCase(); list.replaceChildren();
    $('annotation-count').textContent = String(state.annotations.length);
    $('notes-toggle').textContent = '筆記 ' + state.annotations.length;
    const records = [...state.annotations].reverse().filter(a => !query || (a.note + ' ' + a.targets.map(quoted).join(' ')).toLowerCase().includes(query));
    if (!records.length) { const p = document.createElement('p'); p.className = 'annotation-empty'; p.textContent = query ? '沒有符合的筆記。' : '尚無筆記。選取正文即可標記，也可以新增整篇閱讀筆記。'; list.append(p); }
    for (const a of records) {
      const card = document.createElement('div'); card.className = 'annotation-card';
      const button = document.createElement('button'); button.type = 'button'; button.dataset.openAnnotation = a.id;
      const meta = document.createElement('span'); meta.className = 'card-meta';
      const dot = document.createElement('span'); dot.className = 'color-dot'; if (a.highlighted !== false) dot.dataset.color = a.color; else dot.classList.add('no-highlight');
      meta.append(dot, document.createTextNode(a.targets.length ? (a.targets[0].anchor.endsWith(':zh') ? '譯文標記' : '原文標記') + (a.targets.length > 1 ? ' · ' + a.targets.length + ' 段' : '') : '閱讀筆記'));
      const quote = document.createElement('span'); quote.className = 'card-quote'; const full = a.targets.map(quoted).join(' / '); quote.textContent = full.length > 150 ? full.slice(0, 150) + '…' : full || '整篇閱讀筆記';
      button.append(meta, quote);
      if (a.note) { const note = document.createElement('span'); note.className = 'card-note'; note.textContent = a.note.length > 180 ? a.note.slice(0, 180) + '…' : a.note; button.append(note); }
      card.append(button); list.append(card);
    }
  }
  function renderPrintout() {
    let output = $('annotation-printout');
    if (!output) { output = document.createElement('div'); output.id = 'annotation-printout'; output.className = 'annotation-printout'; output.dataset.readerUi = ''; reading.append(output); }
    output.replaceChildren(); if (!state.annotations.length) return;
    const heading = document.createElement('h2'); heading.textContent = '我的閱讀筆記與標記'; output.append(heading);
    state.annotations.forEach((a, i) => { const section = document.createElement('section'), title = document.createElement('h3'); title.textContent = `${i + 1}. ${a.targets.length ? '閱讀標記' : '閱讀筆記'}`; section.append(title); for (const target of a.targets) { const q = document.createElement('blockquote'); q.textContent = quoted(target); section.append(q); } if (a.note) { const p = document.createElement('p'); p.textContent = a.note; section.append(p); } output.append(section); });
  }
  function render() {
    renderHighlights(); renderList(); renderPrintout(); updatePalette();
    const active = state.annotations.find(a => a.id === activeId);
    if (active) $('annotation-color').value = active.highlighted === false ? 'none' : active.color;
    status();
  }
  function openPanel(open = true) {
    let position;
    if (open === panel.hidden) {
      const toolbar = parseFloat(getComputedStyle(root).getPropertyValue('--toolbar')) || 68;
      for (const [anchor, element] of anchors) {
        const rect = element.getBoundingClientRect();
        if (rect.width && rect.bottom > toolbar && rect.top < innerHeight && visible(element, anchor)) { position = {element, top: rect.top}; break; }
      }
    }
    panel.hidden = !open; root.dataset.notes = open ? 'open' : 'closed'; $('notes-toggle').setAttribute('aria-expanded', String(open));
    if (open) { delete root.dataset.toc; $('toc-toggle')?.setAttribute('aria-expanded', 'false'); }
    if (position) { const delta = position.element.getBoundingClientRect().top - position.top; if (Math.abs(delta) > 1) window.scrollBy(0, delta); }
  }
  function openEditor(id, focus = false) {
    const a = state.annotations.find(item => item.id === id); if (!a) return;
    activeId = id; openPanel(); $('annotation-editor').hidden = false;
    $('annotation-quote').textContent = a.targets.map(quoted).join('\n\n') || '整篇閱讀筆記';
    $('annotation-note').value = a.note; $('annotation-color').value = a.highlighted === false ? 'none' : a.color; $('annotation-jump').hidden = !a.targets.length;
    if (focus) $('annotation-note').focus();
  }
  function add(color, note = false, whole = false) {
    const targets = whole ? [] : pending.length ? clone(pending) : capture();
    if (!whole && !targets.length) { status('請先選取正文中的文字。'); return; }
    const matches = whole ? [] : exactMatches(targets);
    let a = matches.find(item => item.id === paletteId) || matches.findLast(item => item.highlighted !== false) || matches.at(-1);
    if (note && a) {
      a.targets = clone(targets); a.updatedAt = stamp(a.updatedAt);
      render(); persist(); hidePalette(); openEditor(a.id, true); return;
    }
    if (a && a.highlighted !== false && a.color === color) {
      const deletions = new Set();
      for (const item of matches) {
        if (item.note) { item.highlighted = false; item.updatedAt = stamp(item.updatedAt); }
        else { removed = clone(item); state.deleted[item.id] = stamp(item.updatedAt); deletions.add(item.id); }
      }
      state.annotations = state.annotations.filter(item => !deletions.has(item.id));
      if (deletions.has(activeId)) { activeId = null; $('annotation-editor').hidden = true; }
      $('annotation-undo').hidden = !removed;
      paletteId = matches.find(item => item.note)?.id || null;
    } else if (a) {
      for (const item of matches) { item.color = color; item.highlighted = true; item.updatedAt = stamp(item.updatedAt); }
      paletteId = a.id;
    } else {
      const now = stamp(); a = {id: crypto.randomUUID ? crypto.randomUUID() : 'note-' + Date.now() + '-' + Math.random().toString(36).slice(2), color, highlighted: true, note: '', targets, createdAt: now, updatedAt: now};
      state.annotations.push(a); paletteId = a.id;
    }
    pending = targets; palettePinned = true; window.getSelection()?.removeAllRanges(); render(); persist();
    if (note || whole) { hidePalette(); openEditor(a.id, true); }
    else { $('selection-tools').hidden = false; updatePalette(); }
  }
  function remove(id) {
    const a = state.annotations.find(item => item.id === id); if (!a) return;
    removed = clone(a); state.deleted[id] = stamp(a.updatedAt); state.annotations = state.annotations.filter(item => item.id !== id);
    if (activeId === id) { activeId = null; $('annotation-editor').hidden = true; }
    $('annotation-undo').hidden = false; render(); persist();
  }
  function undo() {
    if (!removed) return; removed.updatedAt = stamp(state.deleted[removed.id]); state.annotations.push(removed); removed = null; $('annotation-undo').hidden = true; render(); persist();
  }
  function jump(id) {
    const a = state.annotations.find(item => item.id === id); if (!a) return;
    const marks = [...reading.querySelectorAll('mark[data-annotation-ids]')], mark = marks.find(m => m.dataset.annotationIds.split(' ').includes(id));
    const first = a.targets.find(t => anchors.has(t.anchor) && locate(t, textOf(anchors.get(t.anchor))));
    const destination = mark || (first && anchors.get(first.anchor));
    if (!destination) { status('此筆標記無法定位，仍可在筆記面板閱讀或匯出。'); return; }
    const anchor = destination.closest('[data-annotation-anchor]').dataset.annotationAnchor;
    if ((root.dataset.mode === 'original' && anchor.endsWith(':zh')) || (root.dataset.mode === 'translation' && anchor.endsWith(':en'))) { const mode = $('mode'); if (mode) { mode.value = 'bilingual'; mode.dispatchEvent(new Event('change')); } else root.dataset.mode = 'bilingual'; }
    destination.scrollIntoView({block: 'center', behavior: 'auto'}); if (!destination.hasAttribute('tabindex')) destination.tabIndex = -1; destination.focus({preventScroll: true});
  }
  function importData(data) { const incoming = validate(data); state = merge(state, incoming); render(); persist(); return state.annotations.length; }
  function exportJSON() { return JSON.stringify(state, null, 2); }
  function exportMarkdown() {
    const lines = ['# ' + state.title.replace(/\r?\n/g, ' ') + '：閱讀筆記', '', '來源：' + state.sourceUrl, ''];
    state.annotations.forEach((a, i) => { lines.push('## ' + (i + 1) + '. ' + (a.targets.length ? '閱讀標記' : '閱讀筆記'), '', '顏色：' + (a.highlighted === false ? '未劃色（保留筆記）' : {yellow:'黃',green:'綠',blue:'藍',pink:'粉'}[a.color]), ''); for (const t of a.targets) lines.push(...quoted(t).split(/\r?\n/).map(line => '> ' + line), ''); if (a.note) lines.push(a.note, ''); });
    return lines.join('\n');
  }
  function exportHtml() {
    const copy = document.documentElement.cloneNode(true); clearMarks(copy); copy.dataset.notes = 'closed';
    copy.querySelector('#notes-panel').hidden = true; copy.querySelector('#selection-tools').hidden = true; copy.querySelector('#annotation-editor').hidden = true;
    copy.querySelector('#annotation-list').replaceChildren(); copy.querySelector('#annotation-note').textContent = ''; copy.querySelector('#annotation-printout')?.replaceChildren();
    copy.querySelector('#notes-toggle').setAttribute('aria-expanded', 'false');
    let saved = copy.querySelector('#reader-saved-annotations');
    if (!saved) { saved = document.createElement('script'); saved.id = 'reader-saved-annotations'; saved.type = 'application/json'; }
    // Bootstrap must exist before the executable reader script runs during parsing.
    copy.querySelector('head').append(saved);
    saved.textContent = JSON.stringify(state).replace(/</g, '\\u003c');
    return '<!doctype html>\n' + copy.outerHTML;
  }
  function download(text, suffix, mime) {
    const url = URL.createObjectURL(new Blob([text], {type: mime})), a = document.createElement('a');
    a.href = url; a.download = 'reading-notes-' + documentId.slice(0, 12) + suffix; a.hidden = true; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 20000);
  }
  register();
  const embedded = $('reader-saved-annotations');
  if (embedded?.textContent.trim()) try { state = merge(state, validate(JSON.parse(embedded.textContent))); } catch (error) { status(error.message, true); }
  try { const stored = localStorage.getItem(key); if (stored) state = merge(state, validate(JSON.parse(stored))); } catch { unavailable = true; status('瀏覽器未允許本機儲存，或舊資料無法讀取；請使用匯出備份。', true); }
  $('notes-toggle').addEventListener('click', () => openPanel(panel.hidden));
  $('notes-close').addEventListener('click', () => { openPanel(false); $('notes-toggle').focus(); });
  $('selection-tools').addEventListener('pointerdown', event => event.preventDefault());
  for (const button of document.querySelectorAll('[data-highlight]')) button.addEventListener('click', () => add(button.dataset.highlight));
  document.querySelector('[data-add-selection-note]').addEventListener('click', () => add('yellow', true));
  $('notes-new').addEventListener('click', () => add('yellow', true, true));
  $('annotation-note').addEventListener('input', () => { const a = state.annotations.find(item => item.id === activeId); if (!a) return; a.note = $('annotation-note').value; a.updatedAt = stamp(a.updatedAt); renderList(); renderPrintout(); persist(); });
  $('annotation-color').addEventListener('change', () => { const a = state.annotations.find(item => item.id === activeId); if (!a) return; a.highlighted = $('annotation-color').value !== 'none'; if (a.highlighted) a.color = $('annotation-color').value; a.updatedAt = stamp(a.updatedAt); render(); persist(); });
  $('annotation-delete').addEventListener('click', () => remove(activeId)); $('annotation-undo').addEventListener('click', undo); $('annotation-jump').addEventListener('click', () => jump(activeId));
  $('annotation-search').addEventListener('input', renderList);
  $('annotation-list').addEventListener('click', event => { const button = event.target.closest('[data-open-annotation]'); if (button) openEditor(button.dataset.openAnnotation); });
  function openMarkPalette(mark) { const a = state.annotations.find(item => item.id === mark.dataset.annotationIds.split(' ').at(-1)); if (!a) return; pending = clone(a.targets); paletteId = a.id; palettePinned = true; showPalette(mark.getBoundingClientRect()); }
  reading.addEventListener('click', event => { const mark = event.target.closest('mark[data-annotation-ids]'); if (mark && window.getSelection()?.isCollapsed) { event.preventDefault(); openMarkPalette(mark); } });
  reading.addEventListener('keydown', event => { const mark = event.target.closest('mark[data-annotation-ids]'); if (mark && ['Enter',' '].includes(event.key)) { event.preventDefault(); openMarkPalette(mark); document.querySelector('[data-highlight]').focus(); } });
  document.addEventListener('pointerdown', event => { if (!event.target.closest('#selection-tools,#notes-panel,mark[data-annotation-ids]')) hidePalette(); });
  document.addEventListener('selectionchange', selectionChanged); document.addEventListener('mouseup', selectionChanged); document.addEventListener('touchend', selectionChanged);
  document.addEventListener('keydown', event => { if (event.key === 'Escape') { hidePalette(); openPanel(false); } if (event.ctrlKey || event.metaKey || event.altKey || event.target.closest('input,textarea,select,[contenteditable=true]')) return; if (['h','n'].includes(event.key.toLowerCase()) && capture().length) { pending = capture(); event.preventDefault(); add('yellow', event.key.toLowerCase() === 'n'); } });
  addEventListener('scroll', hidePalette, {passive: true});
  $('notes-export-json').addEventListener('click', () => download(exportJSON(), '.json', 'application/json;charset=utf-8'));
  $('notes-export-md').addEventListener('click', () => download(exportMarkdown(), '.md', 'text/markdown;charset=utf-8'));
  $('notes-export-html').addEventListener('click', () => download(exportHtml(), '.html', 'text/html;charset=utf-8'));
  $('notes-import').addEventListener('click', () => $('notes-import-file').click());
  $('notes-import-file').addEventListener('change', async () => { const input = $('notes-import-file'), file = input.files[0]; if (!file) return; try { if (file.size > 12000000) throw Error('備份超過 12 MB，未匯入。'); importData(JSON.parse(await file.text())); } catch (error) { status(error.message || '無法匯入備份，原有筆記保留。', true); } input.value = ''; });
  addEventListener('storage', event => { if (event.key !== key || !event.newValue) return; try { state = merge(state, validate(JSON.parse(event.newValue))); render(); } catch {} });
  addEventListener('beforeprint', renderPrintout);
  window.readerAnnotations = Object.freeze({getState: () => clone(state), importData, exportJSON, exportMarkdown, exportHtml, remove, undo, render});
  render();
})();
