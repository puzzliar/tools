import * as pdfjs from '../vendor/pdfjs/pdf.min.mjs';

const E = window.AiViewer;
const VENDOR = new URL('../vendor/pdfjs/', import.meta.url).href;
pdfjs.GlobalWorkerOptions.workerSrc = VENDOR + 'pdf.worker.min.mjs';

const $ = (id) => document.getElementById(id);
const stage = $('stage');
const canvas = $('view');

let loadingTask = null; // 開いているファイル（PDF.js の読み込みタスク）
let doc = null;
let page = null;
let pageSize = null; // {width, height}（pt）
let config = null; // レイヤーの表示状態
let layers = [];
let view = null; // いま表示したい位置 {scale, x, y}
let drawn = null; // canvas に描かれている位置
let openSeq = 0;
let pageSeq = 0;
let renderTask = null;
let renderSeq = 0;
let renderTimer = 0;

/* ---------- 表示の部品 ---------- */

function setBusy(text) {
  $('busy').hidden = !text;
  if (text) $('busy').textContent = text;
}

function showMessage(text) {
  $('message').hidden = !text;
  $('message').textContent = text || '';
}

const stageSize = () => ({ width: stage.clientWidth, height: stage.clientHeight });

/* ---------- ファイルを開く ---------- */

async function closeFile() {
  clearTimeout(renderTimer);
  renderSeq++;
  pageSeq++;
  renderTask?.cancel();
  const old = loadingTask;
  loadingTask = doc = page = pageSize = config = view = drawn = renderTask = null;
  layers = [];
  canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height);
  stage.classList.remove('ready');
  $('panel').hidden = $('controls').hidden = true;
  $('fileName').textContent = '';
  showMessage('');
  await old?.destroy();
}

async function openFile(file) {
  const seq = ++openSeq;
  const stale = () => seq !== openSeq;
  $('empty').hidden = true;
  setBusy('読み込み中…');
  try {
    await closeFile();
    if (stale()) return;
    $('fileName').textContent = file.name;
    const data = new Uint8Array(await file.arrayBuffer());
    if (stale()) return;

    const format = E.detectFormat(data);
    if (format === 'postscript') {
      showMessage('この形式は表示できません。\n\nPostScript 形式（EPS、または Illustrator 8 以前の .ai）のファイルです。Illustrator で開き、「PDF互換ファイルを作成」をオンにして保存し直すと表示できます。');
      return;
    }
    if (format === 'unknown') {
      showMessage('Illustrator の .ai ファイルとして読み取れませんでした。\nファイルの種類を確認してください。');
      return;
    }

    const task = pdfjs.getDocument({
      data,
      cMapUrl: VENDOR + 'cmaps/',
      standardFontDataUrl: VENDOR + 'standard_fonts/',
      wasmUrl: VENDOR + 'wasm/',
      iccUrl: VENDOR + 'iccs/',
    });
    loadingTask = task;
    const opened = await task.promise;
    if (stale()) return;
    const optional = await opened.getOptionalContentConfig();
    if (stale()) return;
    doc = opened;
    config = optional;
    const initial = new Map([...config].map(([id, g]) => [id, { name: g.name, visible: g.visible }]));
    const updateLayers = (usedIds) => {
      layers = E.buildLayers(config.getOrder(), (id) => initial.get(id), usedIds);
      renderLayerList();
    };
    updateLayers();
    $('panel').hidden = $('controls').hidden = false;
    stage.classList.add('ready');
    await showPage(1);
    if (!stale()) await warnIfPlaceholder(stale);
    if (!stale() && config.getOrder()?.some((item) => item?.name === null)) {
      const used = await findUsedLayers(opened);
      if (!stale()) updateLayers(used);
    }
  } catch (err) {
    if (stale()) return;
    console.error(err);
    showMessage(err?.name === 'PasswordException'
      ? 'パスワードで保護されたファイルは表示できません。'
      : 'ファイルを開けませんでした。壊れているか、対応していない形式の可能性があります。');
  } finally {
    if (!stale() && !renderTask) setBusy('');
  }
}

async function warnIfPlaceholder(stale) {
  if (!page) return;
  const content = await page.getTextContent();
  if (stale()) return;
  if (E.isPlaceholderText(content.items.map((i) => i.str || '').join(' '))) {
    showMessage('このファイルの絵柄は表示できません。\n\n「PDF互換ファイルを作成」をオフにして保存されています。Illustrator で開き、オンにして保存し直してください。');
  }
}

