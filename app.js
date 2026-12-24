'use strict';

const WELCOME = `# Bienvenido a Capital

Capital es un editor de Markdown que muestra el texto ya formateado mientras escribís. Los símbolos aparecen solo cuando el cursor está encima.

Para empezar, abrí la carpeta donde guardás tus escritos con **Abrir carpeta**, a la izquierda. Los cambios se guardan solos en el archivo.

En el menú **Estilo** elegís la fuente, la letra capitular, el tamaño de página y cómo se ven los capítulos.

# Lo básico

Un numeral y un espacio al principio de la línea crean un capítulo, que siempre empieza en una página nueva. Dos numerales, un subtítulo. Tres guiones seguidos y Enter dejan un salto de página.

> Las citas empiezan con el signo mayor.
`;

const $ = (id) => document.getElementById(id);
const shell = $('shell'), desk = $('desk'), tree = $('tree'), book = $('book'), pagesEl = $('pages');
const state = { editor: null, root: null, file: null, target: null, dirty: false, loading: false, openDirs: new Set(), step: 0, tocClosed: new Set() };
const FS_OK = 'showDirectoryPicker' in window;
const PAGES_OK = CSS.supports('column-wrap', 'wrap') && CSS.supports('column-height', '1px');

/* ---------- Estilo del libro ---------- */
const FONTS = [
  { id: 'Gelasio', note: 'Sobria, de pantalla' },
  { id: 'EB Garamond', note: 'Garamond renacentista', scale: 1.08 },
  { id: 'Cormorant Garamond', note: 'Garamond elegante', scale: 1.16 },
  { id: 'Libre Baskerville', note: 'Baskerville', scale: 0.9 },
  { id: 'Crimson Pro', note: 'Libro contemporáneo', scale: 1.08 },
  { id: 'Spectral', note: 'Editorial' },
  { id: 'Literata', note: 'Para lectura larga', scale: 0.96 },
  { id: 'Alegreya', note: 'Caligráfica', scale: 1.02 },
  { id: 'IM Fell English', note: 'Imprenta antigua', scale: 1.04 },
];
const OPTIONS = {
  dropcap: [['none', 'Ninguna'], ['clasica', 'Clásica'], ['elevada', 'Elevada'], ['ornamental', 'Ornamental']],
  dropLines: [['2', '2 líneas'], ['3', '3 líneas'], ['4', '4 líneas']],
  chapter: [['versalitas', 'Versalitas'], ['ornamento', 'Con ornamento'], ['cursiva', 'Cursiva'], ['moderno', 'Moderno']],
  level: [['auto', 'Automático'], ['1', '#'], ['2', '##']],
  breaks: [['titulos', 'Todos los títulos'], ['capitulos', 'Solo capítulos']],
  quote: [['cursiva', 'Cursiva'], ['clasica', 'Clásica'], ['linea', 'Con línea'], ['comillas', 'Con comillas']],
  scene: [['asterismo', '⁂'], ['asteriscos', '* * *'], ['hoja', '❦'], ['blanco', 'En blanco']],
  notes: [['numeros', '¹ ² ³'], ['bordo', '¹ ² ³ en bordó'], ['simbolos', '* † ‡']],
  olStyle: [['decimal', '1.'], ['paren', '1)'], ['alpha', 'a.'], ['roman', 'i.']],
  ulStyle: [['disc', '•'], ['dash', '—'], ['circle', '◦']],
  para: [['sangria', 'Sangría'], ['amplia', 'Sangría amplia'], ['nada', 'Sin sangría'], ['espacio', 'Espacio entre párrafos']],
  page: [['a5', 'Novela A5'], ['6x9', '6 × 9 in'], ['a4', 'A4'], ['continuo', 'Sin páginas']],
};
const PRESETS = {
  tinta: { name: 'Capital', desc: 'Sobria y legible', font: 'Gelasio', size: 17, leading: 1.85, dropcap: 'none', firstline: false, chapter: 'versalitas', para: 'amplia', justify: false },
  clasico: { name: 'Clásico', desc: 'Novela tradicional', font: 'EB Garamond', size: 17, leading: 1.6, dropcap: 'clasica', firstline: true, chapter: 'ornamento', para: 'sangria', justify: true },
  antiguo: { name: 'Edición antigua', desc: 'Imprenta de época', font: 'IM Fell English', size: 17, leading: 1.65, dropcap: 'ornamental', firstline: true, chapter: 'versalitas', para: 'sangria', justify: true },
  moderno: { name: 'Contemporáneo', desc: 'Limpio y actual', font: 'Literata', size: 16.5, leading: 1.75, dropcap: 'elevada', firstline: false, chapter: 'moderno', para: 'sangria', justify: false },
};
const PAGE_SIZES = { a5: [148, 210], '6x9': [152.4, 228.6], a4: [210, 297] };
const STYLE_KEYS = ['font', 'size', 'leading', 'dropcap', 'firstline', 'chapter', 'para', 'justify'];
const presetValues = (p) => Object.fromEntries(STYLE_KEYS.map((k) => [k, p[k]]));
const STYLE_DEFAULTS = { preset: 'tinta', ...presetValues(PRESETS.tinta), page: 'a5', folios: true, chapterSpace: true, level: 'auto', breaks: 'titulos', dropLines: '3', olStyle: 'decimal', ulStyle: 'disc', quote: 'cursiva', scene: 'asterismo', notes: 'numeros' };
// Opciones que no forman parte de los estilos predefinidos: cambiarlas no deselecciona el estilo
const LOOSE_KEYS = ['page', 'level', 'breaks', 'dropLines', 'olStyle', 'ulStyle', 'quote', 'scene', 'notes'];
// Un párrafo con solo este signo es un cambio de escena (se escribe *** y Enter)
const SCENE = '⁂';
let style = { ...STYLE_DEFAULTS };

/* ---------- Guardado de preferencias ---------- */
function pref(key, fallback) {
  try { const v = localStorage.getItem('tinta:' + key); return v === null ? fallback : JSON.parse(v); } catch (e) { return fallback; }
}
function setPref(key, value) {
  try { localStorage.setItem('tinta:' + key, JSON.stringify(value)); } catch (e) {}
}
function idb() {
  return new Promise((res, rej) => {
    const r = indexedDB.open('tinta', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function kv(key, value) {
  const db = await idb();
  return new Promise((res, rej) => {
    const store = db.transaction('kv', value === undefined ? 'readonly' : 'readwrite').objectStore('kv');
    const q = value === undefined ? store.get(key) : store.put(value, key);
    q.onsuccess = () => res(q.result);
    q.onerror = () => rej(q.error);
  });
}

/* ---------- Ajustes compartidos entre equipos ---------- */
// Se guardan también en "capital-ajustes.json", dentro de la carpeta abierta. Si esa carpeta está en
// Google Drive, las palabras del diccionario, los estilos propios y el estilo de cada archivo pasan
// solos a la otra computadora. Al leer se mezclan: gana el cambio más reciente de cada cosa.
const SYNC_FILE = 'capital-ajustes.json';
const SYNC_KEYS = ['spellWords', 'myStyles', 'bookStyles', 'versionDays', 'positions'];

function setSyncedPref(key, value) { setPref(key, value); scheduleSync(); }
function scheduleSync() { clearTimeout(scheduleSync.timer); scheduleSync.timer = setTimeout(syncNow, 1500); }

function mergeSync(a, b) {
  const newer = (x, y) => (!x ? y : !y ? x : (y.t || 0) > (x.t || 0) ? y : x);
  const byKey = (x = {}, y = {}) => { const out = { ...x }; for (const k in y) out[k] = newer(x[k], y[k]); return out; };
  return {
    spellWords: [...new Set([...(a.spellWords || []), ...(b.spellWords || [])])].sort((x, y) => x.localeCompare(y, 'es')),
    myStyles: byKey(a.myStyles, b.myStyles),
    bookStyles: byKey(a.bookStyles, b.bookStyles),
    positions: byKey(a.positions, b.positions),
    versionDays: newer(a.versionDays, b.versionDays) || {},
  };
}

function syncNow() {
  // Una sincronización por vez
  syncNow.chain = (syncNow.chain || Promise.resolve()).then(syncOnce).catch((e) => console.warn('Ajustes compartidos:', e));
  return syncNow.chain;
}

async function syncOnce() {
  const root = state.root;
  if (!root) return;
  let remote = {};
  try { remote = JSON.parse(await (await (await root.getFileHandle(SYNC_FILE)).getFile()).text()); } catch (e) { /* todavía no existe */ }
  const local = Object.fromEntries(SYNC_KEYS.map((k) => [k, pref(k, k === 'spellWords' ? [] : {})]));
  const merged = mergeSync(local, remote);
  if (SYNC_KEYS.some((k) => JSON.stringify(merged[k]) !== JSON.stringify(local[k]))) {
    for (const k of SYNC_KEYS) setPref(k, merged[k]);
    applySynced();
  }
  if (SYNC_KEYS.some((k) => JSON.stringify(merged[k]) !== JSON.stringify(remote[k]))) {
    const w = await (await root.getFileHandle(SYNC_FILE, { create: true })).createWritable();
    await w.write(JSON.stringify({ app: 'Capital', nota: 'Ajustes de Capital compartidos entre tus equipos. No hace falta abrirlo.', ...merged }, null, 1));
    await w.close();
  }
}

// Lo que llegó del otro equipo se ve enseguida
function applySynced() {
  renderPresets();
  paintSpell();
  const b = bookOf(state.file);
  const saved = b && pref('bookStyles', {})[b.key];
  if (saved) {
    const { t, ...s } = saved;
    if (JSON.stringify({ ...STYLE_DEFAULTS, ...s }) !== JSON.stringify(style)) loadBookStyle();
  }
}

/* ---------- Avisos ---------- */
function toast(msg) {
  const t = $('toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toast.timer); toast.timer = setTimeout(() => { t.hidden = true; }, 2600);
}
function setSaveState(text) { $('saveState').textContent = text; }

/* ---------- Estilo y páginas ---------- */
function applyStyle() {
  const f = FONTS.find((x) => x.id === style.font) || FONTS[0];
  const root = document.documentElement.style;
  root.setProperty('--font-body', `'${f.id}', Georgia, serif`);
  root.setProperty('--lh', style.leading);
  root.setProperty('--dc-lines', style.dropLines);
  const d = document.body.dataset;
  d.dropcap = style.dropcap;
  d.chapter = style.chapter;
  d.para = style.para;
  d.justify = style.justify ? 'yes' : 'no';
  d.firstline = style.firstline ? 'yes' : 'no';
  d.folios = style.folios ? 'yes' : 'no';
  d.chapterSpace = style.chapterSpace ? 'yes' : 'no';
  d.breaks = style.breaks;
  d.ol = style.olStyle;
  d.ul = style.ulStyle;
  d.quote = style.quote;
  d.scene = style.scene;
  d.notes = style.notes;
  setPref('style', style);
  // Cada archivo recuerda su estilo (con la hora del cambio, para saber cuál es el más nuevo entre equipos)
  const b = bookOf(state.file);
  if (b) {
    const all = pref('bookStyles', {});
    const { t, ...old } = all[b.key] || {};
    if (JSON.stringify(old) !== JSON.stringify(style)) { all[b.key] = { ...style, t: Date.now() }; setSyncedPref('bookStyles', all); }
  }
  layout();
}

// Clave del estilo de cada archivo; `folder` es la de la versión anterior, que guardaba un estilo por carpeta
function bookOf(file) {
  if (!file) return null;
  const name = file.handle.name.replace(/\.(md|markdown|txt)$/i, '');
  if (file.single || !state.root) return { key: 'archivo:' + file.handle.name, name };
  const i = file.path.lastIndexOf('/');
  const dir = i < 0 ? '' : file.path.slice(0, i);
  return { key: state.root.name + '/' + file.path, folder: state.root.name + '/' + dir, name };
}

function loadBookStyle() {
  const b = bookOf(state.file);
  const all = pref('bookStyles', {});
  const saved = b && (all[b.key] || (b.folder !== undefined && all[b.folder]));
  if (saved) { const { t, ...s } = saved; style = { ...STYLE_DEFAULTS, ...s }; }
  $('drawerBook').textContent = b ? 'Estilo de «' + b.name + '»' : '';
  refreshStyle();
}

// Teléfono: el texto va a lo ancho de la pantalla, con la letra a su tamaño (como Obsidian o Notion).
// Las hojas de libro achicaban todo para que entrara la página entera y la letra quedaba ilegible.
const PHONE = matchMedia('(max-width: 640px)');
function layout() {
  const phone = PHONE.matches && !state.print;
  document.body.dataset.phone = phone ? 'yes' : 'no';
  const dual = state.dual && !phone && !state.print;
  document.body.dataset.dual = dual ? 'yes' : 'no';
  const paged = PAGES_OK && style.page !== 'continuo' && !phone && !dual;
  document.body.dataset.paged = paged ? 'yes' : 'no';
  const [mw, mh] = PAGE_SIZES[style.page] || PAGE_SIZES.a5;
  // El zoom agranda la hoja y la letra juntas, así cada página conserva el mismo texto
  const base = style.page === 'a4' ? 760 : 640;
  // Al imprimir, la hoja mide exactamente el papel (96 px por pulgada) y las páginas van pegadas:
  // el PDF sale con los mismos cortes de página y notas al pie que se ven en pantalla
  const print = state.print && paged;
  const fit = (desk.clientWidth - 32) / base;
  // En el teléfono, con la lista de textos abierta el escritorio está oculto (mide 0): se usa el ancho de la pantalla
  const W = print ? mw * 96 / 25.4 : dual ? Math.floor((desk.clientWidth - 3 * 16) / 2) : phone ? (desk.clientWidth || document.documentElement.clientWidth) : Math.round(base * (state.zoom > 1 ? state.zoom : Math.max(280 / base, Math.min(state.zoom, fit))));
  const z = phone || dual ? state.zoom : W / base;
  state.laidW = desk.clientWidth;
  const f = FONTS.find((x) => x.id === style.font) || FONTS[0];
  document.documentElement.style.setProperty('--fs', (style.size * (f.scale || 1) * z).toFixed(3) + 'px');
  document.documentElement.style.setProperty('--zoom', z);
  const H = print ? mh * 96 / 25.4 : Math.round(W * mh / mw);
  const narrow = W < 520;
  const round = print ? (x) => x : Math.round;
  const top = phone ? 20 : dual ? 36 : round(H * (narrow ? 0.06 : 0.09));
  const bottom = phone ? 24 : dual ? 36 : round(H * (narrow ? 0.07 : 0.1));
  const side = phone ? 22 : dual ? Math.max(28, Math.round(W * 0.07)) : round(W * (narrow ? 0.07 : 0.13));
  const gap = print ? -(top + bottom) : narrow ? 24 : 40;
  const s = document.documentElement.style;
  s.setProperty('--page-w', W + 'px');
  s.setProperty('--page-h', H + 'px');
  s.setProperty('--m-top', top + 'px');
  s.setProperty('--m-bottom', bottom + 'px');
  s.setProperty('--m-side', side + 'px');
  s.setProperty('--content-h', (H - top - bottom) + 'px');
  s.setProperty('--gap', gap + 'px');
  if (print) printSetupPaged(mw, mh, f, top, bottom);
  else printSetup(mw, mh, f);
  state.step = paged ? H + gap : 0;
  state.contentH = H - top - bottom;
  state.gap = gap;
  paginate();
  // Si la hoja es más ancha que la ventana, centrar el desplazamiento horizontal
  desk.scrollLeft = (desk.scrollWidth - desk.clientWidth) / 2;
}

// Dibuja una hoja de papel detrás de cada página que ocupa el texto
function paginate() {
  const pre = editorRoot();
  if (!pre || state.source) return;
  document.body.dataset.level = chapterLevel(pre);
  markScenes();
  layoutNotes(pre);
  if (!state.step) {
    pagesEl.innerHTML = '';
    book.style.height = '';
  } else {
    const rowGap = state.step - state.contentH;
    const n = Math.max(1, Math.round((pre.offsetHeight + rowGap) / state.step));
    while (pagesEl.children.length < n) {
      const page = document.createElement('div');
      page.className = 'page';
      page.innerHTML = '<span class="folio"></span>';
      pagesEl.append(page);
    }
    while (pagesEl.children.length > n) pagesEl.lastChild.remove();
    [...pagesEl.children].forEach((page, i) => {
      page.style.top = i * state.step + 'px';
      page.firstChild.textContent = i + 1;
    });
    book.style.height = (n * state.step - state.gap) + 'px';
  }
  renderOutline();
  schedulePosition();
  updateToEnd();
}

/* ---------- Notas al pie de cada página ---------- */
// Cada nota se dibuja abajo de la página donde está su llamada. Para hacerle lugar, el texto
// de esa página termina antes: el párrafo que llega a la zona de notas pasa sus últimas líneas
// a la página siguiente (widows) o, si no es un párrafo, empieza en la página siguiente.
const NOTE_SYMBOLS = ['*', '†', '‡', '§'];
function noteMark(i) {
  if (style.notes !== 'simbolos') return String(i + 1);
  return NOTE_SYMBOLS[i % 4].repeat(Math.floor(i / 4) + 1);
}

function layoutNotes(pre) {
  const layer = $('notesLayer');
  layer.innerHTML = '';
  for (const el of pre.querySelectorAll('[data-fn-fit]')) {
    for (const prop of ['widows', 'break-before', 'padding-bottom', 'margin-bottom']) el.style.removeProperty(prop);
    el.removeAttribute('data-fn-fit');
  }
  const refs = [...pre.querySelectorAll('sup[data-type="footnotes-ref"]')].filter((r) => !r.closest('[data-type="footnotes-block"]'));
  if (!state.step || !refs.length) return;

  // Texto de cada nota, sin las marcas de Markdown
  const defs = new Map();
  for (const d of pre.querySelectorAll('[data-type="footnotes-def"]')) {
    const label = ((d.firstChild && d.firstChild.textContent) || '').match(/\[\^([^\]]+)\]/);
    if (!label) continue;
    const body = document.createElement('div');
    for (const child of d.children) body.append(child.cloneNode(true));
    body.querySelectorAll('.vditor-ir__marker, .vditor-ir__marker--hide').forEach((m) => m.remove());
    defs.set('^' + label[1], body);
  }
  const number = new Map(refs.map((r, i) => [r, i]));

  const bookTop = book.getBoundingClientRect().top;
  const preTop = pre.getBoundingClientRect().top - bookTop;
  const yOf = (el) => el.getBoundingClientRect().top - bookTop;
  const pageAt = (y) => Math.floor((y - preTop + 2) / state.step);
  const contentBottom = (p) => preTop + p * state.step + state.contentH;
  const blocks = [...pre.children].filter((b) => !b.matches('[data-type="footnotes-block"]'));

  const draw = (p, list) => {
    const box = document.createElement('div');
    box.className = 'page-notes';
    for (const r of list) {
      const item = document.createElement('div');
      item.className = 'pn-item';
      const num = document.createElement('span');
      num.className = 'pn-num';
      num.textContent = noteMark(number.get(r));
      const text = document.createElement('div');
      text.className = 'pn-text';
      const def = defs.get(r.dataset.footnotesLabel);
      if (def) text.append(...[...def.childNodes].map((n) => n.cloneNode(true)));
      item.append(num, text);
      box.append(item);
    }
    layer.append(box);
    box.style.top = (contentBottom(p) - box.offsetHeight) + 'px';
    return box;
  };

  // Renglones de un bloque, con su posición (un párrafo cortado entre dos páginas tiene renglones en las dos)
  const linesOf = (b) => {
    const range = document.createRange();
    range.selectNodeContents(b);
    const rects = [...range.getClientRects()].filter((r) => r.height).map((r) => ({ top: r.top - bookTop, bottom: r.bottom - bookTop }));
    if (!rects.length) { const r = b.getBoundingClientRect(); return [{ top: r.top - bookTop, bottom: r.bottom - bookTop }]; }
    rects.sort((a, c) => a.top - c.top);
    const lh = parseFloat(getComputedStyle(b).lineHeight) || 24;
    const lines = [];
    for (const r of rects) {
      const last = lines[lines.length - 1];
      // Las llamadas voladas y las cursivas quedan apenas corridas: siguen siendo el mismo renglón
      if (last && r.top < last.top + lh * 0.6) last.bottom = Math.max(last.bottom, r.bottom);
      else lines.push({ ...r });
    }
    return lines;
  };

  // El primer bloque que se mete en la zona de las notas cede su lugar
  const makeRoom = (p, limit) => {
    for (const b of blocks) {
      const lines = linesOf(b);
      const here = lines.filter((l) => pageAt(l.top) === p);
      if (!here.length || here[here.length - 1].bottom <= limit + 0.5) continue;
      const below = here.filter((l) => l.bottom > limit + 0.5).length;
      const after = lines.filter((l) => pageAt(l.top) > p).length;
      // Un párrafo pasa sus últimos renglones a la página siguiente; si no le quedan dos arriba, pasa entero
      if (b.tagName === 'P' && here.length - below >= 2) {
        b.style.widows = after + below;
        if (!after) {
          // Si el párrafo entraba entero, un relleno apenas más alto que el lugar que queda lo obliga a cortarse;
          // el margen negativo lo compensa para que lo que sigue no se corra
          const extra = contentBottom(p) - here[here.length - 1].bottom + 1;
          const margin = parseFloat(getComputedStyle(b).marginBottom) || 0;
          b.style.setProperty('padding-bottom', extra + 'px', 'important');
          b.style.setProperty('margin-bottom', (margin - extra) + 'px', 'important');
        }
      } else b.style.breakBefore = 'column';
      b.setAttribute('data-fn-fit', '');
      return;
    }
  };

  for (let p = 0; p < 2000; p++) {
    const pages = refs.map((r) => pageAt(yOf(r)));
    if (p > Math.max(...pages)) break;
    const mine = refs.filter((r, i) => pages[i] === p);
    if (!mine.length) continue;
    const box = draw(p, mine);
    makeRoom(p, parseFloat(box.style.top));
    // Si alguna llamada pasó a la página siguiente, su nota va con ella
    const still = mine.filter((r) => pageAt(yOf(r)) === p);
    if (still.length !== mine.length) { box.remove(); if (still.length) draw(p, still); }
  }
}

// PDF con páginas: el papel del tamaño elegido, márgenes arriba y abajo, y el número de página
function printSetupPaged(mw, mh, f, top, bottom) {
  const fs = style.size * (f.scale || 1) * (mw * 96 / 25.4) / (style.page === 'a4' ? 760 : 640);
  const folio = style.folios
    ? `@bottom-center { content: counter(page); font-family: '${f.id}', Georgia, serif; font-size: ${(fs * 0.76).toFixed(2)}px; color: #8a8378; vertical-align: top; padding-top: ${(bottom * 0.3).toFixed(1)}px; }`
    : '';
  $('printPage').textContent = `@page { size: ${mw}mm ${mh}mm; margin: ${top}px 0 ${bottom}px; ${folio} }`;
}

// Página real para el PDF: mismo tamaño, márgenes y letra que en pantalla, en milímetros
function printSetup(mw, mh, f) {
  const top = mh * 0.09, bottom = mh * 0.1, side = mw * 0.13;
  const base = style.page === 'a4' ? 760 : 640;
  const fsMm = style.size * (f.scale || 1) * mw / base;
  const contentMm = mh - top - bottom;
  const s = document.documentElement.style;
  s.setProperty('--fs-print', fsMm.toFixed(2) + 'mm');
  s.setProperty('--chapter-space-print', (contentMm * 0.22).toFixed(1) + 'mm');
  s.setProperty('--title-space-print', (contentMm * 0.3).toFixed(1) + 'mm');
  const folio = style.folios
    ? `@bottom-center { content: counter(page); font-family: '${f.id}', Georgia, serif; font-size: ${(fsMm * 0.72).toFixed(2)}mm; color: #8a8378; vertical-align: top; padding-top: ${(bottom * 0.18).toFixed(1)}mm; }`
    : '';
  $('printPage').textContent =
    `@page { size: ${mw}mm ${mh}mm; margin: ${top.toFixed(1)}mm ${side.toFixed(1)}mm ${bottom.toFixed(1)}mm; ${folio} }`;
}

// Antes de imprimir (Ctrl+P o Exportar como PDF), armar las páginas al tamaño del papel; después, volver
window.addEventListener('beforeprint', () => {
  state.print = true;
  document.body.classList.add('printing');
  layout();
});
window.addEventListener('afterprint', () => {
  state.print = false;
  document.body.classList.remove('printing');
  layout();
});

function exportPdf() {
  if (state.source) toggleSource();
  closeMenus();
  if (document.activeElement) document.activeElement.blur();
  const prev = document.title;
  if (state.file) document.title = state.file.handle.name.replace(/\.(md|markdown|txt)$/i, '');
  toast('Elegí "Guardar como PDF" como destino');
  setTimeout(() => { window.print(); document.title = prev; }, 150);
}

// Automático: si hay un solo # (el título del libro) y algún ##, los capítulos son ##
function chapterLevel(pre) {
  if (style.level !== 'auto') return style.level;
  const h1 = pre.querySelectorAll(':scope > h1').length;
  const h2 = pre.querySelectorAll(':scope > h2').length;
  return h1 <= 1 && h2 > 0 ? '2' : '1';
}

function setZoom(z) {
  state.zoom = Math.round(Math.min(2, Math.max(0.5, z)) * 100) / 100;
  setPref('zoom', state.zoom);
  $('zoomRange').value = Math.round(state.zoom * 100);
  $('zoomOut').textContent = $('zoomLabel').textContent = Math.round(state.zoom * 100) + ' %';
  const anchor = desk.scrollTop / Math.max(1, desk.scrollHeight);
  layout();
  desk.scrollTop = anchor * desk.scrollHeight;
}

function pageOf(el) {
  if (!state.step) return null;
  const y = el.getBoundingClientRect().top - pagesEl.getBoundingClientRect().top;
  return Math.floor(y / state.step) + 1;
}

/* Panel de estilo */
function seg(key, title) {
  return `<section><h3>${title}</h3><div class="seg" data-key="${key}">` +
    OPTIONS[key].map(([v, label]) => `<button type="button" data-val="${v}">${label}</button>`).join('') + '</div>';
}
function check(key, label) {
  return `<label class="check"><input type="checkbox" data-key="${key}" id="opt-${key}"> ${label}</label>`;
}
function buildDrawer() {
  $('drawerBody').innerHTML =
    '<section><h3>Estilos</h3><div class="presets" id="presetGrid"></div>' +
      '<button type="button" class="save-style" id="saveStyleBtn">+ Guardar el estilo actual</button></section>' +
    '<section><h3>Fuente</h3><div class="fonts">' +
      FONTS.map((f) => `<button type="button" class="font-opt" data-font="${f.id}" style="font-family:'${f.id}'"><span class="aa">Aa</span><span class="fn">${f.id}</span><span class="fd">${f.note}</span></button>`).join('') +
    '</div>' +
    '<label class="range">Tamaño <input type="range" id="opt-size" data-key="size" min="13" max="24" step="0.5"><output id="out-size"></output></label>' +
    '<label class="range">Interlineado <input type="range" id="opt-leading" data-key="leading" min="1.3" max="2.2" step="0.05"><output id="out-leading"></output></label>' +
    '</section>' +
    seg('dropcap', 'Letra capitular') + check('firstline', 'Primera línea en versalitas') + '</section>' +
    seg('dropLines', 'Alto de la capitular') + '</section>' +
    seg('chapter', 'Títulos de capítulo') + check('chapterSpace', 'Espacio antes de cada capítulo') + '</section>' +
    seg('level', 'Los capítulos se marcan con') +
      '<p class="hint">En automático, si hay un solo # lo toma como título del libro y los capítulos pasan a ser ##.</p></section>' +
    seg('breaks', 'Hoja nueva antes de') +
      '<p class="hint">Un título que va justo debajo de otro sigue en la misma hoja.</p></section>' +
    seg('para', 'Párrafos') + check('justify', 'Texto justificado') +
      '<p class="hint">Con Tab al principio de un párrafo le ponés sangría a mano, aunque elijas Sin sangría.</p></section>' +
    seg('quote', 'Citas') +
      '<p class="hint">Un párrafo que empieza con &gt; y un espacio es una cita.</p></section>' +
    seg('scene', 'Cambio de escena') +
      '<p class="hint">Escribí *** y Enter para separar escenas dentro de un capítulo, sin cambiar de hoja.</p></section>' +
    seg('notes', 'Notas') +
      '<p class="hint">Escribí [^1] donde va la llamada y, en una línea aparte, [^1]: y el texto de la nota. Las notas se juntan al final del texto.</p></section>' +
    seg('olStyle', 'Listas numeradas') +
      '<p class="hint">Escribí 1 y un espacio al principio de un párrafo para empezar una lista; con Enter sigue sola.</p></section>' +
    seg('ulStyle', 'Viñetas') + '</section>' +
    seg('page', 'Página') + check('folios', 'Números de página') +
      (PAGES_OK ? '' : '<p class="note">Para ver páginas, actualizá Chrome o Edge a la última versión.</p>') + '</section>';

  const body = $('drawerBody');
  renderPresets();
  body.addEventListener('click', (e) => {
    const del = e.target.closest('[data-del]');
    if (del) return deleteMyStyle(del.dataset.del);
    const p = e.target.closest('[data-preset]');
    if (p) {
      const id = p.dataset.preset;
      const mine = myStyles()[id];
      style = mine ? { ...style, ...mine.values, preset: id } : { ...style, ...presetValues(PRESETS[id]), preset: id };
      return refreshStyle();
    }
    const f = e.target.closest('[data-font]');
    if (f) { style.font = f.dataset.font; style.preset = null; return refreshStyle(); }
    const b = e.target.closest('.seg button');
    if (b) { style[b.parentElement.dataset.key] = b.dataset.val; if (!LOOSE_KEYS.includes(b.parentElement.dataset.key)) style.preset = null; refreshStyle(); }
  });
  $('saveStyleBtn').onclick = saveMyStyle;
  body.addEventListener('input', (e) => {
    const k = e.target.dataset.key;
    if (!k) return;
    style[k] = e.target.type === 'checkbox' ? e.target.checked : parseFloat(e.target.value);
    if (k !== 'folios') style.preset = null;
    refreshStyle();
  });
  syncDrawer();
}
/* Estilos propios: guardan todas las opciones del panel con un nombre */
// Los borrados quedan marcados (deleted) para que el otro equipo también los borre
function myStyles() { return Object.fromEntries(Object.entries(pref('myStyles', {})).filter(([, m]) => !m.deleted)); }
function renderPresets() {
  if (!$('presetGrid')) return;
  const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  $('presetGrid').innerHTML =
    Object.entries(PRESETS).map(([id, p]) =>
      `<button type="button" class="preset" data-preset="${id}"><span class="pn" style="font-family:'${p.font}'">${p.name}</span><span class="pd">${p.desc}</span></button>`).join('') +
    Object.entries(myStyles()).map(([id, m]) =>
      `<button type="button" class="preset mine" data-preset="${id}"><span class="pn" style="font-family:'${m.values.font}'">${esc(m.name)}</span><span class="pd">Tuyo · ${esc(m.values.font)}</span>` +
      `<span class="del" data-del="${id}" title="Borrar este estilo" aria-label="Borrar ${esc(m.name)}">×</span></button>`).join('');
  syncDrawer();
}
function saveMyStyle() {
  const btn = $('saveStyleBtn');
  const input = document.createElement('input');
  input.className = 'new-input style-name';
  input.placeholder = 'Nombre del estilo';
  btn.replaceWith(input);
  input.focus();
  let done = false;
  const finish = (ok) => {
    if (done) return; done = true;
    const name = input.value.trim();
    input.replaceWith(btn);
    if (!ok || !name) return;
    const id = 'mine-' + Date.now().toString(36);
    const { preset, ...values } = style;
    setSyncedPref('myStyles', { ...pref('myStyles', {}), [id]: { name, values, t: Date.now() } });
    style.preset = id;
    applyStyle();
    renderPresets();
    toast('Estilo «' + name + '» guardado');
  };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); finish(true); }
    if (e.key === 'Escape') finish(false);
  });
  input.addEventListener('blur', () => finish(true));
}
function deleteMyStyle(id) {
  const all = pref('myStyles', {});
  if (!all[id] || all[id].deleted || !confirm('¿Borrar el estilo «' + all[id].name + '»? Tus textos no cambian.')) return;
  all[id] = { deleted: true, t: Date.now() };
  setSyncedPref('myStyles', all);
  if (style.preset === id) { style.preset = null; applyStyle(); }
  renderPresets();
}

function syncDrawer() {
  const body = $('drawerBody');
  body.querySelectorAll('[data-preset]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.preset === style.preset));
  body.querySelectorAll('[data-font]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.font === style.font));
  body.querySelectorAll('.seg').forEach((s) => s.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.val === style[s.dataset.key])));
  body.querySelectorAll('input[data-key]').forEach((i) => { if (i.type === 'checkbox') i.checked = !!style[i.dataset.key]; else i.value = style[i.dataset.key]; });
  $('out-size').textContent = style.size + ' px';
  $('out-leading').textContent = Number(style.leading).toFixed(2);
}
function refreshStyle() { applyStyle(); syncDrawer(); }
function toggleStyle() {
  const d = $('drawer');
  d.hidden = !d.hidden;
  $('styleBtn').setAttribute('aria-pressed', !d.hidden);
  document.body.classList.toggle('drawer-open', !d.hidden);
  $('styleToggle').setAttribute('aria-pressed', !d.hidden);
}

/* ---------- Editor ---------- */
function initEditor() {
  return new Promise((resolve) => {
    state.editor = new Vditor('editor', {
      cdn: 'vendor/vditor',
      mode: 'ir',
      lang: 'es_ES',
      icon: 'ant',
      height: 'auto',
      value: WELCOME,
      placeholder: 'Empezá a escribir…',
      toolbarConfig: { hide: true },
      cache: { enable: false },
      counter: { enable: false },
      preview: {
        theme: { current: 'light', path: 'vendor/vditor/dist/css/content-theme' },
        hljs: { style: 'github', lineNumber: false },
      },
      input: onInput,
      after: resolve,
    });
  });
}

function onInput() {
  if (state.loading) return;
  state.dirty = true;
  setSaveState(state.file ? 'Sin guardar' : 'Sin archivo · Ctrl+S para guardar');
  clearTimeout(onInput.timer);
  if (state.file) onInput.timer = setTimeout(save, 900);
  clearTimeout(onInput.outline); onInput.outline = setTimeout(renderOutline, 300);
  scheduleCounts();
  markScenes();
  scheduleSpell();
  clearTimeout(onInput.spot); onInput.spot = setTimeout(rememberPosition, 800);
}