/** 絵の中で実際に使われているレイヤーの ID を集める */
async function findUsedLayers(pdf) {
  const used = new Set();
  for (let n = 1; n <= pdf.numPages; n++) {
    const { fnArray, argsArray } = await (await pdf.getPage(n)).getOperatorList();
    fnArray.forEach((fn, i) => {
      if (fn !== pdfjs.OPS.beginMarkedContentProps || argsArray[i][0] !== 'OC') return;
      const props = argsArray[i][1];
      for (const id of [props?.id, ...(props?.ids || [])]) if (id) used.add(id);
    });
  }
  return used;
}

async function showPage(number) {
  const seq = ++pageSeq;
  const next = await doc.getPage(number);
  if (seq !== pageSeq) return;
  page = next;
  const vp = page.getViewport({ scale: 1 });
  pageSize = { width: vp.width, height: vp.height };
  $('pageLabel').textContent = `アートボード ${number} / ${doc.numPages}`;
  $('sizeLabel').textContent = `${E.ptToMm(vp.width)} × ${E.ptToMm(vp.height)} mm`;
  $('prevPage').disabled = number <= 1;
  $('nextPage').disabled = number >= doc.numPages;
  showMessage('');
  drawn = null;
  fit();
}

/* ---------- 描画 ---------- */

// 画面に見えている範囲だけを、そのときの倍率で描く（拡大しても粗くならず、メモリも増えない）
async function render() {
  clearTimeout(renderTimer);
  if (!page) return;
  const seq = ++renderSeq;
  const previous = renderTask;
  if (previous) {
    previous.cancel();
    await previous.promise.catch(() => {});
    if (seq !== renderSeq || !page) return;
  }
  const { width, height } = stageSize();
  if (!width || !height) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  const target = { ...view };
  const size = { ...pageSize };

  const buffer = document.createElement('canvas');
  buffer.width = Math.round(width * dpr);
  buffer.height = Math.round(height * dpr);
  const task = page.render({
    canvas: buffer,
    viewport: page.getViewport({
      scale: target.scale * dpr,
      offsetX: target.x * dpr,
      offsetY: target.y * dpr,
    }),
    background: '#ffffff',
    optionalContentConfigPromise: Promise.resolve(config),
  });
  renderTask = task;
  const busyTimer = setTimeout(() => setBusy('描画中…'), 250);
  try {
    await task.promise;
    if (seq !== renderSeq) return;
    canvas.width = buffer.width;
    canvas.height = buffer.height;
    const ctx = canvas.getContext('2d');
    ctx.beginPath();
    ctx.rect(target.x * dpr, target.y * dpr, size.width * target.scale * dpr, size.height * target.scale * dpr);
    ctx.clip();
    ctx.drawImage(buffer, 0, 0);
    drawn = target;
    placeCanvas();
  } catch (err) {
    if (err?.name !== 'RenderingCancelledException') {
      console.error(err);
      if (seq === renderSeq) showMessage('このアートボードを描画できませんでした。');
    }
  } finally {
    clearTimeout(busyTimer);
    buffer.width = buffer.height = 0;
    if (renderTask === task) {
      renderTask = null;
      setBusy('');
    }
  }
}

// 操作中は描画済みの画像を動かしておき、止まったら描き直す
function placeCanvas() {
  if (!drawn || !view) {
    canvas.style.transform = '';
    return;
  }
  const k = view.scale / drawn.scale;
  canvas.style.transform = `translate(${view.x - drawn.x * k}px, ${view.y - drawn.y * k}px) scale(${k})`;
}

function setView(next, delay = 120) {
  if (!page) return;
  view = E.keepInView(next, pageSize, stageSize());
  $('zoomLabel').textContent = Math.round((view.scale / E.CSS_PER_PT) * 100) + '%';
  placeCanvas();
  clearTimeout(renderTimer);
  renderTimer = setTimeout(render, delay);
}

function fit() {
  if (page) setView(E.fitView(pageSize, stageSize()), 0);
}

function zoomCenter(factor) {
  const { width, height } = stageSize();
  if (page) setView(E.zoomAt(view, factor, width / 2, height / 2));
}

/* ---------- レイヤー ---------- */