/* ---------- Abrir cada archivo donde lo dejaste ---------- */
// Se anota el lugar de la última edición (párrafo y letra) por archivo. Va en los ajustes compartidos,
// así otra computadora o el teléfono abren el texto en el mismo lugar.
const POSITIONS_MAX = 300;
function rememberPosition() {
  const b = bookOf(state.file);
  if (!b || state.source) return;
  const spot = caretSpot();
  if (!spot) return;
  const all = pref('positions', {});
  all[b.key] = { i: spot.index, o: spot.offset, t: Date.now() };
  // Solo los más recientes, para que el archivo de ajustes no crezca sin fin
  const keys = Object.keys(all);
  if (keys.length > POSITIONS_MAX) keys.sort((x, y) => all[y].t - all[x].t).slice(POSITIONS_MAX).forEach((k) => delete all[k]);
  setPref('positions', all);
  state.positionsChanged = true;
}
// Se comparte al cambiar de archivo o al dejar la app, no a cada letra
function sharePositions() { if (state.positionsChanged) { state.positionsChanged = false; scheduleSync(); } }
document.addEventListener('visibilitychange', () => { if (document.hidden) { rememberPosition(); sharePositions(); } });

function restorePosition() {
  const b = bookOf(state.file);
  const p = b && pref('positions', {})[b.key];
  if (!p || state.source) return;
  const root = editorRoot();
  if (!root || !root.children.length) return;
  const index = Math.min(p.i, root.children.length - 1);
  const pt = pointAt(index, p.o);
  if (!pt) return;
  const r = document.createRange();
  try { r.setStart(...pt); } catch (e) { return; }
  r.collapse(true);
  const sel = getSelection();
  sel.removeAllRanges();
  sel.addRange(r);
  root.focus({ preventScroll: true });
  // Espera a que se acomoden las páginas y deja ese renglón a un tercio de la pantalla
  const show = () => {
    const c = r.getBoundingClientRect();
    const rect = c.height ? c : (pt[0].nodeType === 1 ? pt[0] : pt[0].parentElement).getBoundingClientRect();
    desk.scrollTop += rect.top - desk.getBoundingClientRect().top - desk.clientHeight / 3;
  };
  requestAnimationFrame(() => requestAnimationFrame(() => { show(); setTimeout(show, 300); }));
}

function editorRoot() { return document.querySelector('#editor .vditor-ir pre.vditor-reset'); }

function setText(md) {
  state.loading = true;
  state.editor.setValue(md, true);
  state.loading = false;
  state.dirty = false;
  if (state.source) { $('source').value = md; fitSource(); }
  renderOutline();
  desk.scrollTop = 0;
  // "Palabras de esta sesión" cuenta desde que se abre el archivo
  state.baseWords = null;
  updateCounts();
  scheduleSpell(300);
}

// Texto actual, venga del editor visual o del código fuente
function currentText() { return state.source ? $('source').value : state.editor.getValue(); }

/* ---------- Corrector ortográfico ---------- */
// Diccionario RLA-ES (español de Argentina) en spell-worker.js. A diferencia del de Chrome,
// subraya solo después de una pausa al escribir y nunca la palabra donde está el cursor.
// El subrayado usa CSS Custom Highlights, así que no toca el texto del editor.
const spell = { worker: null, pending: new Map(), seq: 0, verdict: new Map(), ranges: [], timer: 0, paintTimer: 0 };
const spellOn = () => pref('spell', true);
// Palabras agregadas al diccionario, más algunas que usa la propia app
const myWords = () => new Set(['Markdown', 'Enter', 'Ctrl', 'Shift', 'Tab', 'PDF', ...pref('spellWords', [])]);

function spellAsk(msg) {
  if (!spell.worker) {
    spell.worker = new Worker('spell-worker.js');
    spell.worker.onmessage = (e) => { const done = spell.pending.get(e.data.id); spell.pending.delete(e.data.id); if (done) done(e.data); };
  }
  const id = ++spell.seq;
  return new Promise((resolve) => { spell.pending.set(id, resolve); spell.worker.postMessage({ id, ...msg }); });
}

function applySpell() {
  const on = spellOn();
  const pre = editorRoot();
  if (pre) { pre.spellcheck = false; pre.lang = 'es'; }
  // En código fuente queda el de Chrome: ahí no se pueden dibujar subrayados propios
  const ta = $('source');
  ta.spellcheck = on;
  ta.lang = 'es';
  $('spellItem').classList.toggle('checked', on);
  if (on) scheduleSpell(0);
  else { clearTimeout(spell.timer); spell.ranges = []; if (window.CSS && CSS.highlights) CSS.highlights.delete('capital-spell'); }
}

function scheduleSpell(delay = 900) { clearTimeout(spell.timer); spell.timer = setTimeout(runSpell, delay); }

// Cada palabra del texto con su lugar, salteando marcas de Markdown, código y llamadas de nota
function spellTokens() {
  const pre = editorRoot();
  const out = [];
  if (!pre) return out;
  const skip = '.vditor-ir__marker, .vditor-ir__marker--hide, .vditor-ir__preview, code, [data-type="code-block"], [data-type="math-block"], [data-type="html-block"], [data-type="footnotes-ref"]';
  const walker = document.createTreeWalker(pre, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (n.parentElement.closest(skip) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  // Al corregir parte de una palabra, el editor puede dejarla partida en varios textos seguidos
  // ("li" + "nda"): se leen juntos para revisar la palabra entera
  const runs = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const last = runs[runs.length - 1];
    if (last && last[last.length - 1].nextSibling === n) last.push(n);
    else runs.push([n]);
  }
  for (const run of runs) {
    const text = run.map((n) => n.data).join('');
    const at = (i, end) => {
      // Posición i del texto unido, en el texto que corresponde
      for (const n of run) {
        if (i < n.data.length || (end && i === n.data.length)) return [n, i];
        i -= n.data.length;
      }
      const n = run[run.length - 1];
      return [n, n.data.length];
    };
    for (const m of text.matchAll(/\p{L}+/gu)) {
      const w = m[0];
      // Siglas mezcladas como "McDonald" o "iPhone" no se revisan
      if (w.length < 2 || /\p{Lu}/u.test(w.slice(1)) && w !== w.toUpperCase()) continue;
      out.push({ start: at(m.index, false), end: at(m.index + w.length, true), word: w });
    }
  }
  return out;
}

async function runSpell() {
  if (!spellOn() || state.source || !(window.CSS && CSS.highlights)) return;
  const mine = myWords();
  const unknown = [...new Set(spellTokens().map((t) => t.word))].filter((w) => !spell.verdict.has(w) && !mine.has(w) && !mine.has(w.toLowerCase()));
  if (unknown.length) {
    const { wrong } = await spellAsk({ check: unknown });
    const bad = new Set(wrong);
    for (const w of unknown) spell.verdict.set(w, !bad.has(w));
  }
  paintSpell();
}

function paintSpell() {
  if (!spellOn() || state.source || !(window.CSS && CSS.highlights)) return;
  const mine = myWords();
  const sel = getSelection();
  const caret = sel.rangeCount ? sel.getRangeAt(0) : null;
  spell.ranges = [];
  for (const t of spellTokens()) {
    if (spell.verdict.get(t.word) !== false || mine.has(t.word) || mine.has(t.word.toLowerCase())) continue;
    // La palabra que se está escribiendo no se marca hasta salir de ella
    const r = new Range();
    r.setStart(...t.start);
    r.setEnd(...t.end);
    if (caret && r.comparePoint(caret.startContainer, caret.startOffset) === 0) continue;
    spell.ranges.push(r);
  }
  CSS.highlights.set('capital-spell', new Highlight(...spell.ranges));
}

/* Tildes automáticas */
// Cada palabra que terminás de escribir se revisa a los 3 segundos. Si no existe y hay una sola
// forma correcta que cambia solo en las tildes ("lampara" → "lámpara"), se corrige sola. Las que
// existen con y sin tilde (esta/está, deje/dejé) no se tocan: depende de la frase.
const AUTO_DELAY = 3000;
const autoOn = () => pref('autoAccent', true);
const autoFix = { pending: [], timer: 0 };

// Al escribir un espacio, un signo o Enter, la palabra que quedó antes del cursor está terminada
function noteFinishedWord(e) {
  if (!autoOn() || state.source || state.loading) return;
  const type = e.inputType;
  if (!(type === 'insertText' && e.data && !/\p{L}/u.test(e.data)) && type !== 'insertParagraph') return;
  const sel = getSelection();
  const root = editorRoot();
  if (!sel.rangeCount || !root) return;
  let block = sel.anchorNode;
  while (block && block.parentNode !== root) block = block.parentNode;
  if (!block) return;
  const r = document.createRange();
  r.setStart(block, 0);
  r.setEnd(sel.anchorNode, sel.anchorOffset);
  // Con Enter, el párrafo de arriba es el que se terminó
  const before = type === 'insertParagraph' && block.previousElementSibling && !r.toString().trim()
    ? block.previousElementSibling.textContent : r.toString();
  const m = before.match(/(\p{L}+)\P{L}*$/u);
  if (!m || m[1].length < 2) return;
  autoFix.pending.push({ word: m[1], at: performance.now() });
  if (!autoFix.timer) autoFix.timer = setInterval(runAutoFix, 1000);
}

async function runAutoFix() {
  const now = performance.now();
  const due = autoFix.pending.filter((p) => now - p.at >= AUTO_DELAY);
  autoFix.pending = autoFix.pending.filter((p) => now - p.at < AUTO_DELAY);
  if (!autoFix.pending.length) { clearInterval(autoFix.timer); autoFix.timer = 0; }
  if (!autoOn() || state.source || !$('versions').hidden) return;
  const mine = myWords();
  for (const word of new Set(due.map((p) => p.word))) {
    if (mine.has(word) || mine.has(word.toLowerCase())) continue;
    const { fixes } = await spellAsk({ accent: word });
    if (fixes.length === 1) replaceWord(word, fixes[0]);
  }
}

// Posición del cursor como párrafo + cantidad de letras desde su comienzo (sobrevive a que el editor rehaga el párrafo)
function caretSpot() {
  const sel = getSelection();
  const root = editorRoot();
  if (!sel.rangeCount || !root || !root.contains(sel.anchorNode)) return null;
  // El cursor puede quedar entre párrafos (en el contenedor del texto, no dentro de uno)
  if (sel.anchorNode === root) {
    const n = root.children.length;
    if (!n) return null;
    const i = Math.min(sel.anchorOffset, n - 1);
    return { index: i, offset: sel.anchorOffset >= n ? root.children[i].textContent.length : 0 };
  }
  let block = sel.anchorNode;
  while (block.parentNode && block.parentNode !== root) block = block.parentNode;
  if (block.parentNode !== root) return null;
  const r = document.createRange();
  r.setStart(block, 0);
  r.setEnd(sel.anchorNode, sel.anchorOffset);
  return { index: [...root.children].indexOf(block), offset: r.toString().length };
}
function pointAt(index, offset) {
  const block = editorRoot().children[index];
  if (!block) return null;
  const w = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
  let last = null;
  for (let n = w.nextNode(); n; n = w.nextNode()) {
    if (offset <= n.data.length) return [n, offset];
    offset -= n.data.length;
    last = n;
  }
  return last ? [last, last.data.length] : [block, 0];
}

// Cambia la palabra en todo el texto (menos donde está el cursor), como si la hubieras corregido vos:
// queda en el deshacer (Ctrl+Z) y se marca un momento para que veas qué cambió
function replaceWord(word, fix) {
  const root = editorRoot();
  if (!root || document.activeElement !== root) return;
  const marks = [];
  for (let guard = 0; guard < 100; guard++) {
    const sel = getSelection();
    const caret = sel.rangeCount ? sel.getRangeAt(0) : null;
    const t = spellTokens().find((t) => {
      if (t.word !== word) return false;
      const r = new Range(); r.setStart(...t.start); r.setEnd(...t.end);
      return !(caret && r.comparePoint(caret.startContainer, caret.startOffset) === 0);
    });
    if (!t) break;
    const spot = caretSpot();
    let block = t.start[0];
    while (block.parentNode !== root) block = block.parentNode;
    const index = [...root.children].indexOf(block);
    const pre = document.createRange(); pre.setStart(block, 0); pre.setEnd(...t.start);
    const from = pre.toString().length;
    const r = new Range(); r.setStart(...t.start); r.setEnd(...t.end);
    sel.removeAllRanges(); sel.addRange(r);
    document.execCommand('insertText', false, fix);
    // El cursor vuelve a donde estaba (las tildes no cambian el largo de la palabra)
    if (spot) { const p = pointAt(spot.index, spot.offset); if (p) { const c = new Range(); c.setStart(...p); sel.removeAllRanges(); sel.addRange(c); } }
    marks.push([index, from, fix.length]);
  }
  if (!marks.length || !(window.CSS && CSS.highlights)) return;
  const ranges = marks.map(([i, from, len]) => { const a = pointAt(i, from), b = pointAt(i, from + len); if (!a || !b) return null; const r = new Range(); r.setStart(...a); r.setEnd(...b); return r; }).filter(Boolean);
  CSS.highlights.set('capital-autofix', new Highlight(...ranges));
  clearTimeout(replaceWord.timer);
  replaceWord.timer = setTimeout(() => CSS.highlights.delete('capital-autofix'), 1800);
}

/* Menú de sugerencias (clic derecho sobre una palabra subrayada) */
function spellRangeAt(x, y) {
  const pos = document.caretRangeFromPoint && document.caretRangeFromPoint(x, y);
  if (!pos) return null;
  return spell.ranges.find((r) => { try { return r.comparePoint(pos.startContainer, pos.startOffset) === 0; } catch (e) { return false; } }) || null;
}

function closeSpellMenu() { $('spellMenu').hidden = true; }

async function openSpellMenu(range, x, y) {
  const menu = $('spellMenu');
  const word = range.toString();
  menu.innerHTML = '<p class="sm-word"></p><div class="sm-list"><span class="sm-wait">Buscando…</span></div><hr>' +
    '<button type="button" data-act="add">Agregar al diccionario</button>';
  menu.querySelector('.sm-word').textContent = word;
  menu.hidden = false;
  const place = () => {
    menu.style.left = Math.min(x, innerWidth - menu.offsetWidth - 8) + 'px';
    menu.style.top = (y + menu.offsetHeight + 8 > innerHeight ? y - menu.offsetHeight : y) + 'px';
  };
  place();
  menu.onclick = (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    closeSpellMenu();
    if (b.dataset.act === 'add') {
      setSyncedPref('spellWords', [...new Set([...pref('spellWords', []), word])]);
      paintSpell();
      toast('«' + word + '» agregada al diccionario');
      return;
    }
    const sel = getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    document.execCommand('insertText', false, b.dataset.word);
  };
  const { suggestions } = await spellAsk({ suggest: word });
  if (menu.hidden || menu.querySelector('.sm-word').textContent !== word) return;
  const list = menu.querySelector('.sm-list');
  list.innerHTML = suggestions.length ? '' : '<span class="sm-wait">Sin sugerencias</span>';
  for (const s of suggestions) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'sm-sug';
    b.dataset.word = b.textContent = s;
    list.append(b);
  }
  place();
}

/* ---------- Código fuente (Ctrl+/) ---------- */
function fitSource() {
  const ta = $('source');
  ta.style.height = 'auto';
  ta.style.height = ta.scrollHeight + 'px';
}

function toggleSource() {
  const ta = $('source');
  const on = !state.source;
  // Mantener aproximadamente la misma zona del texto a la vista
  const ratio = desk.scrollTop / Math.max(1, desk.scrollHeight - desk.clientHeight);
  if (on) {
    ta.value = state.editor.getValue();
    state.source = true;
    document.body.dataset.source = 'yes';
    book.style.height = '';
    fitSource();
    ta.focus({ preventScroll: true });
  } else {
    const wasDirty = state.dirty;
    state.loading = true;
    state.editor.setValue(ta.value, true);
    state.loading = false;
    state.dirty = wasDirty;
    state.source = false;
    document.body.dataset.source = 'no';
    paginate();
    focusEditor();
    scheduleSpell(300);
  }
  desk.scrollTop = ratio * (desk.scrollHeight - desk.clientHeight);
  updatePosition();
  updateSelection();
}

/* ---------- Archivos ---------- */
async function save() {
  clearTimeout(onInput.timer);
  if (!state.file) return saveAs();
  if (!state.dirty) return;
  const text = currentText();
  try {
    setSaveState('Guardando…');
    const w = await state.file.handle.createWritable();
    await w.write(text);
    await w.close();
    if (currentText() === text) { state.dirty = false; setSaveState('Guardado'); }
    const u = pref('driveUnsaved', null);
    if (u && u.key === unsavedKey()) setPref('driveUnsaved', null);
    snapshot(text);
  } catch (e) {
    // Con Drive, si se corta la conexión, lo escrito queda guardado en este equipo hasta reconectar
    if (state.root && state.root.drive && !state.file.single) setPref('driveUnsaved', { key: unsavedKey(), text, at: Date.now() });
    if (e.name === 'DriveAuthError') { setSaveState('Sin guardar · reconectá Google Drive'); return; }
    setSaveState('No se pudo guardar');
    toast('No se pudo guardar: ' + (e.message || e.name));
  }
}
const unsavedKey = (path = state.file && state.file.path) => state.root && state.root.drive ? state.root.id + '/' + path : null;

async function saveAs() {
  // Con una carpeta de Drive (o sin "Guardar como" en el navegador), se crea el texto en la carpeta
  if (state.root && (state.root.drive || !('showSaveFilePicker' in window))) { askName('file'); return; }
  if (!('showSaveFilePicker' in window)) { toast('Para guardar, abrí tu carpeta de Google Drive desde Archivo.'); return; }
  try {
    const handle = await showSaveFilePicker({
      suggestedName: 'sin-titulo.md',
      types: [{ description: 'Markdown', accept: { 'text/markdown': ['.md'] } }],
    });
    state.file = { handle, path: handle.name, single: true };
    state.dirty = true;
    await save();
    showDocName();
    if (state.root) refreshDir(state.root, tree.querySelector('li[data-path=""] > ul'), '');
  } catch (e) { if (e.name !== 'AbortError') toast('No se pudo guardar: ' + e.message); }
}

/* ---------- Versiones ---------- */
// Como la recuperación de archivos de Obsidian: mientras escribís se guarda una copia del texto
// cada 5 minutos como mucho (solo si cambió). Van a la carpeta ".capital-versiones", dentro de la
// carpeta abierta, así Google Drive las pasa a la otra computadora. Se borran pasados los días
// elegidos, salvo la última de cada archivo, que se conserva siempre.
const VERSIONS_DIR = '.capital-versiones';
const VERSION_GAP = 5 * 60 * 1000;
const VERSION_DAYS = [7, 15, 30, 45, 60, 100, 200, 300];
const versions = { last: new Map(), pruned: new Set() };
const versionDays = () => (pref('versionDays', {}).days || 7);