function renderLayerList() {
  const toggles = layers.filter((l) => l.id);
  $('layerActions').hidden = !toggles.length;
  $('layerNote').textContent = toggles.length
    ? ''
    : 'このファイルにはレイヤー情報が入っていないため、表示/非表示の切り替えはできません。';
  $('layers').replaceChildren(...layers.map((layer) => {
    const li = document.createElement('li');
    const row = document.createElement(layer.id ? 'label' : 'div');
    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = layer.name;
    row.style.setProperty('--depth', layer.depth);
    if (layer.id) {
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.addEventListener('change', () => applyLayers((l) => (l === layer ? box.checked : isVisible(l))));
      layer.sync = () => {
        box.checked = isVisible(layer);
        row.classList.toggle('off', !box.checked);
      };
      row.append(box);
      layer.sync();
    } else {
      row.className = 'heading';
    }
    row.append(name);
    li.append(row);
    return li;
  }));
}

const isVisible = (layer) => config.getGroup(layer.id).visible;

function applyLayers(want) {
  if (!config) return;
  const toggles = layers.filter((l) => l.id);
  const states = toggles.map(want);
  toggles.forEach((l, i) => {
    config.setVisibility(l.id, states[i], false);
    l.sync();
  });
  render();
}

/* ---------- 操作 ---------- */

$('openBtn').addEventListener('click', () => $('fileInput').click());
$('fileInput').addEventListener('change', (e) => {
  const file = e.target.files[0];
  e.target.value = ''; // 同じファイルを選び直せるようにする
  if (file) openFile(file);
});
$('showAll').addEventListener('click', () => applyLayers(() => true));
$('hideAll').addEventListener('click', () => applyLayers(() => false));
$('resetLayers').addEventListener('click', () => applyLayers((l) => l.visible));
$('prevPage').addEventListener('click', () => showPage(page.pageNumber - 1));
$('nextPage').addEventListener('click', () => showPage(page.pageNumber + 1));
$('zoomIn').addEventListener('click', () => zoomCenter(1.4));
$('zoomOut').addEventListener('click', () => zoomCenter(1 / 1.4));
$('fit').addEventListener('click', fit);

const hasFiles = (e) => e.dataTransfer?.types.includes('Files');
window.addEventListener('dragover', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  stage.classList.add('dropping');
});
window.addEventListener('dragleave', (e) => {
  if (!e.relatedTarget) stage.classList.remove('dropping');
});
window.addEventListener('drop', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  stage.classList.remove('dropping');
  if (e.dataTransfer.files[0]) openFile(e.dataTransfer.files[0]);
});

stage.addEventListener('wheel', (e) => {
  if (!page) return;
  e.preventDefault();
  const r = stage.getBoundingClientRect();
  const delta = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
  // トラックパッドのピンチは ctrlKey 付きの小さな値で届く
  const factor = Math.exp(-Math.max(-120, Math.min(120, delta)) * (e.ctrlKey ? 0.01 : 0.002));
  setView(E.zoomAt(view, factor, e.clientX - r.left, e.clientY - r.top));
}, { passive: false });

// ドラッグで移動、2本指で拡大縮小
const pointers = new Map();
function gesture() {
  const r = stage.getBoundingClientRect();
  const [a, b = a] = [...pointers.values()];
  return {
    x: (a.x + b.x) / 2 - r.left,
    y: (a.y + b.y) / 2 - r.top,
    distance: Math.hypot(a.x - b.x, a.y - b.y),
  };
}
stage.addEventListener('pointerdown', (e) => {
  if (!page || e.button !== 0 || pointers.size >= 2) return;
  stage.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  stage.classList.add('dragging');
});
stage.addEventListener('pointermove', (e) => {
  if (!page || !pointers.has(e.pointerId)) return;
  const before = gesture();
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  const after = gesture();
  const factor = before.distance && after.distance ? after.distance / before.distance : 1;
  const zoomed = E.zoomAt(view, factor, before.x, before.y);
  setView({ scale: zoomed.scale, x: zoomed.x + after.x - before.x, y: zoomed.y + after.y - before.y });
});
for (const type of ['pointerup', 'pointercancel']) {
  stage.addEventListener(type, (e) => {
    pointers.delete(e.pointerId);
    if (!pointers.size) stage.classList.remove('dragging');
  });
}

new ResizeObserver(() => {
  drawn = null;
  fit();
}).observe(stage);