const pad2 = (n) => String(n).padStart(2, '0');
const versionName = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}-${pad2(d.getMinutes())}-${pad2(d.getSeconds())}.md`;
function versionDate(name) {
  const m = name.match(/^(\d{4})-(\d\d)-(\d\d) (\d\d)-(\d\d)-(\d\d)/);
  return m ? new Date(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6]) : null;
}

// Carpeta de versiones de un archivo: la misma ruta que el archivo, dentro de .capital-versiones
async function versionsDir(path, create) {
  let dir = await state.root.getDirectoryHandle(VERSIONS_DIR, { create });
  for (const part of path.split('/')) dir = await dir.getDirectoryHandle(part, { create });
  return dir;
}
async function listVersions(path) {
  const dir = await versionsDir(path, false).catch(() => null);
  if (!dir) return [];
  const out = [];
  for await (const h of dir.values()) {
    const date = h.kind === 'file' && versionDate(h.name);
    if (date) out.push({ handle: h, date });
  }
  // Dos versiones en el mismo segundo: la que lleva " (2)" es la más nueva
  const seq = (v) => +((v.handle.name.match(/\((\d+)\)\.md$/) || [0, 1])[1]);
  return out.sort((a, b) => b.date - a.date || seq(b) - seq(a));
}
const readVersion = async (v) => (await v.handle.getFile()).text();

async function writeVersion(path, text, date = new Date()) {
  const dir = await versionsDir(path, true);
  let name = versionName(date);
  if (await dir.getFileHandle(name).then(() => true, () => false)) name = name.replace('.md', ' (2).md');
  const w = await (await dir.getFileHandle(name, { create: true })).createWritable();
  await w.write(text);
  await w.close();
  versions.last.set(path, { at: Date.now(), text });
}

// Se llama después de cada guardado. `force` guarda aunque no hayan pasado 5 minutos.
async function snapshot(text, force = false) {
  const file = state.file;
  if (!state.root || !file || file.single) return;
  const path = file.path;
  try {
    let last = versions.last.get(path);
    if (!last) {
      // Primera vez en esta sesión: se compara con la última versión guardada (de esta u otra computadora)
      const [latest] = await listVersions(path);
      last = latest ? { at: latest.date.getTime(), text: await readVersion(latest) } : { at: 0, text: null };
      // El texto tal como estaba al abrirlo también queda guardado, para poder volver a antes de tocarlo
      if (file.opened != null && file.opened !== last.text && file.opened !== text) {
        await writeVersion(path, file.opened, new Date(file.openedAt || Date.now() - 1000));
        last = versions.last.get(path);
      }
      versions.last.set(path, last);
    }
    if (last.text === text) return;
    if (!force && Date.now() - last.at < VERSION_GAP) return;
    await writeVersion(path, text);
    pruneVersions(path);
  } catch (e) { console.warn('Versiones:', e); }
}

// Borra las versiones más viejas que los días elegidos (la última de cada archivo nunca)
async function pruneVersions(path) {
  if (versions.pruned.has(path)) return;
  versions.pruned.add(path);
  const limit = Date.now() - versionDays() * 86400000;
  const list = await listVersions(path).catch(() => []);
  const dir = await versionsDir(path, false).catch(() => null);
  if (!dir) return;
  for (const v of list.slice(1)) if (v.date.getTime() < limit) await dir.removeEntry(v.handle.name).catch(() => {});
}
// Al abrir la carpeta se revisan todas, también las de archivos que no abrís seguido
async function pruneAllVersions() {
  const root = state.root;
  const base = root && await root.getDirectoryHandle(VERSIONS_DIR).catch(() => null);
  if (!base) return;
  const walk = async (dir, path) => {
    let hasVersions = false;
    for await (const h of dir.values()) {
      if (h.kind !== 'directory') { if (versionDate(h.name)) hasVersions = true; continue; }
      await walk(h, path ? path + '/' + h.name : h.name);
    }
    if (hasVersions) await pruneVersions(path);
  };
  await walk(base, '').catch((e) => console.warn('Versiones:', e));
}

/* Diferencias entre dos textos: por párrafos y, dentro de los párrafos cambiados, por palabras */
function diffSeq(a, b) {
  // Algoritmo de Myers: devuelve [['=', x] | ['-', x] | ['+', x]]
  const n = a.length, m = b.length, max = n + m;
  const v = new Map([[1, 0]]);
  const trace = [];
  for (let d = 0; d <= max; d++) {
    trace.push(new Map(v));
    for (let k = -d; k <= d; k += 2) {
      let x = (k === -d || (k !== d && v.get(k - 1) < v.get(k + 1))) ? v.get(k + 1) : v.get(k - 1) + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) { x++; y++; }
      v.set(k, x);
      if (x >= n && y >= m) {
        const out = [];
        for (let dd = d; dd > 0; dd--) {
          const vv = trace[dd];
          const kk = x - y;
          const prevK = (kk === -dd || (kk !== dd && vv.get(kk - 1) < vv.get(kk + 1))) ? kk + 1 : kk - 1;
          const px = vv.get(prevK), py = px - prevK;
          while (x > px && y > py) { out.push(['=', a[--x]]); y--; }
          if (x === px) out.push(['+', b[--y]]); else out.push(['-', a[--x]]);
        }
        while (x > 0) { out.push(['=', a[--x]]); y--; }
        return out.reverse();
      }
    }
    if (d > 1000) break;
  }
  return null; // demasiado distintos: se muestra todo como reemplazado
}
function diffParagraphs(oldText, newText) {
  const a = oldText.split('\n'), b = newText.split('\n');
  return diffSeq(a, b) || [...a.map((x) => ['-', x]), ...b.map((x) => ['+', x])];
}
const words = (s) => s.match(/\s+|[^\s]+/g) || [];

// Arma el HTML de los cambios. `from` es la versión, `to` el texto de ahora: lo tachado está en la
// versión y no en el texto de ahora; lo subrayado está ahora y no estaba en la versión.
function renderDiff(from, to) {
  const ops = diffParagraphs(from, to);
  const esc = (s) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  const blocks = [];
  for (let i = 0; i < ops.length;) {
    if (ops[i][0] === '=') { blocks.push({ same: true, text: ops[i][1] }); i++; continue; }
    const del = [], add = [];
    while (i < ops.length && ops[i][0] !== '=') { (ops[i][0] === '-' ? del : add).push(ops[i][1]); i++; }
    const pairs = Math.max(del.length, add.length);
    for (let j = 0; j < pairs; j++) {
      const x = del[j], y = add[j];
      let html;
      if (x != null && y != null) {
        const w = diffSeq(words(x), words(y));
        html = w ? w.map(([op, t]) => op === '=' ? esc(t) : `<${op === '-' ? 'del' : 'ins'}>${esc(t)}</${op === '-' ? 'del' : 'ins'}>`).join('')
          : `<del>${esc(x)}</del> <ins>${esc(y)}</ins>`;
      } else html = x != null ? `<del>${esc(x)}</del>` : `<ins>${esc(y)}</ins>`;
      if ((x || '').trim() || (y || '').trim()) blocks.push({ same: false, html });
    }
  }
  // Solo se muestran los párrafos cambiados, con uno de contexto antes y después
  const show = blocks.map((b, i) => !b.same || (blocks[i - 1] && !blocks[i - 1].same) || (blocks[i + 1] && !blocks[i + 1].same));
  let html = '', skipped = 0, changes = 0;
  const flush = () => { if (skipped) html += `<p class="vd-skip">… ${plural(skipped, 'párrafo igual', 'párrafos iguales')} …</p>`; skipped = 0; };
  blocks.forEach((b, i) => {
    if (b.same && !b.text.trim()) return;
    if (!show[i]) { skipped++; return; }
    flush();
    if (!b.same) changes++;
    html += `<p class="${b.same ? 'vd-same' : 'vd-changed'}">${b.same ? esc(b.text) : b.html}</p>`;
  });
  flush();
  return changes ? html : '<p class="vd-none">Esta versión es igual al texto de ahora.</p>';
}

/* Ventana de versiones */
const vstate = { list: [], sel: -1, text: '', orig: '', edited: false, mode: 'changes' };
// Si editaste el texto de una versión y no lo usaste, se pregunta antes de perderlo
const keepEdits = () => (!vstate.edited && !vstate.sideDirty) || confirm('Tenés cambios en esta ventana que no usaste. ¿Descartarlos?');

function fmtVersionDate(d) {
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const day = new Date(d); day.setHours(0, 0, 0, 0);
  const diff = Math.round((today - day) / 86400000);
  const hour = d.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  if (diff === 0) return 'Hoy, ' + hour;
  if (diff === 1) return 'Ayer, ' + hour;
  return d.toLocaleDateString('es-AR', { weekday: 'short', day: 'numeric', month: 'short', year: day.getFullYear() === today.getFullYear() ? undefined : 'numeric' }) + ', ' + hour;
}

async function openVersions() {
  closeMenus();
  const box = $('versions');
  box.hidden = false;
  const file = state.file;
  $('vTitle').textContent = file ? 'Versiones de «' + file.handle.name.replace(/\.(md|markdown|txt)$/i, '') + '»' : 'Versiones';
  $('vDays').innerHTML = VERSION_DAYS.map((d) => `<button type="button" data-days="${d}" aria-pressed="${d === versionDays()}">${d}</button>`).join('');
  $('vList').innerHTML = '';
  $('vView').innerHTML = '';
  $('vActions').hidden = true;
  if (!state.root || !file || file.single) {
    $('vView').innerHTML = '<p class="vd-none">Las versiones se guardan en la carpeta que abriste con <b>Abrir carpeta</b>. Abrí la carpeta y elegí el texto ahí.</p>';
    return;
  }
  if (state.dirty) await save();
  await snapshot(currentText());
  vstate.list = await listVersions(file.path).catch(() => []);
  vstate.sel = -1;
  vstate.edited = false;
  if (!vstate.list.length) {
    $('vView').innerHTML = '<p class="vd-none">Todavía no hay versiones de este texto. Se guarda una cada 5 minutos mientras escribís.</p>';
    return;
  }
  const ul = $('vList');
  vstate.list.forEach((v, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'v-item';
    b.textContent = fmtVersionDate(v.date);
    b.onclick = () => selectVersion(i);
    ul.append(b);
  });
  selectVersion(vstate.list.length > 1 ? 1 : 0);
}

async function selectVersion(i) {
  if (i === vstate.sel || !keepEdits()) return;
  vstate.sel = i;
  [...$('vList').children].forEach((b, j) => b.setAttribute('aria-pressed', j === i));
  const v = vstate.list[i];
  vstate.text = vstate.orig = await readVersion(v);
  vstate.edited = false;
  vstate.sideDirty = false;
  $('vActions').hidden = false;
  showVersion();
}

// Palabras, botón principal y "deshacer" según si editaste el texto de la versión
function versionInfo() {
  const words = plural(countWords(plainText(vstate.text)), 'palabra', 'palabras');
  $('vInfo').textContent = vstate.edited ? words + ' · editada' : words + (vstate.sel === 0 ? ' · la más reciente' : '');
  $('vRestore').textContent = vstate.edited ? 'Usar este texto' : 'Restaurar esta versión';
  const side = vstate.mode === 'side';
  $('vUndo').hidden = !vstate.edited || side;
  $('vRestore').hidden = $('vCopy').hidden = side;
  $('vSave').hidden = !side;
  $('vSave').disabled = !vstate.sideDirty;
  $('vNav').hidden = vstate.mode === 'plain';
}

// Flechas para ir de un cambio al siguiente
function changeTargets() {
  if (vstate.mode === 'side') return (vstate.rows || []).filter((r) => r.a !== r.cell.textContent).map((r) => r.old);
  return [...$('vView').querySelectorAll('.vd-changed')];
}
function updateNavCount(i) {
  if (i == null) vstate.nav = null;
  const n = changeTargets().length;
  $('vNavCount').textContent = !n ? 'Sin cambios' : i == null ? plural(n, 'cambio', 'cambios') : `${i + 1} de ${n}`;
  $('vPrev').disabled = $('vNext').disabled = !n;
}
function goToChange(dir) {
  const view = $('vView');
  const list = changeTargets();
  if (!list.length) return updateNavCount();
  const line = view.getBoundingClientRect().top + view.clientHeight * 0.3;
  const tops = list.map((el) => el.getBoundingClientRect().top);
  // Si no te moviste desde el último salto, sigue desde ese cambio; si no, desde lo que estás viendo
  let i;
  if (vstate.nav && vstate.nav.top === view.scrollTop && vstate.nav.i < list.length) i = vstate.nav.i + dir;
  else {
    const top = view.getBoundingClientRect().top;
    i = dir > 0 ? tops.findIndex((t) => t > top + 4) : tops.findLastIndex((t) => t < top - 4);
  }
  if (i < 0 || i >= list.length) i = dir > 0 ? 0 : list.length - 1; // al llegar al final vuelve a empezar
  view.scrollTop += tops[i] - line;
  vstate.nav = { i, top: view.scrollTop };
  list.forEach((el) => el.classList.remove('v-flash'));
  void list[i].offsetWidth;
  list[i].classList.add('v-flash');
  const row = vstate.mode === 'side' && (vstate.rows || []).find((r) => r.old === list[i]);
  if (row) row.cell.classList.add('v-flash'), setTimeout(() => row.cell.classList.remove('v-flash'), 1200);
  setTimeout(() => list[i].classList.remove('v-flash'), 1200);
  updateNavCount(i);
}

function showVersion() {
  [...$('vMode').children].forEach((b) => b.setAttribute('aria-pressed', b.dataset.mode === vstate.mode));
  const view = $('vView');
  versionInfo();
  CSS.highlights && CSS.highlights.delete('capital-vins');
  if (vstate.mode === 'changes') { view.innerHTML = renderDiff(vstate.text, currentText()); view.scrollTop = 0; updateNavCount(); return; }
  if (vstate.mode === 'side') { renderSide(); updateNavCount(); return; }
  // El texto de la versión se puede editar acá mismo; "Usar este texto" lo pone en lugar del actual
  view.innerHTML = '<p class="vd-tip">Podés editar este texto. Con <b>Usar este texto</b> reemplaza al de ahora, y lo que tenías queda guardado como versión.</p>';
  const ta = document.createElement('textarea');
  ta.className = 'vd-edit';
  ta.spellcheck = false;
  ta.value = vstate.text;
  ta.setAttribute('aria-label', 'Texto de la versión');
  const fit = () => { ta.style.height = 'auto'; ta.style.height = ta.scrollHeight + 'px'; };
  ta.addEventListener('input', () => {
    vstate.text = ta.value;
    vstate.edited = vstate.text !== vstate.orig;
    fit();
    versionInfo();
  });
  view.append(ta);
  fit();
  view.scrollTop = 0;
}

async function restoreVersion() {
  const v = vstate.list[vstate.sel];
  if (!v) return;
  const now = currentText();
  if (now === vstate.text) { toast(vstate.edited ? 'Ese texto es igual al de ahora' : 'Esa versión es igual al texto de ahora'); return; }
  const edited = vstate.edited;
  // Lo de ahora queda guardado como versión, así se puede volver atrás
  await snapshot(now, true);
  setText(vstate.text);
  state.dirty = true;
  await save();
  versions.last.set(state.file.path, { at: Date.now(), text: vstate.text });
  vstate.edited = false;
  closeVersions();
  toast(edited ? 'Listo: tu texto ahora es el que editaste. Lo que tenías quedó guardado como versión.'
    : 'Volviste a la versión de ' + fmtVersionDate(v.date).toLowerCase() + '. Lo que tenías quedó guardado como versión.');
}

function closeVersions() {
  if (!keepEdits()) return;
  vstate.edited = vstate.sideDirty = false;
  CSS.highlights && CSS.highlights.delete('capital-vins');
  $('versions').hidden = true;
}

/* Comparar y editar: la versión a la izquierda, el texto de ahora a la derecha (editable),
   párrafo por párrafo. A la izquierda se tacha lo que ya no está; a la derecha se resalta lo nuevo. */
const paragraphs = (t) => t.replace(/\s+$/, '').split(/\n(?:[ \t]*\n)+/);
const ESC = (t) => t.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

function renderSide() {
  const view = $('vView');
  const a = paragraphs(vstate.text), b = paragraphs(currentText());
  const ops = diffSeq(a, b) || [...a.map((x) => ['-', x]), ...b.map((x) => ['+', x])];
  const rows = [];
  for (let i = 0; i < ops.length;) {
    if (ops[i][0] === '=') { rows.push({ a: ops[i][1], b: ops[i][1] }); i++; continue; }
    const del = [], add = [];
    while (i < ops.length && ops[i][0] !== '=') { (ops[i][0] === '-' ? del : add).push(ops[i][1]); i++; }
    rows.push(...pairParagraphs(del, add));
  }
  const v = vstate.list[vstate.sel];
  view.innerHTML = `<div class="vs-head"><span>Versión de ${ESC(fmtVersionDate(v.date).toLowerCase())}</span><span>Texto de ahora: editalo acá</span></div>`;
  const grid = document.createElement('div');
  grid.className = 'vs-grid';
  for (const row of rows) {
    row.old = document.createElement('div');
    row.old.className = 'vs-old';
    row.cell = document.createElement('div');
    row.cell.className = 'vs-new';
    row.cell.contentEditable = 'plaintext-only';
    row.cell.spellcheck = false;
    row.cell.textContent = row.b ?? '';
    row.cell.addEventListener('input', () => {
      vstate.sideDirty = true;
      versionInfo();
      clearTimeout(row.timer);
      row.timer = setTimeout(() => { sideRow(row); sideHighlights(); updateNavCount(); }, 250);
    });
    if (row.a !== null) {
      // Flecha para traer el párrafo de la versión tal cual
      const take = document.createElement('button');
      take.type = 'button';
      take.className = 'vs-take';
      take.title = 'Traer este párrafo de la versión';
      take.setAttribute('aria-label', take.title);
      take.textContent = '→';
      take.onclick = () => { row.cell.textContent = row.a; vstate.sideDirty = true; versionInfo(); sideRow(row); sideHighlights(); };
      row.take = take;
    }
    sideRow(row);
    grid.append(row.old, row.cell);
  }
  vstate.rows = rows;
  view.append(grid);
  sideHighlights();
  view.scrollTop = 0;
}

// Empareja párrafos borrados con agregados: cada uno al lado del que más se le parece (o solo)
function pairParagraphs(del, add) {
  if (del.length * add.length > 2500) return Array.from({ length: Math.max(del.length, add.length) }, (_, j) => ({ a: del[j] ?? null, b: add[j] ?? null }));
  const bag = (t) => (t.toLowerCase().match(/\p{L}+/gu) || []);
  const D = del.map(bag), A = add.map(bag);
  const sim = (x, y) => {
    if (!x.length && !y.length) return 1;
    const set = new Set(x);
    const common = y.filter((w) => set.has(w)).length;
    return (2 * Math.min(common, x.length)) / (x.length + y.length);
  };
  const n = del.length, m = add.length;
  const f = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = 1; i <= n; i++) for (let j = 1; j <= m; j++) {
    const s = sim(D[i - 1], A[j - 1]);
    f[i][j] = Math.max(f[i - 1][j], f[i][j - 1], s >= 0.3 ? f[i - 1][j - 1] + s : -1);
  }
  const out = [];
  let i = n, j = m;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0) {
      const s = sim(D[i - 1], A[j - 1]);
      if (s >= 0.3 && f[i][j] === f[i - 1][j - 1] + s) { out.push({ a: del[--i], b: add[--j] }); continue; }
    }
    if (j > 0 && (i === 0 || f[i][j] === f[i][j - 1])) out.push({ a: null, b: add[--j] });
    else out.push({ a: del[--i], b: null });
  }
  return out.reverse();
}

// Vuelve a comparar una fila: lo tachado a la izquierda y lo nuevo resaltado a la derecha
function sideRow(row) {
  const now = row.cell.textContent;
  row.ranges = [];
  if (row.a === null) {
    row.old.innerHTML = '';
    row.old.classList.add('vs-empty');
    if (now) { const r = new Range(); r.selectNodeContents(row.cell); row.ranges.push(r); }
    return;
  }
  row.old.classList.remove('vs-empty');
  const same = row.a === now;
  row.old.classList.toggle('vs-same', same);
  if (same) row.old.textContent = row.a;
  else {
    const ops = diffSeq(words(row.a), words(now)) || [['-', row.a], ['+', now]];
    row.old.innerHTML = ops.filter(([op]) => op !== '+').map(([op, t]) => (op === '-' ? `<del>${ESC(t)}</del>` : ESC(t))).join('');
    // Posiciones de lo agregado dentro del texto editable
    const nodes = [];
    const w = document.createTreeWalker(row.cell, NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) nodes.push(n);
    const at = (i) => { for (const n of nodes) { if (i <= n.data.length) return [n, i]; i -= n.data.length; } return null; };
    let pos = 0;
    for (const [op, t] of ops) {
      if (op === '-') continue;
      if (op === '+' && t.trim()) {
        const s = at(pos), e = at(pos + t.length);
        if (s && e) { const r = new Range(); r.setStart(...s); r.setEnd(...e); row.ranges.push(r); }
      }
      pos += t.length;
    }
  }
  if (row.take) row.old.prepend(row.take);
  if (row.take) row.take.hidden = same;
}

function sideHighlights() {
  if (!(window.CSS && CSS.highlights)) return;
  CSS.highlights.set('capital-vins', new Highlight(...(vstate.rows || []).flatMap((r) => r.ranges)));
}

async function saveSide() {
  const text = vstate.rows.map((r) => r.cell.textContent.replace(/\s+$/, '')).filter((t) => t.trim()).join('\n\n') + '\n';
  const now = currentText();
  if (text.trim() === now.trim()) { vstate.sideDirty = false; versionInfo(); toast('No hay cambios para guardar'); return; }
  // Lo de ahora queda guardado como versión, así se puede volver atrás
  await snapshot(now, true);
  setText(text);
  state.dirty = true;
  await save();
  versions.last.set(state.file.path, { at: Date.now(), text });
  vstate.sideDirty = false;
  const top = $('vView').scrollTop;
  showVersion();
  $('vView').scrollTop = top;
  toast('Cambios guardados en tu texto. Lo que tenías quedó guardado como versión.');
}

async function openFile(handle, path, single = false) {
  if (state.file) { try { rememberPosition(); sharePositions(); } catch (e) { console.warn(e); } }
  if (state.dirty && state.file) await save();
  try {
    const f = await handle.getFile();
    const text = await f.text();
    state.file = { handle, path, single, opened: text, openedAt: f.lastModified };
    loadBookStyle();
    // Cambios que no llegaron a Drive porque se cortó la conexión
    const u = pref('driveUnsaved', null);
    const pendingText = !single && u && u.key === unsavedKey(path) && u.at > f.lastModified && u.text !== text ? u.text : null;
    setText(pendingText ?? text);
    showDocName();
    setSaveState('Guardado');
    if (pendingText != null) {
      state.dirty = true;
      setSaveState('Sin guardar');
      toast('Recuperé lo que habías escrito y no llegó a guardarse en Drive');
      onInput.timer = setTimeout(save, 1500);
    }
    setPref('lastFile', path);
    markActive();
    if (innerWidth <= 640) { shell.classList.add('no-side'); syncBars(); }
    focusEditor();
    restorePosition();
  } catch (e) {
    toast('No se pudo abrir el archivo: ' + e.message);
  }
}

function showDocName() {
  const name = !state.file ? '' : PHONE.matches ? state.file.handle.name.replace(/\.(md|markdown|txt)$/i, '') : state.file.path;
  $('docName').textContent = name;
  document.title = state.file ? state.file.handle.name.replace(/\.(md|markdown|txt)$/i, '') + ' — Capital' : 'Capital';
}

function focusEditor() {
  const el = editorRoot();
  if (el) el.focus({ preventScroll: true });
}

/* ---------- Árbol de carpetas ---------- */
async function countTexts(dir) {
  let n = 0;
  try { for await (const h of dir.values()) if (h.kind === 'file' && /\.(md|markdown|txt)$/i.test(h.name)) n++; } catch (e) {}
  return n;
}

async function listDir(dir) {
  const items = [];
  for await (const handle of dir.values()) {
    if (handle.name.startsWith('.')) continue;
    if (handle.kind === 'directory' || /\.(md|markdown|txt)$/i.test(handle.name)) items.push(handle);
  }
  return items.sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'directory' ? -1 : 1)
    || a.name.localeCompare(b.name, 'es', { numeric: true, sensitivity: 'base' }));
}

function dirItem(handle, path, isRoot) {
  const li = document.createElement('li');
  li.dataset.path = path;
  li.setAttribute('role', 'treeitem');
  const row = document.createElement('button');
  row.type = 'button';
  row.className = 'row dir';
  row.innerHTML = '<span class="caret">›</span><span class="label"></span><span class="count"></span>';
  row.querySelector('.label').textContent = handle.name;
  if (!isRoot) countTexts(handle).then((n) => { row.querySelector('.count').textContent = n ? n : ''; });
  const ul = document.createElement('ul');
  ul.setAttribute('role', 'group');
  li.append(row, ul);
  // "+" al pasar por la carpeta: nuevo texto adentro de esa carpeta
  if (!isRoot) {
    const add = document.createElement('button');
    add.type = 'button';
    add.className = 'dir-add';
    add.textContent = '+';
    add.title = 'Nuevo texto en «' + handle.name + '»';
    add.setAttribute('aria-label', add.title);
    add.addEventListener('click', (e) => {
      e.stopPropagation();
      setTarget(handle, ul, path, row);
      askName('file');
    });
    li.append(add);
  }
  row.addEventListener('click', async () => {
    setTarget(handle, ul, path, row);
    if (isRoot) return;
    const open = !li.classList.contains('open');
    li.classList.toggle('open', open);
    open ? state.openDirs.add(path) : state.openDirs.delete(path);
    setPref('openDirs', [...state.openDirs]);
    if (open) await refreshDir(handle, ul, path);
    else ul.innerHTML = '';
  });
  return li;
}

function fileItem(handle, path) {
  const li = document.createElement('li');
  li.dataset.path = path;
  li.setAttribute('role', 'treeitem');
  const row = document.createElement('button');
  row.type = 'button';
  row.className = 'row file';
  row.innerHTML = '<span class="label"></span>';
  row.querySelector('.label').textContent = handle.name.replace(/\.(md|markdown)$/i, '');
  row.title = handle.name;
  row.addEventListener('click', () => { if (!row.held) openInSheet(handle, path); });
  li.append(row);
  // Menú del archivo: clic derecho, el ⋯ que aparece al pasar el mouse, o dejarlo apretado en el teléfono
  const items = () => [['Eliminar archivo', () => deleteFile(handle, path), 'danger']];
  row.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    if (performance.now() - (state.touchAt || 0) < 1000) return;
    openCtxMenu(e.clientX, e.clientY, items());
  });
  row.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse') return;
    state.touchAt = performance.now();
    row.held = false;
    const y0 = e.clientY;
    const t = setTimeout(() => {
      row.held = true;
      if (navigator.vibrate) navigator.vibrate(12);
      const r = row.getBoundingClientRect();
      openCtxMenu(r.left + 24, r.bottom, items());
    }, 500);
    const stop = (ev) => {
      if (ev.type === 'pointermove' && Math.abs(ev.clientY - y0) < 8) return;
      clearTimeout(t);
      removeEventListener('pointermove', stop); removeEventListener('pointerup', stop); removeEventListener('pointercancel', stop);
      if (row.held) setTimeout(() => { row.held = false; }, 400);
    };
    addEventListener('pointermove', stop); addEventListener('pointerup', stop); addEventListener('pointercancel', stop);
  });
  const more = document.createElement('button');
  more.type = 'button';
  more.className = 'row-more';
  more.textContent = '⋯';
  more.setAttribute('aria-label', 'Opciones de «' + handle.name + '»');
  more.addEventListener('click', (e) => { e.stopPropagation(); const r = more.getBoundingClientRect(); openCtxMenu(r.left, r.bottom, items()); });
  li.append(more);
  return li;
}

async function refreshDir(dir, ul, path) {
  if (!ul) return;
  const items = await listDir(dir);
  ul.innerHTML = '';
  for (const h of items) {
    const p = path ? path + '/' + h.name : h.name;
    if (h.kind === 'directory') {
      const li = dirItem(h, p, false);
      ul.append(li);
      if (state.openDirs.has(p)) { li.classList.add('open'); await refreshDir(h, li.querySelector('ul'), p); }
    } else {
      ul.append(fileItem(h, p));
    }
  }
  markActive();
}

function setTarget(handle, ul, path, row) {
  state.target = { handle, ul, path };
  tree.querySelectorAll('.row.target').forEach((r) => r.classList.remove('target'));
  if (row) row.classList.add('target');
}

function markActive() {
  tree.querySelectorAll('.row.file').forEach((r) => {
    r.classList.toggle('active', !!state.file && r.parentElement.dataset.path === state.file.path);
    r.classList.toggle('active2', !!state.dual && !!state.file2 && r.parentElement.dataset.path === state.file2.path);
  });
}

/* ---------- Dos hojas ---------- */
// Dos textos lado a lado, para escribir dos cosas a la vez. La hoja de la izquierda es la de siempre
// (con índice, versiones y corrector); la de la derecha abre otro texto y se guarda sola.
// El texto que tocás en la lista se abre en la hoja donde estuviste escribiendo por última vez.
state.pane = 'a';
function openInSheet(handle, path) {
  if (state.dual && state.pane === 'b') return openFile2(handle, path);
  if (state.dual && state.file2 && state.file2.path === path) { toast('Ese texto ya está abierto en la otra hoja'); return; }
  return openFile(handle, path);
}

function initEditor2() {
  if (state.editor2) return Promise.resolve();
  return new Promise((resolve) => {
    state.editor2 = new Vditor('editor2', {
      cdn: 'vendor/vditor', mode: 'ir', lang: 'es_ES', icon: 'ant', height: 'auto', value: '',
      placeholder: 'Elegí un texto en la lista de la izquierda para abrirlo en esta hoja.',
      toolbarConfig: { hide: true }, cache: { enable: false }, counter: { enable: false },
      preview: { theme: { current: 'light', path: 'vendor/vditor/dist/css/content-theme' }, hljs: { style: 'github', lineNumber: false } },
      input: onInput2,
      after: resolve,
    });
  });
}

function onInput2() {
  if (state.loading2) return;
  state.dirty2 = true;
  $('sheet2State').textContent = state.file2 ? 'Sin guardar' : 'Sin archivo';
  clearTimeout(onInput2.timer);
  if (state.file2) onInput2.timer = setTimeout(save2, 900);
}

async function save2() {
  clearTimeout(onInput2.timer);
  if (!state.file2 || !state.dirty2) return;
  const text = state.editor2.getValue();
  try {
    $('sheet2State').textContent = 'Guardando…';
    const w = await state.file2.handle.createWritable();
    await w.write(text);
    await w.close();
    if (state.editor2.getValue() === text) { state.dirty2 = false; $('sheet2State').textContent = 'Guardado'; }
  } catch (e) {
    $('sheet2State').textContent = 'No se pudo guardar';
    toast('No se pudo guardar «' + state.file2.handle.name + '»: ' + (e.message || e.name));
  }
}

async function openFile2(handle, path) {
  if (state.file && !state.file.single && state.file.path === path) { toast('Ese texto ya está abierto en la otra hoja'); return; }
  await save2();
  try {
    const text = await (await handle.getFile()).text();
    state.file2 = { handle, path };
    state.loading2 = true;
    state.editor2.setValue(text, true);
    state.loading2 = false;
    state.dirty2 = false;
    $('sheet2Name').textContent = handle.name.replace(/\.(md|markdown|txt)$/i, '');
    $('sheet2State').textContent = 'Guardado';
    $('book2').scrollTop = 0;
    setPref('dualFile', path);
    markActive();
  } catch (e) { toast('No se pudo abrir el archivo: ' + e.message); }
}

async function setDual(on) {
  if (on && PHONE.matches) { toast('Dos hojas necesita una pantalla más ancha'); return; }
  if (!on) await save2();
  state.dual = on;
  setPref('dual', on);
  $('book2').hidden = !on;
  $('dualBtn').setAttribute('aria-pressed', on);
  $('dualBtn').title = on ? 'Volver a una hoja' : 'Dos hojas: escribir dos textos a la vez';
  if (on) {
    await initEditor2();
    // Sin texto en la segunda hoja: el próximo que toques en la lista se abre ahí
    if (!state.file2) {
      const p = pref('dualFile', null);
      const h = p && state.root ? await resolvePath(state.root, p).catch(() => null) : null;
      if (h) await openFile2(h, p);
      else { state.pane = 'b'; markPane(); if (state.root) { shell.classList.remove('no-side'); showTab('files'); } }
    }
  } else state.pane = 'a';
  markPane();
  markActive();
  layout();
}
// La hoja donde estás escribiendo lleva una marca arriba
function markPane() {
  document.body.dataset.pane = state.dual ? state.pane : 'a';
}

async function mountRoot(handle) {
  state.root = handle;
  $('sideTitle').textContent = handle.name;
  $('sideEyebrow').textContent = handle.drive ? 'Google Drive' : 'Biblioteca';
  state.openDirs = new Set(pref('openDirs', []));
  $('treeEmpty').hidden = true;
  $('sideFoot').hidden = false;
  tree.innerHTML = '';
  const li = dirItem(handle, '', true);
  li.classList.add('open');
  tree.append(li);
  const ul = li.querySelector('ul');
  setTarget(handle, ul, '', li.querySelector('.row'));
  await syncNow();
  versions.last.clear();
  versions.pruned.clear();
  setTimeout(pruneAllVersions, 5000);
  // Si no se puede leer la carpeta, se dice por qué (antes la lista quedaba vacía, sin aviso)
  try {
    await refreshDir(handle, ul, '');
  } catch (e) {
    const auth = e.name === 'DriveAuthError';
    ul.innerHTML = '<li class="tree-error"><p></p><button type="button" class="pill"></button></li>';
    ul.querySelector('p').textContent = auth ? 'Se cortó la conexión con Google Drive.' : 'No se pudo leer la carpeta: ' + (e.message || e.name);
    const b = ul.querySelector('button');
    b.textContent = auth ? 'Reconectar' : 'Reintentar';
    b.onclick = () => (auth ? driveSignIn() : Promise.resolve()).then(() => mountRoot(handle)).catch((err) => toast(err.message));
    return;
  }
  const last = pref('lastFile', null);
  if (last) {
    const h = await resolvePath(handle, last).catch(() => null);
    if (h) await openFile(h, last);
  }
}

async function resolvePath(root, path) {
  const parts = path.split('/');
  let dir = root;
  for (const part of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(part);
  return dir.getFileHandle(parts[parts.length - 1]);
}

async function openFolder() {
  if (!FS_OK) return openDriveFolder();
  try {
    const handle = await showDirectoryPicker({ id: 'tinta', mode: 'readwrite' });
    if (state.dirty && state.file) await save();
    state.file = null;
    setPref('lastFile', null);
    setPref('openDirs', []);
    await kv('root', handle).catch(() => {});
    setPref('rootKind', 'local');
    await mountRoot(handle);
  } catch (e) { if (e.name !== 'AbortError') toast('No se pudo abrir la carpeta: ' + e.message); }
}

async function openOneFile() {
  if (!('showOpenFilePicker' in window)) { toast('Este navegador no puede abrir archivos. Usá Chrome o Edge.'); return; }
  try {
    const [handle] = await showOpenFilePicker({
      id: 'tinta-file',
      types: [{ description: 'Markdown', accept: { 'text/markdown': ['.md', '.markdown', '.txt'] } }],
    });
    await openFile(handle, handle.name, true);
  } catch (e) { if (e.name !== 'AbortError') toast('No se pudo abrir el archivo: ' + e.message); }
}

// Carpeta de Google Drive: hace falta entrar con tu cuenta (la ventanita de Google)
async function openDriveFolder() {
  try {
    await driveSignIn();
    const folder = await pickDriveFolder();
    if (!folder) return;
    if (state.dirty && state.file) await save();
    state.file = null;
    setPref('lastFile', null);
    setPref('openDirs', []);
    setPref('rootKind', 'drive');
    setPref('driveRoot', folder);
    await mountRoot(new DriveDir(folder.id, folder.name));
  } catch (e) { toast(e.message || 'No se pudo abrir Google Drive'); }
}

async function restoreRoot() {
  // Antes se podía elegir toda la unidad de Drive; ahora hay que volver a elegir una carpeta
  if ((pref('driveRoot', null) || {}).id === 'root') { setPref('driveRoot', null); setPref('rootKind', 'local'); setPref('lastFile', null); }
  const dr = pref('driveRoot', null);
  if (!FS_OK) {
    $('treeEmpty').querySelector('p').textContent = 'En este equipo, Capital abre tus textos desde Google Drive.';
    $('openFolderBtn').hidden = $('openFileBtn').hidden = true;
    $('treeEmpty').querySelector('.hint').hidden = true;
  }
  if (pref('rootKind', 'local') === 'drive' && dr) {
    // Con el permiso de Google todavía vigente, entra directo
    if (driveConnected()) return mountRoot(new DriveDir(dr.id, dr.name));
    const btn = $('reopenBtn');
    btn.textContent = 'Seguir en «' + dr.name + '» (Google Drive)';
    btn.hidden = false;
    btn.onclick = () => driveSignIn().then(() => mountRoot(new DriveDir(dr.id, dr.name))).catch((e) => toast(e.message));
    return;
  }
  if (!FS_OK) return;
  const handle = await kv('root').catch(() => null);
  if (!handle) return;
  const perm = await handle.queryPermission({ mode: 'readwrite' });
  if (perm === 'granted') return mountRoot(handle);
  const btn = $('reopenBtn');
  btn.textContent = 'Seguir en «' + handle.name + '»';
  btn.hidden = false;
  btn.onclick = async () => {
    if (await handle.requestPermission({ mode: 'readwrite' }) === 'granted') mountRoot(handle);
  };
}

/* Nuevo archivo / carpeta: campo de texto dentro del árbol */
async function askName(kind) {
  if (!state.root) { openFolder(); return; }
  const target = state.target || { handle: state.root, ul: tree.querySelector('li[data-path=""] > ul'), path: '' };
  const li = target.ul.closest('li');
  // Si la carpeta está cerrada, se abre primero (y se espera a que muestre lo que tiene)
  if (li && !li.classList.contains('open')) {
    li.classList.add('open');
    state.openDirs.add(target.path);
    setPref('openDirs', [...state.openDirs]);
    await refreshDir(target.handle, target.ul, target.path);
  }
  const input = document.createElement('input');
  input.className = 'new-input';
  input.placeholder = kind === 'file' ? 'Nombre del archivo' : 'Nombre de la carpeta';
  target.ul.prepend(input);
  input.focus();
  let done = false;
  const finish = async (ok) => {
    if (done) return; done = true;
    const name = input.value.trim().replace(/[\\/:*?"<>|]/g, '-');
    input.remove();
    if (!ok || !name) return;
    try {
      if (kind === 'file') {
        const fname = /\.(md|markdown|txt)$/i.test(name) ? name : name + '.md';
        if (await target.handle.getFileHandle(fname).then(() => true, () => false)) { toast('Ya existe un archivo con ese nombre'); return; }
        const h = await target.handle.getFileHandle(fname, { create: true });
        await refreshDir(target.handle, target.ul, target.path);
        await openFile(h, target.path ? target.path + '/' + fname : fname);
        setText('');
        focusEditor();
      } else {
        await target.handle.getDirectoryHandle(name, { create: true });
        await refreshDir(target.handle, target.ul, target.path);
      }
    } catch (e) { toast('No se pudo crear: ' + e.message); }
  };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); finish(true); }
    if (e.key === 'Escape') finish(false);
  });
  input.addEventListener('blur', () => finish(true));
}

/* ---------- Índice ---------- */
// Todos los niveles de # en familias: cada título agrupa a los de nivel más profundo que lo siguen
function renderOutline() {
  if (state.tocDrag) return; // mientras arrastrás un capítulo, el índice no se rehace
  const list = $('outline');
  list.innerHTML = '';
  const root = editorRoot();
  const hs = root ? [...root.querySelectorAll(':scope > :is(h1, h2, h3, h4, h5, h6)')] : [];
  const top = { level: 0, children: [] };
  const stack = [top];
  for (const [i, h] of hs.entries()) {
    const copy = h.cloneNode(true);
    copy.querySelectorAll('.vditor-ir__marker').forEach((m) => m.remove());
    const text = copy.textContent.trim();
    if (!text) continue;
    const item = { h, i, text, level: +h.tagName[1], children: [] };
    while (stack[stack.length - 1].level >= item.level) stack.pop();
    stack[stack.length - 1].children.push(item);
    stack.push(item);
  }
  if (!top.children.length) {
    list.innerHTML = '<li class="none">Los capítulos que escribas con # aparecen acá.</li>';
    return;
  }
  const build = (items, into, depth, parentKey) => {
    for (const it of items) {
      const key = parentKey + '/' + it.text;
      const li = document.createElement('li');
      li.className = 'toc-item depth-' + Math.min(depth, 2);
      const row = document.createElement('div');
      row.className = 'toc-row';
      const caret = document.createElement('button');
      caret.type = 'button';
      caret.className = 'toc-caret';
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'toc';
      b.innerHTML = '<span class="t"></span><span class="dots"></span><span class="pg"></span>';
      b.querySelector('.t').textContent = it.text;
      b.title = it.text;
      const pg = pageOf(it.h);
      if (pg) b.querySelector('.pg').textContent = pg;
      else b.querySelector('.dots').hidden = true;
      b.onclick = () => { if (!li.dragged) it.h.scrollIntoView({ block: 'start', behavior: 'smooth' }); };
      row.append(caret, b);
      li.append(row);
      li.item = it;
      row.addEventListener('pointerdown', (e) => tocDragStart(e, li, items));
      const chapterMenu = () => [['Eliminar capítulo', () => deleteChapter(it), 'danger']];
      row.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        if (performance.now() - (state.touchAt || 0) < 1000) return; // con el dedo el menú lo abre el arrastre
        openCtxMenu(e.clientX, e.clientY, chapterMenu());
      });
      const more = document.createElement('button');
      more.type = 'button';
      more.className = 'toc-more';
      more.textContent = '⋯';
      more.setAttribute('aria-label', 'Opciones de «' + it.text + '»');
      more.addEventListener('pointerdown', (e) => e.stopPropagation());
      more.addEventListener('click', (e) => { e.stopPropagation(); const r = more.getBoundingClientRect(); openCtxMenu(r.left, r.bottom, chapterMenu()); });
      row.append(more);
      li.chapterMenu = chapterMenu;
      if (it.children.length) {
        const sub = document.createElement('ol');
        build(it.children, sub, depth + 1, key);
        li.append(sub);
        const closed = state.tocClosed.has(key);
        li.classList.toggle('closed', closed);
        caret.textContent = '›';
        caret.setAttribute('aria-expanded', !closed);
        caret.setAttribute('aria-label', closed ? 'Desplegar' : 'Plegar');
        caret.onclick = () => {
          const now = !li.classList.contains('closed');
          li.classList.toggle('closed', now);
          caret.setAttribute('aria-expanded', !now);
          caret.setAttribute('aria-label', now ? 'Desplegar' : 'Plegar');
          now ? state.tocClosed.add(key) : state.tocClosed.delete(key);
        };
      } else {
        caret.tabIndex = -1;
        caret.disabled = true;
      }
      into.append(li);
    }
  };
  build(top.children, list, 0, '');
}

/* ---------- Mover capítulos arrastrándolos en el índice ---------- */
// Como las pestañas de Chrome: agarrás un capítulo y los de al lado se corren para hacerle lugar.
// Se mueve entre los de su mismo nivel, con todo lo que tiene adentro (texto y subtítulos).
// Con el dedo: dejarlo apretado un instante y después arrastrar (si no, la lista se desplaza).
function tocDragStart(e, li, items) {
  if (e.button !== 0 || e.target.closest('.toc-caret')) return;
  const touch = e.pointerType !== 'mouse';
  if (touch) state.touchAt = performance.now();
  const sibs = [...li.parentElement.children].filter((x) => x.classList.contains('toc-item'));
  const panel = $('panelOutline');
  const idx = sibs.indexOf(li);
  const rects = sibs.map((x) => x.getBoundingClientRect());
  const startY = e.clientY + panel.scrollTop;
  let active = false, lastY = e.clientY, target = idx, frame = 0;
  const timer = touch ? setTimeout(() => begin(), 350) : 0;
  const begin = () => {
    active = true;
    state.tocDrag = true;
    li.classList.add('dragging');
    document.body.classList.add('toc-dragging');
    if (touch && navigator.vibrate) navigator.vibrate(12);
    const loop = () => { autoScroll(); place(); frame = requestAnimationFrame(loop); };
    frame = requestAnimationFrame(loop);
  };
  // Cerca de los bordes del panel, la lista se desplaza sola
  const autoScroll = () => {
    const r = panel.getBoundingClientRect();
    if (lastY < r.top + 40) panel.scrollTop -= 8;
    else if (lastY > r.bottom - 40) panel.scrollTop += 8;
  };
  const place = () => {
    const off = lastY + panel.scrollTop - startY;
    li.style.transform = `translateY(${off}px)`;
    const center = rects[idx].top + rects[idx].height / 2 + off;
    let t = idx;
    rects.forEach((r, k) => {
      const mid = r.top + r.height / 2;
      if (k < idx && center < mid) t = Math.min(t, k);
      if (k > idx && center > mid) t = Math.max(t, k);
    });
    target = t;
    const h = rects[idx].height;
    sibs.forEach((x, k) => {
      if (k === idx) return;
      const shift = idx < t && k > idx && k <= t ? -h : t < idx && k >= t && k < idx ? h : 0;
      x.style.transform = shift ? `translateY(${shift}px)` : '';
    });
  };
  const onMove = (ev) => {
    lastY = ev.clientY;
    if (!active && Math.abs(ev.clientY - e.clientY) > 6) {
      if (!touch && sibs.length < 2) { finish(); return; }
      if (touch) { finish(); return; } // con el dedo, moverse antes de tiempo es desplazar la lista
      begin();
    }
  };
  const noScroll = (ev) => { if (active) ev.preventDefault(); };
  const finish = (ev) => {
    clearTimeout(timer);
    cancelAnimationFrame(frame);
    removeEventListener('pointermove', onMove);
    removeEventListener('pointerup', finish);
    removeEventListener('pointercancel', finish);
    removeEventListener('touchmove', noScroll);
    if (!active) return;
    li.dragged = true;
    setTimeout(() => { li.dragged = false; }, 0);
    sibs.forEach((x) => { x.style.transform = ''; });
    li.classList.remove('dragging');
    document.body.classList.remove('toc-dragging');
    state.tocDrag = false;
    if (ev && ev.type === 'pointerup' && target !== idx) {
      const from = items[idx], to = items[target];
      moveChapter(from, target < idx ? { before: to.i } : { after: to.i });
    } else if (touch && ev && ev.type === 'pointerup') {
      // Con el dedo: dejarlo apretado y soltar sin mover abre el menú del capítulo
      const r = li.firstChild.getBoundingClientRect();
      openCtxMenu(r.left + 24, r.bottom, li.chapterMenu());
    }
  };
  addEventListener('pointermove', onMove);
  addEventListener('pointerup', finish);
  addEventListener('pointercancel', finish);
  addEventListener('touchmove', noScroll, { passive: false });
}

// Títulos del Markdown (fuera de los bloques de código), con su renglón y su nivel
function mdHeadings(lines) {
  const out = [];
  let fence = null;
  lines.forEach((l, n) => {
    const f = l.match(/^ {0,3}(`{3,}|~{3,})/);
    if (fence) { if (f && f[1][0] === fence[0] && f[1].length >= fence.length) fence = null; return; }
    if (f) { fence = f[1]; return; }
    const m = l.match(/^ {0,3}(#{1,6})(?:[ \t]|$)/);
    if (m) out.push({ line: n, level: m[1].length });
  });
  return out;
}

async function moveChapter(item, where) {
  const old = currentText();
  const lines = old.split('\n');
  const H = mdHeadings(lines);
  const count = editorRoot().querySelectorAll(':scope > :is(h1, h2, h3, h4, h5, h6)').length;
  if (H.length !== count) { toast('No se pudo mover el capítulo'); return; }
  // Un capítulo llega hasta el próximo título de su mismo nivel o más importante
  const end = (k) => { const n = H.findIndex((x, j) => j > k && x.level <= H[k].level); return n < 0 ? lines.length : H[n].line; };
  const a0 = H[item.i].line, a1 = end(item.i);
  let at = where.before != null ? H[where.before].line : end(where.after);
  const block = lines.slice(a0, a1);
  while (block.length && !block[block.length - 1].trim()) block.pop();
  block.push('');
  const rest = [...lines.slice(0, a0), ...lines.slice(a1)];
  if (at > a0) at -= a1 - a0;
  const pre = rest.slice(0, at), post = rest.slice(at);
  if (pre.length && pre[pre.length - 1].trim()) pre.push('');
  let text = [...pre, ...block, ...post].join('\n').replace(/\n{3,}$/, '\n');
  if (!text.endsWith('\n')) text += '\n';
  if (text === old) return;
  await snapshot(old, true); // lo de antes queda en Versiones
  applyMove(text, item.text);
  showUndo('Moviste «' + item.text + '».', () => applyMove(old, item.text));
}

// Aviso abajo con "Deshacer", unos segundos
function showUndo(msg, undo) {
  const bar = $('moveBar');
  $('moveMsg').textContent = msg;
  bar.hidden = false;
  clearTimeout(showUndo.timer);
  showUndo.timer = setTimeout(() => { bar.hidden = true; }, 8000);
  $('moveUndo').onclick = () => { bar.hidden = true; clearTimeout(showUndo.timer); undo(); };
}

// Borra el capítulo con todo su texto y subtítulos
async function deleteChapter(item) {
  if (!confirm('¿Eliminar el capítulo «' + item.text + '» con todo su texto?')) return;
  const old = currentText();
  const lines = old.split('\n');
  const H = mdHeadings(lines);
  const count = editorRoot().querySelectorAll(':scope > :is(h1, h2, h3, h4, h5, h6)').length;
  if (H.length !== count) { toast('No se pudo eliminar el capítulo'); return; }
  const n = H.findIndex((x, j) => j > item.i && x.level <= H[item.i].level);
  const a0 = H[item.i].line, a1 = n < 0 ? lines.length : H[n].line;
  const pre = lines.slice(0, a0), post = lines.slice(a1);
  while (pre.length && !pre[pre.length - 1].trim() && post.length && !post[0].trim()) pre.pop();
  let text = [...pre, ...post].join('\n').replace(/\n{3,}$/, '\n');
  if (text.trim() && !text.endsWith('\n')) text += '\n';
  await snapshot(old, true); // lo de antes queda en Versiones
  applyMove(text, '');
  showUndo('Eliminaste «' + item.text + '».', () => applyMove(old, item.text));
}

// Carpeta que contiene a un archivo, desde la carpeta abierta
async function parentDir(path) {
  let dir = state.root;
  for (const part of path.split('/').slice(0, -1)) dir = await dir.getDirectoryHandle(part);
  return dir;
}

// Borrar un archivo. En Drive va a la papelera de Drive (30 días). En la carpeta del equipo no hay
// papelera (el navegador borra directo), así que se mueve a ".capital-papelera", dentro de la carpeta.
const TRASH_DIR = '.capital-papelera';
async function deleteFile(handle, path) {
  const drive = state.root && state.root.drive;
  const where = drive ? 'Va a la papelera de Google Drive (se puede recuperar durante 30 días).' : 'Va a la carpeta .capital-papelera, dentro de tu carpeta.';
  if (!confirm('¿Eliminar «' + handle.name.replace(/\.(md|markdown|txt)$/i, '') + '»?\n\n' + where)) return;
  const isOpen = state.file && !state.file.single && state.file.path === path;
  try {
    if (isOpen && state.dirty) await save();
    const dir = await parentDir(path);
    let undo;
    if (drive) {
      const id = await dir.removeEntry(handle.name);
      undo = async () => { await driveRestore(id); driveForget(dir.id); };
    } else {
      // Copia a la papelera (con la misma ruta) y después se borra el original
      const text = await (await handle.getFile()).text();
      let bin = await state.root.getDirectoryHandle(TRASH_DIR, { create: true });
      for (const part of path.split('/').slice(0, -1)) bin = await bin.getDirectoryHandle(part, { create: true });
      let name = handle.name;
      if (await bin.getFileHandle(name).then(() => true, () => false)) name = name.replace(/(\.\w+)?$/, ' (' + versionName(new Date()).replace('.md', '') + ')$1');
      const w = await (await bin.getFileHandle(name, { create: true })).createWritable();
      await w.write(text);
      await w.close();
      await dir.removeEntry(handle.name);
      undo = async () => {
        const back = await (await dir.getFileHandle(handle.name, { create: true })).createWritable();
        await back.write(text);
        await back.close();
        await bin.removeEntry(name).catch(() => {});
      };
    }
    if (isOpen) {
      state.file = null;
      setPref('lastFile', null);
      setText('');
      showDocName();
      setSaveState('');
    }
    await refreshTreeAt(path);
    showUndo('Eliminaste «' + handle.name.replace(/\.(md|markdown|txt)$/i, '') + '».', async () => {
      try { await undo(); await refreshTreeAt(path); toast('Recuperado'); } catch (e) { toast('No se pudo recuperar: ' + e.message); }
    });
  } catch (e) { toast('No se pudo eliminar: ' + (e.message || e.name)); }
}
async function refreshTreeAt(path) {
  const parent = path.split('/').slice(0, -1).join('/');
  const ul = tree.querySelector(`li[data-path="${CSS.escape(parent)}"] > ul`);
  if (ul) await refreshDir(await parentDir(path), ul, parent);
}

// Menú chico junto al puntero (o al dedo)
function openCtxMenu(x, y, items) {
  const m = $('ctxMenu');
  m.innerHTML = '';
  for (const [label, fn, cls] of items) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    if (cls) b.className = cls;
    b.onclick = () => { closeCtxMenu(); fn(); };
    m.append(b);
  }
  m.hidden = false;
  m.style.left = Math.max(8, Math.min(x, innerWidth - m.offsetWidth - 8)) + 'px';
  m.style.top = Math.max(8, Math.min(y, innerHeight - m.offsetHeight - 8)) + 'px';
}
function closeCtxMenu() { $('ctxMenu').hidden = true; }
document.addEventListener('pointerdown', (e) => { if (!e.target.closest('#ctxMenu')) closeCtxMenu(); }, true);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeCtxMenu(); });
function applyMove(text, title) {
  setText(text);
  state.dirty = true;
  setSaveState(state.file ? 'Sin guardar' : 'Sin archivo · Ctrl+S para guardar');
  if (state.file) save();
  // Vuelve a mostrar el capítulo movido
  requestAnimationFrame(() => {
    const h = [...editorRoot().querySelectorAll(':scope > :is(h1, h2, h3, h4, h5, h6)')].find((x) => {
      const c = x.cloneNode(true); c.querySelectorAll('.vditor-ir__marker').forEach((m) => m.remove()); return c.textContent.trim() === title;
    });
    if (h) h.scrollIntoView({ block: 'start' });
  });
}

/* ---------- Tipografía al escribir: « », guion de diálogo y listas ---------- */
// Devuelve [caracteres a borrar antes del cursor, texto a insertar] o null.
// `before` es el texto del bloque (o de la línea, en código fuente) antes del cursor.
function smartTyping(before, ch, isParagraph) {
  if (ch === '<' && before.endsWith('<')) return [1, '«'];
  // ">" solo al principio de la línea es una cita; ">>" ahí sigue siendo cita anidada
  if (ch === '>' && before.endsWith('>') && before.trim() !== '>') return [1, '»'];
  // Dentro de una frase, el tercer guion ya es raya
  if (ch === '-' && before.endsWith('--') && before.length > 2) return [2, '—'];
  // Al principio de la línea "---" sigue siendo salto de página hasta que se escribe otra cosa
  if (ch !== '-' && before === '---') return [3, '—' + ch];
  // "1" y espacio al principio de un párrafo empieza una lista numerada
  if (ch === ' ' && before === '1' && isParagraph) return [0, '. '];
  return null;
}

function onEditorBeforeInput(e) {
  if (e.inputType !== 'insertText' || !e.data || e.data.length !== 1 || e.isComposing) return;
  const sel = getSelection();
  if (!sel.rangeCount || !sel.isCollapsed) return;
  const caret = sel.getRangeAt(0);
  const node = caret.startContainer;
  const block = (node.nodeType === 1 ? node : node.parentElement).closest('p, li, h1, h2, h3, h4, h5, h6, td, th');
  if (!block || !block.closest('pre.vditor-reset')) return;
  const pre = document.createRange();
  pre.setStart(block, 0);
  pre.setEnd(node, caret.startOffset);
  const rule = smartTyping(pre.toString(), e.data, block.tagName === 'P');
  if (!rule) return;
  const [remove, insert] = rule;
  // Solo si lo que hay que borrar está en el mismo nodo de texto
  if (remove && (node.nodeType !== 3 || caret.startOffset < remove)) return;
  e.preventDefault();
  if (remove) {
    const r = document.createRange();
    r.setStart(node, caret.startOffset - remove);
    r.setEnd(node, caret.startOffset);
    sel.removeAllRanges();
    sel.addRange(r);
  }
  document.execCommand('insertText', false, insert);
}

/* ---------- Cambio de escena y sangría a mano ---------- */
// Sangría a mano: un espacio de 1,5 em al principio del párrafo, que se guarda en el texto
const INDENT = '  ';

// Marca los párrafos de cambio de escena para dibujarles el ornamento elegido
function markScenes() {
  const pre = editorRoot();
  if (!pre) return;
  for (const p of pre.querySelectorAll(':scope > p')) {
    const on = p.textContent.trim() === SCENE;
    if (on !== p.hasAttribute('data-scene')) p.toggleAttribute('data-scene', on);
  }
}

function caretBlock() {
  const sel = getSelection();
  if (!sel.rangeCount) return null;
  const node = sel.anchorNode;
  const block = (node.nodeType === 1 ? node : node.parentElement).closest('p');
  return block && block.parentElement && block.parentElement.matches('pre.vditor-reset') ? { sel, block } : null;
}

function onEditorKeydown(e) {
  if (e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
  // *** y Enter: el párrafo pasa a ser un cambio de escena (antes de que el editor lo convierta en salto de página)
  if (e.key === 'Enter' && !e.shiftKey) {
    const c = caretBlock();
    if (!c || c.block.textContent.trim() !== '***') return;
    c.block.textContent = SCENE;
    const r = document.createRange();
    r.selectNodeContents(c.block);
    r.collapse(false);
    c.sel.removeAllRanges();
    c.sel.addRange(r);
  }
  // Tab al principio de un párrafo: sangría a mano
  if (e.key === 'Tab' && !e.shiftKey) {
    const c = caretBlock();
    if (!c || !c.sel.isCollapsed) return;
    const before = document.createRange();
    before.setStart(c.block, 0);
    before.setEnd(c.sel.anchorNode, c.sel.anchorOffset);
    if (before.toString().replace(/​/g, '') !== '') return;
    e.preventDefault();
    e.stopPropagation();
    document.execCommand('insertText', false, INDENT);
  }
}

function onSourceBeforeInput(e) {
  if (e.inputType !== 'insertText' || !e.data || e.data.length !== 1 || e.isComposing) return;
  const ta = e.target;
  if (ta.selectionStart !== ta.selectionEnd) return;
  const pos = ta.selectionStart;
  const before = ta.value.slice(ta.value.lastIndexOf('\n', pos - 1) + 1, pos);
  const rule = smartTyping(before, e.data, true);
  if (!rule) return;
  e.preventDefault();
  ta.setSelectionRange(pos - rule[0], pos);
  document.execCommand('insertText', false, rule[1]);
}

/* ---------- Barra inferior: palabras, páginas y otros datos ---------- */
// Cada dato se puede mostrar u ocultar desde el botón de ajustes de la barra
const STATS = [
  { id: 'chapter', label: 'Capítulo actual', on: true, left: true },
  { id: 'selection', label: 'Palabras seleccionadas', on: true },
  { id: 'session', label: 'Palabras escritas en esta sesión', on: false },
  { id: 'page', label: 'Página', on: true },
  { id: 'words', label: 'Palabras', on: true },
  { id: 'chars', label: 'Caracteres', on: false },
  { id: 'paras', label: 'Párrafos', on: false },
  { id: 'reading', label: 'Tiempo de lectura', on: true },
];
const WORD_RE = /[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu;
const countWords = (s) => (s.match(WORD_RE) || []).length;
const fmt = (n) => n.toLocaleString('es-AR');
const plural = (n, one, many) => fmt(n) + ' ' + (n === 1 ? one : many);
let statsOn = {};

// El texto tal como se lee, sin las marcas de Markdown
function plainText(md) {
  return md
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^[ \t]*(?:(?:#{1,6}|>|[-*+]|\d+[.)])[ \t]+)+/gm, '')
    .replace(/^[ \t]*([-*_])(?:[ \t]*\1){2,}[ \t]*$/gm, '')
    .replace(/[*_~`]/g, '');
}

function readingTime(words) {
  const min = Math.round(words / 230);
  if (min < 1) return words ? 'menos de 1 min de lectura' : '';
  if (min < 60) return min + ' min de lectura';
  return Math.floor(min / 60) + ' h ' + (min % 60 ? (min % 60) + ' min ' : '') + 'de lectura';
}

function setStat(id, text) {
  const el = document.querySelector(`.sb-item[data-stat="${id}"]`);
  if (!el) return;
  el.textContent = text;
  el.hidden = !statsOn[id] || !text;
}

function buildStatusBar() {
  statsOn = Object.fromEntries(STATS.map((s) => [s.id, s.on]));
  Object.assign(statsOn, pref('stats', {}));
  for (const s of STATS) {
    const el = document.createElement('span');
    el.className = 'sb-item';
    el.dataset.stat = s.id;
    el.hidden = true;
    $(s.left ? 'sbLeft' : 'sbRight').append(el);
  }
  const pop = $('statsPop');
  pop.innerHTML = '<h4>Mostrar</h4>' + STATS.map((s) =>
    `<label><input type="checkbox" data-stat="${s.id}"${statsOn[s.id] ? ' checked' : ''}> ${s.label}</label>`).join('');
  pop.addEventListener('change', (e) => {
    statsOn[e.target.dataset.stat] = e.target.checked;
    setPref('stats', statsOn);
    updateCounts(); updatePosition(); updateSelection();
  });
  const btn = $('statsBtn');
  btn.onclick = (e) => { e.stopPropagation(); pop.hidden = !pop.hidden; btn.setAttribute('aria-expanded', !pop.hidden); };
  document.addEventListener('click', (e) => {
    if (!pop.hidden && !e.target.closest('.sb-menu')) { pop.hidden = true; btn.setAttribute('aria-expanded', false); }
  });
}

// Palabras, caracteres y párrafos: se recalculan un rato después de dejar de escribir
function updateCounts() {
  if (!state.editor) return;
  const md = currentText();
  const text = plainText(md);
  const words = countWords(text);
  if (state.baseWords == null) state.baseWords = words;
  const paras = md.split(/\n[ \t]*\n/).filter((b) => b.trim() && !/^[ \t]*(#{1,6}[ \t]|([-*_])(?:[ \t]*\2){2,}[ \t]*$)/.test(b.trim())).length;
  const delta = words - state.baseWords;
  setStat('words', plural(words, 'palabra', 'palabras'));
  setStat('chars', plural([...text.replace(/\s*\n\s*/g, ' ').trim()].length, 'carácter', 'caracteres'));
  setStat('paras', plural(paras, 'párrafo', 'párrafos'));
  setStat('reading', readingTime(words));
  setStat('session', delta ? (delta > 0 ? '+' : '−') + plural(Math.abs(delta), 'palabra', 'palabras') + ' en esta sesión' : '');
}
function scheduleCounts() { clearTimeout(scheduleCounts.timer); scheduleCounts.timer = setTimeout(updateCounts, 400); }

// Página y capítulo que se están leyendo (a un tercio de la altura de la ventana)
function updatePosition() {
  const pre = editorRoot();
  if (!pre || state.source) { setStat('page', ''); setStat('chapter', ''); return; }
  const line = desk.getBoundingClientRect().top + desk.clientHeight / 3;
  const total = pagesEl.children.length;
  if (state.step && total) {
    const n = Math.min(total, Math.max(1, Math.floor((line - pagesEl.getBoundingClientRect().top) / state.step) + 1));
    setStat('page', `Página ${n} de ${total}`);
  } else setStat('page', '');
  let current = null;
  for (const h of pre.querySelectorAll(`:scope > h${document.body.dataset.level || 1}`)) {
    if (h.getBoundingClientRect().top > line) break;
    current = h;
  }
  let title = '';
  if (current) {
    const copy = current.cloneNode(true);
    copy.querySelectorAll('.vditor-ir__marker').forEach((m) => m.remove());
    title = copy.textContent.trim();
  }
  setStat('chapter', title);
}
function schedulePosition() {
  if (schedulePosition.frame) return;
  schedulePosition.frame = requestAnimationFrame(() => { schedulePosition.frame = 0; updatePosition(); });
}

// Último bloque con texto (las notas al final no cuentan como "lo último escrito")
function lastWritten() {
  const pre = editorRoot();
  if (!pre) return null;
  for (let el = pre.lastElementChild; el; el = el.previousElementSibling) {
    if (el.matches('[data-type="footnotes-block"]') || !el.textContent.trim()) continue;
    return el;
  }
  return null;
}

// "Ir al final": deja la última línea escrita en el medio de la pantalla, con el cursor ahí
function goToEnd() {
  const el = lastWritten();
  if (!el) return;
  const bottom = el.getBoundingClientRect().bottom - desk.getBoundingClientRect().top + desk.scrollTop;
  desk.scrollTo({ top: Math.max(0, bottom - desk.clientHeight / 2), behavior: 'smooth' });
  const r = document.createRange();
  r.selectNodeContents(el);
  r.collapse(false);
  const sel = getSelection();
  sel.removeAllRanges();
  sel.addRange(r);
  editorRoot().focus({ preventScroll: true });
}

// El botón se esfuma mientras la última línea escrita está a la vista
function updateToEnd() {
  const el = state.source ? null : lastWritten();
  let near = true;
  if (el) {
    const y = el.getBoundingClientRect().bottom - desk.getBoundingClientRect().top;
    near = y > 0 && y < desk.clientHeight - 40;
  }
  $('toEnd').classList.toggle('gone', near);
}

function updateSelection() {
  let text = '';
  const ta = $('source');
  if (state.source) text = ta.value.slice(ta.selectionStart, ta.selectionEnd);
  else {
    const sel = getSelection();
    const root = editorRoot();
    if (sel.rangeCount && !sel.isCollapsed && root && root.contains(sel.anchorNode)) text = sel.toString();
  }
  const n = text ? countWords(text) : 0;
  setStat('selection', n ? plural(n, 'palabra seleccionada', 'palabras seleccionadas') : '');
}

// Tildes del menú y botones de la barra inferior, según qué barras están a la vista
function syncBars() {
  const side = !shell.classList.contains('no-side');
  const zoom = !$('zoomBar').hidden;
  $('sideItem').classList.toggle('checked', side);
  $('zoomItem').classList.toggle('checked', zoom);
  $('statusItem').classList.toggle('checked', !document.body.classList.contains('no-status'));
  $('sideToggle').setAttribute('aria-pressed', side);
  $('zoomToggle').setAttribute('aria-pressed', zoom);
}

function showTab(which) {
  const files = which === 'files';
  $('tabFiles').setAttribute('aria-selected', files);
  $('tabOutline').setAttribute('aria-selected', !files);
  $('panelFiles').hidden = !files;
  $('panelOutline').hidden = files;
  shell.classList.remove('no-side');
  syncBars();
  setPref('tab', which);
}

/* ---------- Modo concentración ---------- */
function markCurrentBlock() {
  const root = editorRoot();
  if (!root || !shell.classList.contains('focus')) return;
  const sel = getSelection();
  let node = sel.rangeCount ? sel.getRangeAt(0).startContainer : null;
  while (node && node.parentNode !== root) node = node.parentNode;
  root.querySelectorAll('[data-tinta-current]').forEach((el) => { if (el !== node) el.removeAttribute('data-tinta-current'); });
  if (node && node.nodeType === 1) node.setAttribute('data-tinta-current', '');
}
function toggleFocus() {
  const on = shell.classList.toggle('focus');
  if (!on) editorRoot()?.querySelectorAll('[data-tinta-current]').forEach((el) => el.removeAttribute('data-tinta-current'));
  else markCurrentBlock();
  setPref('focus', on);
}

/* ---------- Teléfono: panel con todas las opciones (⋯) ---------- */
// Arma el panel con los mismos botones de los menús Archivo y Visualización
function openSheet() {
  closeMenus();
  const body = $('mSheetBody');
  body.innerHTML = '';
  const hide = new Set(['toggleSidebar', 'toggleZoomBar', 'showFiles', 'showOutline']);
  if (!FS_OK) ['openFolder', 'openOneFile', 'newFolder'].forEach((c) => hide.add(c));
  for (const list of document.querySelectorAll('.menubar .menu-list[role="menu"]')) {
    const sec = document.createElement('section');
    sec.className = 'm-sec';
    sec.innerHTML = '<h3></h3>';
    sec.firstChild.textContent = list.parentElement.querySelector('.menu-btn').textContent;
    for (const el of list.children) {
      if (el.tagName !== 'BUTTON' || hide.has(el.dataset.cmd)) continue;
      const b = document.createElement('button');
      b.type = 'button';
      b.dataset.cmd = el.dataset.cmd;
      b.className = el.className;
      b.textContent = el.childNodes[0].textContent;
      sec.append(b);
    }
    if (sec.children.length > 1) body.append(sec);
  }
  body.insertAdjacentHTML('beforeend', '<p class="m-version"></p>');
  body.lastChild.textContent = $('appVersion').textContent;
  $('mSheet').hidden = false;
}
const closeSheet = () => { $('mSheet').hidden = true; };
$('mMore').onclick = openSheet;
$('mSheet').addEventListener('click', (e) => {
  const b = e.target.closest('[data-cmd]');
  if (b) { closeSheet(); COMMANDS[b.dataset.cmd](); return; }
  if (e.target === $('mSheet')) closeSheet();
});
PHONE.addEventListener('change', () => { closeSheet(); showDocName(); layout(); });

/* ---------- Menús y atajos ---------- */
const COMMANDS = {
  openFolder,
  openOneFile,
  openDrive: openDriveFolder,
  newFile: () => askName('file'),
  newFolder: () => askName('folder'),
  save,
  toggleSidebar: () => { shell.classList.toggle('no-side'); setPref('side', !shell.classList.contains('no-side')); syncBars(); },
  toggleStatus: () => { const off = document.body.classList.toggle('no-status'); setPref('status', !off); syncBars(); },
  toggleSource,
  exportPdf,
  showVersions: openVersions,
  toggleAuto: () => { setPref('autoAccent', !autoOn()); $('autoItem').classList.toggle('checked', autoOn()); toast(autoOn() ? 'Tildes automáticas activadas' : 'Tildes automáticas desactivadas'); },
  toggleSpell: () => { setPref('spell', !pref('spell', true)); applySpell(); toast(pref('spell', true) ? 'Corrector ortográfico activado' : 'Corrector ortográfico desactivado'); },
  toggleZoomBar: () => { const z = $('zoomBar'); z.hidden = !z.hidden; setPref('zoomBar', !z.hidden); syncBars(); },
  showFiles: () => showTab('files'),
  showOutline: () => showTab('outline'),
  focusMode: toggleFocus,
  toggleStyle,
};

document.querySelectorAll('[data-cmd]').forEach((b) => b.addEventListener('click', () => {
  closeMenus();
  COMMANDS[b.dataset.cmd]();
}));

function closeMenus() { document.querySelectorAll('.menu.open').forEach((m) => m.classList.remove('open')); }
document.querySelectorAll('.menu-btn').forEach((btn) => {
  const menu = btn.parentElement;
  btn.addEventListener('click', (e) => { e.stopPropagation(); const was = menu.classList.contains('open'); closeMenus(); menu.classList.toggle('open', !was); });
  btn.addEventListener('mouseenter', () => { if (document.querySelector('.menu.open') && !menu.classList.contains('open')) { closeMenus(); menu.classList.add('open'); } });
});
document.addEventListener('click', (e) => { if (!e.target.closest('.menu')) closeMenus(); });

window.addEventListener('keydown', (e) => {
  const mod = e.ctrlKey || e.metaKey;
  const k = e.key.toLowerCase();
  if (e.key === 'Escape') { closeMenus(); if (!$('versions').hidden) { e.preventDefault(); closeVersions(); return; } }
  if (mod && !e.shiftKey && k === 's') { e.preventDefault(); save(); }
  else if (mod && !e.shiftKey && k === 'n') { e.preventDefault(); askName('file'); }
  else if (mod && !e.shiftKey && k === 'o') { e.preventDefault(); openOneFile(); }
  else if (mod && e.shiftKey && k === 'l') { e.preventDefault(); COMMANDS.toggleSidebar(); }
  else if (e.key === 'F8') { e.preventDefault(); toggleFocus(); }
  else if (mod && !e.shiftKey && e.key === '/') { e.preventDefault(); toggleSource(); }
  else if (mod && !e.shiftKey && k === 'p') { e.preventDefault(); exportPdf(); }
}, true);

$('tabFiles').onclick = () => showTab('files');
$('vMode').onclick = (e) => {
  const b = e.target.closest('[data-mode]');
  if (!b || b.dataset.mode === vstate.mode) return;
  if (vstate.sideDirty && !confirm('Tenés cambios sin guardar en tu texto. ¿Descartarlos?')) return;
  vstate.sideDirty = false;
  vstate.mode = b.dataset.mode;
  showVersion();
};
$('vSave').onclick = saveSide;
$('vPrev').onclick = () => goToChange(-1);
$('vNext').onclick = () => goToChange(1);
$('vDays').onclick = (e) => {
  const b = e.target.closest('[data-days]');
  if (!b) return;
  setSyncedPref('versionDays', { days: +b.dataset.days, t: Date.now() });
  [...$('vDays').children].forEach((x) => x.setAttribute('aria-pressed', x === b));
  versions.pruned.clear();
  pruneAllVersions();
};
$('vRestore').onclick = restoreVersion;
$('vUndo').onclick = () => { vstate.text = vstate.orig; vstate.edited = false; showVersion(); };
$('vCopy').onclick = () => navigator.clipboard.writeText(vstate.text).then(() => toast('Texto de la versión copiado'), () => toast('No se pudo copiar'));
$('versions').addEventListener('click', (e) => { if (e.target === $('versions') || e.target.closest('[data-close]')) closeVersions(); });
$('tabOutline').onclick = () => showTab('outline');
$('openFolderBtn').onclick = openFolder;
$('openDriveBtn').onclick = openDriveFolder;
$('driveReconnect').onclick = () => driveSignIn().then(() => { if (state.dirty) save(); }).catch((e) => toast(e.message));
// La conexión con Drive dura una hora: si falta poco, se renueva con el próximo clic
// Se renueva con un clic (no mientras escribís, para no sacarte el cursor): cuando faltan menos de
// 10 minutos, o si ya venció. Con el dedo vale el toque entero (el navegador solo deja abrir la
// ventanita de Google al soltar).
document.addEventListener('click', () => {
  if (!state.root || !state.root.drive || drive.signingIn) return;
  if (!drive.token || drive.expires - Date.now() < 10 * 60000) driveSignIn().then(() => { if (state.dirty) save(); }).catch(() => {});
}, true);
$('openFileBtn').onclick = openOneFile;
document.addEventListener('selectionchange', () => {
  markCurrentBlock();
  updateSelection();
  // Al salir de una palabra, se revisa (la que tenía el cursor no estaba marcada)
  if (spell.ranges && spellOn()) { clearTimeout(spell.paintTimer); spell.paintTimer = setTimeout(paintSpell, 500); }
});
$('editor').addEventListener('contextmenu', (e) => {
  const r = spellRangeAt(e.clientX, e.clientY);
  if (!r) return;
  e.preventDefault();
  openSpellMenu(r, e.clientX, e.clientY);
});
document.addEventListener('mousedown', (e) => { if (!e.target.closest('#spellMenu')) closeSpellMenu(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeSpellMenu(); });
desk.addEventListener('scroll', closeSpellMenu, { passive: true });
$('source').addEventListener('select', updateSelection);
$('source').addEventListener('keyup', updateSelection);
$('source').addEventListener('mouseup', updateSelection);
desk.addEventListener('scroll', () => { schedulePosition(); updateToEnd(); }, { passive: true });
$('toEnd').onclick = goToEnd;
document.addEventListener('visibilitychange', () => {
  if (document.hidden && state.dirty && state.file) save();
  // Al volver a la app, traer lo que haya cambiado en la otra computadora
  if (!document.hidden) syncNow();
});
window.addEventListener('beforeunload', (e) => {
  if (state.dirty2) { save2(); e.preventDefault(); }
  if (state.dirty) { save(); e.preventDefault(); }
});

/* ---------- Arranque ---------- */
(async function start() {
  if (pref('side', true) === false) shell.classList.add('no-side');
  if (pref('focus', false)) shell.classList.add('focus');
  if (pref('tab', 'files') === 'outline') showTab('outline');
  setSaveState('');
  style = { ...STYLE_DEFAULTS, ...pref('style', {}) };
  state.zoom = pref('zoom', 1);
  $('zoomRange').addEventListener('input', (e) => setZoom(e.target.value / 100));
  $('zoomMinus').onclick = () => setZoom(state.zoom - 0.1);
  $('zoomPlus').onclick = () => setZoom(state.zoom + 0.1);
  $('zoomOut').onclick = () => setZoom(1);
  $('zoomBar').hidden = pref('zoomBar', true) === false;
  if (pref('status', true) === false) document.body.classList.add('no-status');
  buildStatusBar();
  syncBars();
  document.body.dataset.source = 'no';
  $('source').addEventListener('input', () => { fitSource(); onInput(); });
  $('source').addEventListener('beforeinput', onSourceBeforeInput);
  $('editor').addEventListener('beforeinput', onEditorBeforeInput, true);
  $('editor').addEventListener('input', noteFinishedWord, true);
  $('autoItem').classList.toggle('checked', autoOn());
  // Al escribir, Chrome a veces corre la vista aunque el cursor ya se veía (pasa con el texto
  // repartido en páginas y las notas al pie). Si el cursor se veía donde estaba la vista, vuelve ahí.
  // Rueda, clic o teclas de desplazamiento son movimientos tuyos y no se tocan.
  // Si venís escribiendo seguido (o con una tecla apretada), se conserva la posición buena anterior:
  // la letra nueva puede llegar antes de que se corrija el salto de la anterior.
  $('editor').addEventListener('beforeinput', () => {
    const now = performance.now();
    const t = state.typed;
    state.typed = { at: now, top: t && now - t.at < 1500 ? t.top : desk.scrollTop };
  }, true);
  const userScroll = () => { state.typed = null; };
  ['wheel', 'mousedown', 'touchstart'].forEach((ev) => document.addEventListener(ev, userScroll, { capture: true, passive: true }));
  document.addEventListener('keydown', (e) => { if (/^(Page|Home|End|Arrow)/.test(e.key)) userScroll(); }, true);
  desk.addEventListener('scroll', () => {
    const t = state.typed;
    if (!t || performance.now() - t.at > 1500 || desk.scrollTop === t.top) return;
    const sel = getSelection();
    const root = editorRoot();
    if (!sel.rangeCount || !root || !root.contains(sel.anchorNode)) return;
    const c = sel.getRangeAt(0).getBoundingClientRect();
    const d = desk.getBoundingClientRect();
    const shift = desk.scrollTop - t.top;
    if (c.height && c.top + shift >= d.top + 8 && c.bottom + shift <= d.bottom - 8) desk.scrollTop = t.top;
    else t.top = desk.scrollTop;
  });
  $('editor').addEventListener('keydown', onEditorKeydown, true);
  $('editor2').addEventListener('keydown', onEditorKeydown, true);
  $('editor2').addEventListener('beforeinput', onEditorBeforeInput, true);
  $('editor').addEventListener('focusin', () => { state.pane = 'a'; markPane(); });
  $('book2').addEventListener('focusin', () => { state.pane = 'b'; markPane(); });
  $('book2').addEventListener('pointerdown', () => { state.pane = 'b'; markPane(); });
  $('book').addEventListener('pointerdown', () => { state.pane = 'a'; markPane(); });
  $('dualBtn').onclick = () => setDual(!state.dual);
  $('dualClose').onclick = () => setDual(false);
  $('source').addEventListener('keydown', (e) => {
    const ta = e.target;
    const lineStart = ta.value.lastIndexOf('\n', ta.selectionStart - 1) + 1;
    const line = ta.value.slice(lineStart, ta.selectionStart);
    if (e.key === 'Enter' && !e.shiftKey && line.trim() === '***' && ta.value[ta.selectionStart] !== '*') {
      ta.setSelectionRange(lineStart, ta.selectionStart);
      document.execCommand('insertText', false, SCENE);
      return;
    }
    if (e.key !== 'Tab') return;
    e.preventDefault();
    // Al principio de una línea, la misma sangría que en el libro (un tabulador ahí sería un bloque de código)
    document.execCommand('insertText', false, line === '' ? INDENT : '\t');
  });
  $('zoomRange').value = Math.round(state.zoom * 100);
  $('zoomOut').textContent = $('zoomLabel').textContent = Math.round(state.zoom * 100) + ' %';
  buildDrawer();
  applyStyle();
  await initEditor();
  applySpell();
  layout();
  updateCounts();
  new ResizeObserver(() => paginate()).observe(editorRoot());
  // En cada tecla el editor reemplaza el párrafo por uno nuevo, sin el ajuste que le hacía lugar
  // a las notas al pie. Se lo pasa al nuevo antes de dibujar: si no, el párrafo vuelve a la página
  // anterior y la vista salta con él.
  new MutationObserver((records) => {
    for (const m of records) {
      const added = [...m.addedNodes].filter((n) => n.nodeType === 1 && !n.hasAttribute('data-fn-fit'));
      for (const old of m.removedNodes) {
        if (old.nodeType !== 1 || !old.hasAttribute('data-fn-fit')) continue;
        const i = added.findIndex((n) => n.tagName === old.tagName);
        if (i < 0) continue;
        const nu = added.splice(i, 1)[0];
        nu.setAttribute('style', old.getAttribute('style') || '');
        nu.setAttribute('data-fn-fit', '');
      }
    }
  }).observe(editorRoot(), { childList: true });
  // El ancho del escritorio cambia al mostrar u ocultar la barra lateral o al cambiar la ventana
  // Se compara con el ancho que usó el último acomodo (no con la última medida): si se acomodó con
  // el escritorio oculto, al volver a verse se acomoda de nuevo
  new ResizeObserver(() => { if (desk.clientWidth && desk.clientWidth !== state.laidW) layout(); }).observe(desk);
  document.fonts.addEventListener('loadingdone', paginate);
  await restoreRoot().catch((e) => console.warn(e));
  if (pref('dual', false) && !PHONE.matches) setDual(true).catch((e) => console.warn(e));
  // Si se usa Drive, se deja lista la conexión con Google (así la ventanita abre enseguida al tocar)
  if ((!FS_OK || pref('rootKind', 'local') === 'drive') && navigator.onLine) loadGoogleScript().catch(() => {});
  ['openDriveBtn', 'reopenBtn'].forEach((id) => $(id).addEventListener('pointerenter', () => loadGoogleScript().catch(() => {}), { once: true }));

  // Abrir un .md con doble clic cuando la app está instalada
  if ('launchQueue' in window) {
    launchQueue.setConsumer(async (params) => {
      const h = params.files && params.files[0];
      if (h) await openFile(h, h.name, true);
    });
  }
  watchUpdates();
})();

/* ---------- Actualizaciones ---------- */
// Busca una versión nueva al abrir la app y cada vez que vuelve a primer plano.
// Cuando llega, avisa con una barra; al aceptar, guarda y recarga.
function watchUpdates() {
  if (!('serviceWorker' in navigator)) return;
  const hadController = !!navigator.serviceWorker.controller;
  // La versión visible en Ayuda sale del nombre de la caché que arma sw.js
  const showVersion = () => caches.keys().then((keys) => {
    const v = keys.map((k) => k.match(/^capital-v(\d+)$/)).filter(Boolean).map((m) => +m[1]).sort((a, b) => b - a)[0];
    if (v) $('appVersion').textContent = 'Versión ' + v;
  }).catch(() => {});
  showVersion();
  navigator.serviceWorker.addEventListener('controllerchange', showVersion);
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then((reg) => {
    const check = () => reg.update().catch(() => {});
    document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
    setInterval(check, 30 * 60 * 1000);
  }).catch(() => {});
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (hadController) $('updateBar').hidden = false;
  });
  $('updateBtn').onclick = async () => {
    if (state.dirty && state.file) await save();
    location.reload();
  };
}
