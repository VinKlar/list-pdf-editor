import * as pdfjsLib from "./vendor/pdfjs/pdf.min.mjs";
import { PDFDocument, rgb } from "./vendor/pdf-lib/pdf-lib.esm.js";

pdfjsLib.GlobalWorkerOptions.workerSrc = "./vendor/pdfjs/pdf.worker.min.mjs";

const clientId = crypto.randomUUID();
const heartbeatUrl = `/__heartbeat?id=${encodeURIComponent(clientId)}`;
const disconnectUrl = `/__disconnect?id=${encodeURIComponent(clientId)}`;
const heartbeat = () => fetch(heartbeatUrl, { method: "POST", cache: "no-store" }).catch(() => {});
heartbeat();
const heartbeatTimer = setInterval(heartbeat, 3000);
window.addEventListener("pagehide", () => { clearInterval(heartbeatTimer); navigator.sendBeacon(disconnectUrl); });

const $ = (selector) => document.querySelector(selector);
const state = {
  sources: new Map(), pages: [], page: 1, scale: 1, tool: "select", drawMode: "freehand", drawing: null, moving: null, transforming: null, selectedEdit: null, sourceCounter: 0,
  selected: new Set(), anchor: 0, dragging: false, thumbnailGeneration: 0, pageRenderId: 0,
  textCache: new Map(), search: { query: "", results: [], index: -1, token: 0 },
  ocr: { worker: null, running: false, cancelled: false, selectingArea: false, areaStart: null, area: null, areaPageId: null },
};

const ui = {
  fileInput: $("#fileInput"), appendInput: $("#appendInput"), appendLabel: $("#appendLabel"), fileName: $("#fileName"), save: $("#saveButton"), pageCount: $("#pageCount"),
  thumbnails: $("#thumbnails"), empty: $("#emptyState"), pageWrap: $("#pageWrap"), pdfCanvas: $("#pdfCanvas"),
  editCanvas: $("#editCanvas"), nav: $("#pageNavigation"), pageInput: $("#pageInput"), total: $("#totalPages"),
  prev: $("#prevPage"), next: $("#nextPage"), zoomIn: $("#zoomIn"), zoomOut: $("#zoomOut"),
  zoomLabel: $("#zoomLabel"), color: $("#colorInput"), fillColor: $("#fillColorInput"), size: $("#sizeInput"), sizeOutput: $("#sizeOutput"), fillOpacity: $("#fillOpacityInput"), fillOpacityOutput: $("#fillOpacityOutput"), drawToolbar: $("#drawToolbar"), undo: $("#undoButton"), deletePage: $("#deletePage"), toast: $("#toast"),
  textLayer: $("#textLayer"), searchBox: $("#searchBox"), searchInput: $("#searchInput"), searchStatus: $("#searchStatus"), searchPrev: $("#searchPrev"), searchNext: $("#searchNext"),
  ocrButton: $("#ocrButton"), ocrToolbar: $("#ocrToolbar"), ocrRangeBox: $("#ocrRangeBox"), ocrRange: $("#ocrRange"), ocrRangeStart: $("#ocrRangeStart"), ocrCancel: $("#ocrCancel"), ocrProgress: $("#ocrProgress"), ocrProgressText: $("#ocrProgressText"), ocrProgressPercent: $("#ocrProgressPercent"), ocrProgressBar: $("#ocrProgressBar"), ocrSelection: $("#ocrSelection"), ocrRegions: $("#ocrRegions"),
};

function toast(message) {
  ui.toast.textContent = message; ui.toast.classList.add("visible");
  clearTimeout(toast.timer); toast.timer = setTimeout(() => ui.toast.classList.remove("visible"), 2400);
}

function pageEdits(page = state.page) {
  return state.pages[page - 1]?.edits ?? [];
}

async function loadPdf(file, append = false) {
  try {
    const activeId = state.pages[state.page - 1]?.id; const savedScroll = ui.thumbnails.scrollTop;
    const bytes = new Uint8Array(await file.arrayBuffer());
    const pdf = await pdfjsLib.getDocument({ data: bytes.slice() }).promise;
    if (!append) {
      state.sources.clear(); state.pages = []; state.sourceCounter = 0; state.page = 1; state.scale = 1; state.selected.clear(); state.anchor = 0;
      ++state.thumbnailGeneration; ui.thumbnails.innerHTML = ""; state.textCache.clear(); clearSearch();
    }
    const sourceId = `source-${++state.sourceCounter}`;
    state.sources.set(sourceId, { bytes, pdf, name: file.name });
    const newPages = [];
    for (let i = 0; i < pdf.numPages; i++) {
      const pageInfo = { id: `${sourceId}-${i}-${crypto.randomUUID()}`, sourceId, pageIndex: i, edits: [] };
      state.pages.push(pageInfo); newPages.push(pageInfo);
    }
    if (!append) ui.fileName.textContent = file.name;
    else ui.fileName.textContent = `${ui.fileName.textContent.replace(/ \(\d+ файлов\)$/, "")} (${state.sources.size} файлов)`;
    ui.pageCount.textContent = state.pages.length; ui.total.textContent = state.pages.length;
    ui.pageInput.max = state.pages.length; ui.empty.hidden = true; ui.pageWrap.hidden = false; ui.nav.hidden = false;
    ui.save.disabled = ui.zoomIn.disabled = ui.zoomOut.disabled = false; ui.appendLabel.hidden = false;
    ui.ocrButton.disabled = false;
    ui.searchBox.hidden = false;
    if (!append) { state.page = 1; state.selected = new Set([state.pages[0].id]); state.anchor = 0; }
    else if (activeId) { const activeIndex = state.pages.findIndex(page => page.id === activeId); state.page = activeIndex + 1; }
    await renderPage(); await renderThumbnailBatch(newPages, state.thumbnailGeneration);
    if (append) { ui.thumbnails.scrollTop = savedScroll; syncThumbnailSelection(false); }
    updateControls(); toast(append ? `Добавлено страниц: ${pdf.numPages}` : "PDF открыт");
  } catch (error) { console.error(error); toast("Не удалось открыть этот PDF"); }
}

async function renderPage() {
  const renderId = ++state.pageRenderId;
  const pageInfo = state.pages[state.page - 1]; if (!pageInfo) return;
  const page = await state.sources.get(pageInfo.sourceId).pdf.getPage(pageInfo.pageIndex + 1);
  if (renderId !== state.pageRenderId) return;
  const base = page.getViewport({ scale: 1 });
  const available = Math.max(300, $("#stage").clientWidth - 110);
  const fitScale = Math.min(1.55, available / base.width);
  const viewport = page.getViewport({ scale: fitScale * state.scale });
  const dpr = window.devicePixelRatio || 1;
  const buffer = document.createElement("canvas"); const bufferCtx = buffer.getContext("2d");
  buffer.width = Math.floor(viewport.width * dpr); buffer.height = Math.floor(viewport.height * dpr);
  await page.render({ canvasContext: bufferCtx, viewport, transform: dpr === 1 ? null : [dpr, 0, 0, dpr, 0, 0] }).promise;
  if (renderId !== state.pageRenderId) return;
  ui.pdfCanvas.width = buffer.width; ui.pdfCanvas.height = buffer.height;
  ui.pdfCanvas.style.width = `${viewport.width}px`; ui.pdfCanvas.style.height = `${viewport.height}px`;
  ui.pdfCanvas.getContext("2d").drawImage(buffer, 0, 0);
  ui.editCanvas.width = buffer.width; ui.editCanvas.height = buffer.height;
  ui.editCanvas.style.width = `${viewport.width}px`; ui.editCanvas.style.height = `${viewport.height}px`;
  await renderTextLayer(pageInfo, page, viewport, renderId);
  if (renderId !== state.pageRenderId) return;
  redrawEdits(); renderOcrRegions(pageInfo); syncOcrSelection(); updateControls();
}

async function getPageText(pageInfo, pdfPage = null) {
  if (state.textCache.has(pageInfo.id)) return state.textCache.get(pageInfo.id);
  const page = pdfPage ?? await state.sources.get(pageInfo.sourceId).pdf.getPage(pageInfo.pageIndex + 1);
  const content = await page.getTextContent();
  const nativeText = content.items.map(item => item.str).join(" ").trim();
  const ocrText = pageInfo.ocr?.map(word => word.text).join(" ") ?? "";
  const cached = { content, text: (nativeText || ocrText).toLocaleLowerCase("ru"), hasNativeText: Boolean(nativeText) };
  state.textCache.set(pageInfo.id, cached); return cached;
}

async function renderTextLayer(pageInfo, page, viewport, renderId) {
  const cached = await getPageText(pageInfo, page); if (renderId !== state.pageRenderId) return;
  ui.textLayer.replaceChildren(); ui.textLayer.style.width = `${viewport.width}px`; ui.textLayer.style.height = `${viewport.height}px`;
  const fragment = document.createDocumentFragment(); const query = state.search.query;
  if (!cached.hasNativeText && pageInfo.ocr?.length) {
    for (const item of pageInfo.ocr) {
      const span = document.createElement("span"); span.className = "ocr-word"; span.textContent = `${item.text} `;
      span.style.left = `${item.x * viewport.width}px`; span.style.top = `${item.y * viewport.height}px`;
      const fontHeight = item.fontHeight || item.height;
      span.style.height = `${item.height * viewport.height}px`; span.style.fontSize = `${Math.max(6, fontHeight * viewport.height * .82)}px`;
      if (query && item.text.toLocaleLowerCase("ru").includes(query)) span.classList.add("search-hit");
      fragment.appendChild(span);
    }
    ui.textLayer.appendChild(fragment);
    return;
  }
  for (const item of cached.content.items) {
    if (!item.str) continue; const tx = pdfjsLib.Util.transform(viewport.transform, item.transform);
    const fontHeight = Math.hypot(tx[2], tx[3]); const angle = Math.atan2(tx[1], tx[0]);
    const span = document.createElement("span"); span.textContent = `${item.str} `;
    span.style.left = `${tx[4]}px`; span.style.top = `${tx[5] - fontHeight}px`; span.style.fontSize = `${fontHeight}px`;
    if (angle) span.style.transform = `rotate(${angle}rad)`;
    if (query && item.str.toLocaleLowerCase("ru").includes(query)) span.classList.add("search-hit");
    fragment.appendChild(span);
  }
  ui.textLayer.appendChild(fragment);
}

function clearSearch() {
  ++state.search.token; state.search.query = ""; state.search.results = []; state.search.index = -1;
  if (ui.searchInput) ui.searchInput.value = ""; updateSearchControls();
}

function updateSearchControls(message = "") {
  const count = state.search.results.length; ui.searchPrev.disabled = ui.searchNext.disabled = count === 0;
  ui.searchStatus.textContent = message || (count ? `${state.search.index + 1}/${count}` : "");
}

async function runSearch() {
  const query = ui.searchInput.value.trim().toLocaleLowerCase("ru"); const token = ++state.search.token;
  state.search.query = query; state.search.results = []; state.search.index = -1;
  if (!query) { updateSearchControls(); await renderPage(); return; }
  updateSearchControls("Поиск…"); const matches = [];
  for (let start = 0; start < state.pages.length; start += 8) {
    const batch = state.pages.slice(start, start + 8);
    const texts = await Promise.all(batch.map(page => getPageText(page)));
    if (token !== state.search.token) return;
    texts.forEach((entry, offset) => { if (entry.text.includes(query)) matches.push(batch[offset].id); });
    ui.searchStatus.textContent = `${Math.min(start + 8, state.pages.length)}/${state.pages.length}`;
  }
  if (token !== state.search.token) return; state.search.results = matches; state.search.index = matches.length ? 0 : -1;
  updateSearchControls(matches.length ? "" : "Не найдено"); if (matches.length) await showSearchResult(0); else await renderPage();
}

async function showSearchResult(direction) {
  if (!state.search.results.length) return;
  state.search.index = (state.search.index + direction + state.search.results.length) % state.search.results.length;
  const id = state.search.results[state.search.index]; const index = state.pages.findIndex(page => page.id === id);
  if (index < 0) { state.search.results.splice(state.search.index, 1); updateSearchControls(); return; }
  await selectPage(index); updateSearchControls();
}

async function renderThumbnailBatch(pagesToRender, generation) {
  for (const pageInfo of pagesToRender) {
    if (generation !== state.thumbnailGeneration || ui.thumbnails.querySelector(`[data-id="${pageInfo.id}"]`)) continue;
    let number = state.pages.findIndex(page => page.id === pageInfo.id) + 1; if (!number) continue;
    const item = document.createElement("button");
    item.className = `thumbnail${number === state.page ? " active" : ""}${state.selected.has(pageInfo.id) ? " selected" : ""}`;
    item.dataset.page = number; item.dataset.id = pageInfo.id; item.draggable = true;
    item.innerHTML = `<canvas></canvas><span>${number}</span>`;
    const page = await state.sources.get(pageInfo.sourceId).pdf.getPage(pageInfo.pageIndex + 1); if (generation !== state.thumbnailGeneration) return;
    const viewport = page.getViewport({ scale: .24 });
    const canvas = item.querySelector("canvas"); canvas.width = viewport.width; canvas.height = viewport.height;
    await page.render({ canvasContext: canvas.getContext("2d"), viewport }).promise;
    if (generation !== state.thumbnailGeneration) return;
    number = state.pages.findIndex(candidate => candidate.id === pageInfo.id) + 1; if (!number) continue;
    item.dataset.page = number; item.querySelector("span").textContent = number;
    item.addEventListener("click", e => { if (!state.dragging) selectPage(Number(item.dataset.page) - 1, { toggle: e.ctrlKey || e.metaKey, range: e.shiftKey }); });
    item.addEventListener("dragstart", e => {
      const currentIndex = Number(item.dataset.page) - 1;
      if (!state.selected.has(pageInfo.id)) { state.selected = new Set([pageInfo.id]); state.page = currentIndex + 1; state.anchor = currentIndex; }
      state.dragging = true; e.dataTransfer.setData("text/plain", pageInfo.id); e.dataTransfer.effectAllowed = "move"; item.classList.add("dragging");
    });
    item.addEventListener("dragend", () => { setTimeout(() => state.dragging = false, 0); item.classList.remove("dragging"); document.querySelectorAll(".drag-over").forEach(el => el.classList.remove("drag-over")); });
    item.addEventListener("dragover", e => { e.preventDefault(); item.classList.add("drag-over"); });
    item.addEventListener("dragleave", () => item.classList.remove("drag-over"));
    item.addEventListener("drop", async e => {
      e.preventDefault(); const rect = item.getBoundingClientRect(); const after = e.clientY > rect.top + rect.height / 2;
      await moveSelected(Number(item.dataset.page) - 1 + (after ? 1 : 0));
    });
    insertThumbnailInCurrentOrder(item, pageInfo.id);
  }
}

function insertThumbnailInCurrentOrder(item, pageId) {
  const index = state.pages.findIndex(page => page.id === pageId); if (index < 0) return;
  let nextElement = null;
  for (let i = index + 1; i < state.pages.length; i++) {
    nextElement = ui.thumbnails.querySelector(`[data-id="${state.pages[i].id}"]`); if (nextElement) break;
  }
  ui.thumbnails.insertBefore(item, nextElement); syncThumbnailSelection(false);
}

async function selectPage(index, { toggle = false, range = false, keep = false } = {}) {
  index = Math.max(0, Math.min(state.pages.length - 1, index)); const id = state.pages[index].id;
  if (range) {
    const start = Math.min(state.anchor, index); const end = Math.max(state.anchor, index);
    state.selected = new Set(state.pages.slice(start, end + 1).map(page => page.id));
  } else if (toggle) {
    if (state.selected.has(id) && state.selected.size > 1) state.selected.delete(id); else state.selected.add(id);
    state.anchor = index;
  } else if (!keep) { state.selected = new Set([id]); state.anchor = index; }
  state.page = index + 1; await renderPage(); syncThumbnailSelection(); updateControls();
}

function syncThumbnailSelection(scrollIntoView = true) {
  document.querySelectorAll(".thumbnail").forEach(el => {
    el.classList.toggle("active", Number(el.dataset.page) === state.page);
    el.classList.toggle("selected", state.selected.has(el.dataset.id));
  });
  if (scrollIntoView) document.querySelector(`.thumbnail[data-page="${state.page}"]`)?.scrollIntoView({ block: "nearest" });
}

function reorderExistingThumbnails() {
  const elements = [...ui.thumbnails.querySelectorAll(".thumbnail")];
  const byId = new Map(elements.map(element => [element.dataset.id, element]));
  const scrollTop = ui.thumbnails.scrollTop; const fragment = document.createDocumentFragment();
  state.pages.forEach((page, index) => {
    const element = byId.get(page.id); if (!element) return; element.dataset.page = String(index + 1);
    element.querySelector("span").textContent = String(index + 1); fragment.appendChild(element);
  });
  ui.thumbnails.replaceChildren(fragment); ui.thumbnails.scrollTop = scrollTop; syncThumbnailSelection(false);
}

async function moveSelected(boundary) {
  const moving = state.pages.filter(page => state.selected.has(page.id));
  if (!moving.length) return;
  const selectedBeforeBoundary = state.pages.slice(0, boundary).filter(page => state.selected.has(page.id)).length;
  const remaining = state.pages.filter(page => !state.selected.has(page.id));
  const insertAt = Math.max(0, Math.min(remaining.length, boundary - selectedBeforeBoundary));
  const oldIds = state.pages.map(page => page.id).join("|");
  remaining.splice(insertAt, 0, ...moving); state.pages = remaining; state.page = insertAt + 1; state.anchor = insertAt;
  if (oldIds === state.pages.map(page => page.id).join("|")) { syncThumbnailSelection(); return; }
  await renderPage(); reorderExistingThumbnails(); updateControls(); toast("Порядок страниц изменён");
}

async function deleteSelectedPages() {
  if (!state.pages.length) return; ++state.pageRenderId;
  const oldIndex = state.page - 1; const count = state.selected.size || 1;
  const selectedIds = state.selected.size ? state.selected : new Set([state.pages[oldIndex].id]);
  state.pages = state.pages.filter(page => !selectedIds.has(page.id));
  if (!state.pages.length) {
    state.page = 1; state.selected.clear(); ui.pageWrap.hidden = true; ui.nav.hidden = true; ui.empty.hidden = false; ui.appendLabel.hidden = true;
    ui.thumbnails.innerHTML = ""; ui.pageCount.textContent = "0"; ui.save.disabled = true; updateControls(); toast("Все страницы удалены"); return;
  }
  const nextIndex = Math.min(oldIndex, state.pages.length - 1); state.page = nextIndex + 1; state.anchor = nextIndex; state.selected = new Set([state.pages[nextIndex].id]);
  ui.pageCount.textContent = state.pages.length; ui.total.textContent = state.pages.length; ui.pageInput.max = state.pages.length;
  await renderPage(); reorderExistingThumbnails(); updateControls(); toast(count > 1 ? `Удалено страниц: ${count}` : "Страница удалена");
}

function redrawEdits() {
  const ctx = ui.editCanvas.getContext("2d"); const dpr = window.devicePixelRatio || 1;
  const width = ui.editCanvas.clientWidth; const height = ui.editCanvas.clientHeight;
  ctx.clearRect(0, 0, ui.editCanvas.width, ui.editCanvas.height); ctx.save(); ctx.scale(dpr, dpr);
  for (const edit of pageEdits()) {
    ctx.strokeStyle = edit.color; ctx.fillStyle = edit.color; ctx.lineCap = "round"; ctx.lineJoin = "round";
    if (edit.type === "text") { ctx.font = `600 ${edit.size * width}px system-ui, sans-serif`; ctx.fillText(edit.text, edit.x * width, edit.y * height); }
    if (edit.type === "draw") {
      ctx.lineWidth = edit.size * width; ctx.beginPath(); edit.points.forEach((p, i) => i ? ctx.lineTo(p.x * width, p.y * height) : ctx.moveTo(p.x * width, p.y * height)); ctx.stroke();
    }
    if (edit.type === "line") {
      ctx.lineWidth = edit.size * width; ctx.beginPath(); ctx.moveTo(edit.start.x * width, edit.start.y * height); ctx.lineTo(edit.end.x * width, edit.end.y * height); ctx.stroke();
    }
    if (edit.type === "rectangle") {
      ctx.lineWidth = edit.size * width; const x = Math.min(edit.start.x, edit.end.x) * width; const y = Math.min(edit.start.y, edit.end.y) * height;
      const shapeWidth = Math.abs(edit.end.x - edit.start.x) * width; const shapeHeight = Math.abs(edit.end.y - edit.start.y) * height;
      ctx.save(); ctx.translate(x + shapeWidth / 2, y + shapeHeight / 2); ctx.rotate(edit.rotation || 0);
      if (edit.fillOpacity > 0) { ctx.save(); ctx.globalAlpha = edit.fillOpacity; ctx.fillStyle = edit.fillColor; ctx.fillRect(-shapeWidth / 2, -shapeHeight / 2, shapeWidth, shapeHeight); ctx.restore(); }
      ctx.strokeRect(-shapeWidth / 2, -shapeHeight / 2, shapeWidth, shapeHeight); ctx.restore();
    }
    if (edit.type === "ellipse") {
      ctx.lineWidth = edit.size * width; const cx = (edit.start.x + edit.end.x) / 2 * width; const cy = (edit.start.y + edit.end.y) / 2 * height;
      ctx.beginPath(); ctx.ellipse(cx, cy, Math.abs(edit.end.x - edit.start.x) / 2 * width, Math.abs(edit.end.y - edit.start.y) / 2 * height, edit.rotation || 0, 0, Math.PI * 2);
      if (edit.fillOpacity > 0) { ctx.save(); ctx.globalAlpha = edit.fillOpacity; ctx.fillStyle = edit.fillColor; ctx.fill(); ctx.restore(); } ctx.stroke();
    }
  }
  if (state.selectedEdit && pageEdits().includes(state.selectedEdit)) {
    const bounds = editBounds(state.selectedEdit); if (bounds) {
      ctx.save(); ctx.strokeStyle = "#287bff"; ctx.lineWidth = 1.5; ctx.setLineDash([5, 4]);
      ctx.strokeRect(bounds.x * width - 4, bounds.y * height - 4, bounds.width * width + 8, bounds.height * height + 8); ctx.restore();
      const handles = transformHandles(bounds); ctx.save(); ctx.fillStyle = "white"; ctx.strokeStyle = "#287bff"; ctx.lineWidth = 1.5;
      for (const name of ["nw", "ne", "se", "sw"]) { const handle = handles[name]; ctx.fillRect(handle.x * width - 5, handle.y * height - 5, 10, 10); ctx.strokeRect(handle.x * width - 5, handle.y * height - 5, 10, 10); }
      ctx.beginPath(); ctx.moveTo(handles.n.x * width, handles.n.y * height); ctx.lineTo(handles.rotate.x * width, handles.rotate.y * height); ctx.stroke();
      ctx.beginPath(); ctx.arc(handles.rotate.x * width, handles.rotate.y * height, 6, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); ctx.restore();
    }
  }
  ctx.restore(); ui.undo.disabled = pageEdits().length === 0;
}

function editBounds(edit) {
  if (edit.type === "draw" && edit.points?.length) {
    const xs = edit.points.map(point => point.x); const ys = edit.points.map(point => point.y);
    return { x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) };
  }
  if (["line", "rectangle", "ellipse"].includes(edit.type)) {
    return { x: Math.min(edit.start.x, edit.end.x), y: Math.min(edit.start.y, edit.end.y), width: Math.abs(edit.end.x - edit.start.x), height: Math.abs(edit.end.y - edit.start.y) };
  }
  return null;
}

function transformHandles(bounds) {
  const offset = 26 / Math.max(1, ui.editCanvas.clientHeight);
  return {
    nw: { x: bounds.x, y: bounds.y }, ne: { x: bounds.x + bounds.width, y: bounds.y },
    se: { x: bounds.x + bounds.width, y: bounds.y + bounds.height }, sw: { x: bounds.x, y: bounds.y + bounds.height },
    n: { x: bounds.x + bounds.width / 2, y: bounds.y }, rotate: { x: bounds.x + bounds.width / 2, y: bounds.y - offset },
  };
}

function findTransformHandle(point, edit) {
  const bounds = editBounds(edit); if (!bounds) return null; const handles = transformHandles(bounds);
  const threshold = 10; const width = ui.editCanvas.clientWidth; const height = ui.editCanvas.clientHeight;
  for (const name of ["rotate", "nw", "ne", "se", "sw"]) if (Math.hypot((point.x - handles[name].x) * width, (point.y - handles[name].y) * height) <= threshold) return name;
  return null;
}

function findDrawingAt(point) {
  const width = ui.editCanvas.clientWidth; const height = ui.editCanvas.clientHeight; const px = point.x * width; const py = point.y * height;
  const distanceToSegment = (a, b) => {
    const ax = a.x * width; const ay = a.y * height; const bx = b.x * width; const by = b.y * height;
    const dx = bx - ax; const dy = by - ay; const length2 = dx * dx + dy * dy;
    const t = length2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / length2)) : 0;
    return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
  };
  return [...pageEdits()].reverse().find(edit => {
    if (edit.type === "rectangle" || edit.type === "ellipse") {
      const bounds = editBounds(edit); return point.x >= bounds.x && point.x <= bounds.x + bounds.width && point.y >= bounds.y && point.y <= bounds.y + bounds.height;
    }
    const points = edit.type === "line" ? [edit.start, edit.end] : edit.type === "draw" ? edit.points : [];
    const tolerance = Math.max(8, (edit.size || 0) * width * 2);
    for (let i = 1; i < points.length; i++) if (distanceToSegment(points[i - 1], points[i]) <= tolerance) return true;
    return points.length === 1 && Math.hypot(px - points[0].x * width, py - points[0].y * height) <= tolerance;
  }) ?? null;
}

function cloneEditForTransform(edit) {
  const copy = structuredClone(edit); pageEdits().push(copy); state.selectedEdit = copy; return copy;
}

function moveSelectedEdit(point, event) {
  const movement = state.moving; if (!movement) return;
  let dx = point.x - movement.origin.x; let dy = point.y - movement.origin.y; const source = movement.snapshot;
  if (event.shiftKey) {
    const pixelDx = dx * ui.editCanvas.clientWidth; const pixelDy = dy * ui.editCanvas.clientHeight;
    const angle = Math.round(Math.atan2(pixelDy, pixelDx) / (Math.PI / 4)) * (Math.PI / 4); const distance = Math.hypot(pixelDx, pixelDy);
    dx = Math.cos(angle) * distance / ui.editCanvas.clientWidth; dy = Math.sin(angle) * distance / ui.editCanvas.clientHeight;
  }
  if (movement.edit.type === "draw") movement.edit.points = source.points.map(item => ({ x: item.x + dx, y: item.y + dy }));
  else { movement.edit.start = { x: source.start.x + dx, y: source.start.y + dy }; movement.edit.end = { x: source.end.x + dx, y: source.end.y + dy }; }
}

function editCenter(edit) { const bounds = editBounds(edit); return { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 }; }

function rotatePoint(point, center, angle) {
  const width = ui.editCanvas.clientWidth; const height = ui.editCanvas.clientHeight;
  const x = (point.x - center.x) * width; const y = (point.y - center.y) * height;
  return { x: center.x + (x * Math.cos(angle) - y * Math.sin(angle)) / width, y: center.y + (x * Math.sin(angle) + y * Math.cos(angle)) / height };
}

function updateTransform(point, event) {
  const transform = state.transforming; if (!transform) return; const edit = transform.edit; const source = transform.snapshot;
  if (transform.handle === "rotate") {
    let angle = Math.atan2((point.y - transform.center.y) * ui.editCanvas.clientHeight, (point.x - transform.center.x) * ui.editCanvas.clientWidth) - transform.startAngle;
    const step = event.shiftKey ? Math.PI / 12 : event.ctrlKey || event.metaKey ? Math.PI / 180 : 0; if (step) angle = Math.round(angle / step) * step;
    if (edit.type === "rectangle" || edit.type === "ellipse") edit.rotation = (source.rotation || 0) + angle;
    else if (edit.type === "draw") edit.points = source.points.map(item => rotatePoint(item, transform.center, angle));
    else { edit.start = rotatePoint(source.start, transform.center, angle); edit.end = rotatePoint(source.end, transform.center, angle); }
    return;
  }
  const bounds = transform.bounds; const opposite = { nw: { x: bounds.x + bounds.width, y: bounds.y + bounds.height }, ne: { x: bounds.x, y: bounds.y + bounds.height }, se: { x: bounds.x, y: bounds.y }, sw: { x: bounds.x + bounds.width, y: bounds.y } }[transform.handle];
  const fromCenter = event.altKey || event.ctrlKey || event.metaKey; const anchor = fromCenter ? transform.center : opposite;
  const originalCorner = transformHandles(bounds)[transform.handle];
  let sx = (point.x - anchor.x) / ((originalCorner.x - anchor.x) || 1e-6); let sy = (point.y - anchor.y) / ((originalCorner.y - anchor.y) || 1e-6);
  if (event.shiftKey) { const signX = Math.sign(sx) || 1; const signY = Math.sign(sy) || 1; const scale = Math.max(Math.abs(sx), Math.abs(sy)); sx = signX * scale; sy = signY * scale; }
  const scalePoint = item => ({ x: anchor.x + (item.x - anchor.x) * sx, y: anchor.y + (item.y - anchor.y) * sy });
  if (edit.type === "draw") edit.points = source.points.map(scalePoint); else { edit.start = scalePoint(source.start); edit.end = scalePoint(source.end); }
}

function constrainedShapeEnd(origin, point, event, type) {
  let dx = point.x - origin.x; let dy = point.y - origin.y;
  if (event.shiftKey) {
    if (type === "line") {
      const px = dx * ui.editCanvas.clientWidth; const py = dy * ui.editCanvas.clientHeight; const angle = Math.round(Math.atan2(py, px) / (Math.PI / 4)) * (Math.PI / 4); const distance = Math.hypot(px, py);
      dx = Math.cos(angle) * distance / ui.editCanvas.clientWidth; dy = Math.sin(angle) * distance / ui.editCanvas.clientHeight;
    } else {
      const size = Math.max(Math.abs(dx) * ui.editCanvas.clientWidth, Math.abs(dy) * ui.editCanvas.clientHeight);
      dx = (Math.sign(dx) || 1) * size / ui.editCanvas.clientWidth; dy = (Math.sign(dy) || 1) * size / ui.editCanvas.clientHeight;
    }
  }
  const centered = event.altKey || event.ctrlKey || event.metaKey;
  return centered ? { start: { x: origin.x - dx, y: origin.y - dy }, end: { x: origin.x + dx, y: origin.y + dy } } : { start: origin, end: { x: origin.x + dx, y: origin.y + dy } };
}

function syncDrawingControls(edit = null) {
  if (edit) {
    ui.color.value = edit.color;
    ui.size.value = String(edit.thickness ?? Math.round(edit.size * ui.editCanvas.clientWidth * 5));
    if (edit.fillColor) ui.fillColor.value = edit.fillColor;
    ui.fillOpacity.value = String(Math.round((edit.fillOpacity ?? 0) * 100));
  }
  ui.sizeOutput.textContent = ui.size.value; ui.fillOpacityOutput.textContent = `${ui.fillOpacity.value}%`;
  const supportsFill = !edit || edit.type === "rectangle" || edit.type === "ellipse";
  ui.fillColor.disabled = !supportsFill; ui.fillOpacity.disabled = !supportsFill;
  ui.fillColor.closest(".draw-setting").classList.toggle("disabled", !supportsFill);
}

function updateSelectedDrawing(property, value) {
  const edit = state.selectedEdit; if (!edit || !pageEdits().includes(edit)) return;
  if (property === "color") edit.color = value;
  if (property === "fillColor" && ["rectangle", "ellipse"].includes(edit.type)) edit.fillColor = value;
  if (property === "fillOpacity" && ["rectangle", "ellipse"].includes(edit.type)) edit.fillOpacity = Number(value) / 100;
  if (property === "thickness") { edit.thickness = Number(value); edit.size = Math.max(1, Number(value) / 5) / ui.editCanvas.clientWidth; }
  redrawEdits();
}

function canvasPoint(event) {
  const rect = ui.editCanvas.getBoundingClientRect();
  return { x: Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)), y: Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height)) };
}

function onPointerDown(event) {
  if (!state.pages.length) return;
  const point = canvasPoint(event);
  if (state.ocr.selectingArea) {
    event.preventDefault(); state.ocr.areaStart = point; state.ocr.area = { x: point.x, y: point.y, width: 0, height: 0 };
    state.ocr.areaPageId = state.pages[state.page - 1].id; ui.editCanvas.setPointerCapture(event.pointerId); syncOcrSelection(); return;
  }
  if (state.tool === "draw" && state.drawMode === "move") {
    const handle = state.selectedEdit ? findTransformHandle(point, state.selectedEdit) : null;
    if (handle) {
      let edit = state.selectedEdit; if (event.altKey && handle === "rotate") edit = cloneEditForTransform(edit);
      const center = editCenter(edit); state.transforming = { edit, handle, center, bounds: editBounds(edit), snapshot: structuredClone(edit), startAngle: Math.atan2((point.y - center.y) * ui.editCanvas.clientHeight, (point.x - center.x) * ui.editCanvas.clientWidth) };
      ui.editCanvas.setPointerCapture(event.pointerId); updateControls(); return;
    }
    let edit = findDrawingAt(point); state.selectedEdit = edit;
    if (edit && (event.altKey || event.ctrlKey || event.metaKey)) edit = cloneEditForTransform(edit);
    if (edit) { syncDrawingControls(edit); state.moving = { edit, origin: point, snapshot: structuredClone(edit) }; ui.editCanvas.setPointerCapture(event.pointerId); }
    else toast("Выберите рисунок или фигуру");
    redrawEdits(); updateControls(); return;
  }
  if (state.tool !== "text" && state.tool !== "draw") return;
  if (state.tool === "text") {
    const value = window.prompt("Введите текст");
    if (value?.trim()) { pageEdits().push({ type: "text", text: value.trim(), ...point, color: ui.color.value, size: Number(ui.size.value) / ui.editCanvas.clientWidth }); redrawEdits(); }
  } else if (state.drawMode === "freehand") {
    state.drawing = { type: "draw", points: [point], color: ui.color.value, thickness: Number(ui.size.value), size: Math.max(1, Number(ui.size.value) / 5) / ui.editCanvas.clientWidth };
    pageEdits().push(state.drawing); ui.editCanvas.setPointerCapture(event.pointerId);
  } else {
    state.drawing = { type: state.drawMode, origin: point, start: point, end: point, rotation: 0, color: ui.color.value, fillColor: ui.fillColor.value, fillOpacity: Number(ui.fillOpacity.value) / 100, thickness: Number(ui.size.value), size: Math.max(1, Number(ui.size.value) / 5) / ui.editCanvas.clientWidth };
    pageEdits().push(state.drawing); ui.editCanvas.setPointerCapture(event.pointerId);
  }
}
function onPointerMove(event) {
  if (state.ocr.selectingArea && state.ocr.areaStart) {
    const point = canvasPoint(event); const start = state.ocr.areaStart;
    state.ocr.area = { x: Math.min(start.x, point.x), y: Math.min(start.y, point.y), width: Math.abs(point.x - start.x), height: Math.abs(point.y - start.y) };
    syncOcrSelection(); return;
  }
  if (state.transforming) { updateTransform(canvasPoint(event), event); redrawEdits(); return; }
  if (state.moving) { moveSelectedEdit(canvasPoint(event), event); redrawEdits(); return; }
  if (!state.drawing) return;
  if (state.drawing.type === "draw") {
    let point = canvasPoint(event); if (event.shiftKey && state.drawing.points.length) {
      const first = state.drawing.points[0]; const dx = Math.abs(point.x - first.x) * ui.editCanvas.clientWidth; const dy = Math.abs(point.y - first.y) * ui.editCanvas.clientHeight;
      point = dx >= dy ? { x: point.x, y: first.y } : { x: first.x, y: point.y };
    } state.drawing.points.push(point);
  } else Object.assign(state.drawing, constrainedShapeEnd(state.drawing.origin, canvasPoint(event), event, state.drawing.type));
  redrawEdits();
}
async function onPointerUp() {
  if (state.ocr.selectingArea && state.ocr.areaStart) {
    state.ocr.areaStart = null;
    if (state.ocr.area.width < .01 || state.ocr.area.height < .01) { clearOcrArea(); toast("Выделите область побольше"); return; }
    state.ocr.selectingArea = false; updateControls(); await startOcr("area"); return;
  }
  if (state.drawing) { state.selectedEdit = state.drawing; syncDrawingControls(state.drawing); }
  state.drawing = null; state.moving = null; state.transforming = null; updateControls();
}

function setTool(tool) {
  state.tool = tool;
  document.querySelectorAll(".tool[data-tool]").forEach(button => button.classList.toggle("active", button.dataset.tool === tool));
  const ocrOpen = tool === "ocr"; const drawOpen = tool === "draw"; ui.ocrToolbar.hidden = !ocrOpen; ui.drawToolbar.hidden = !drawOpen;
  $(".workspace").classList.toggle("context-open", ocrOpen || drawOpen);
  if (!drawOpen) { state.selectedEdit = null; state.moving = null; state.transforming = null; }
  else if (!state.selectedEdit) syncDrawingControls();
  ui.pageWrap.classList.toggle("ocr-mode", ocrOpen); if (!ocrOpen) { clearOcrArea(); ui.ocrRangeBox.hidden = true; }
  updateControls();
}

function clearOcrArea() {
  state.ocr.selectingArea = false; state.ocr.areaStart = null; state.ocr.area = null; state.ocr.areaPageId = null; ui.ocrSelection.hidden = true;
}

function syncOcrSelection() {
  const pageId = state.pages[state.page - 1]?.id; const area = state.ocr.area;
  if (!area || state.ocr.areaPageId !== pageId) { ui.ocrSelection.hidden = true; return; }
  ui.ocrSelection.hidden = false; ui.ocrSelection.style.left = `${area.x * 100}%`; ui.ocrSelection.style.top = `${area.y * 100}%`;
  ui.ocrSelection.style.width = `${area.width * 100}%`; ui.ocrSelection.style.height = `${area.height * 100}%`;
}

function renderOcrRegions(pageInfo) {
  ui.ocrRegions.replaceChildren();
  for (const region of pageInfo.ocrRegions ?? []) {
    const element = document.createElement("div"); element.className = "ocr-region";
    element.style.left = `${region.x * 100}%`; element.style.top = `${region.y * 100}%`;
    element.style.width = `${region.width * 100}%`; element.style.height = `${region.height * 100}%`; ui.ocrRegions.appendChild(element);
  }
}

async function goToPage(number) {
  const next = Math.max(1, Math.min(state.pages.length, Number(number) || 1)); await selectPage(next - 1);
}

function updateControls() {
  if (!state.pages.length) { ui.deletePage.disabled = true; ui.ocrButton.disabled = true; return; } ui.pageInput.value = state.page; ui.prev.disabled = state.page === 1; ui.next.disabled = state.page === state.pages.length;
  ui.pageInput.style.width = `${Math.max(4, String(state.pages.length).length + 1)}ch`;
  ui.zoomLabel.textContent = `${Math.round(state.scale * 100)}%`; ui.zoomOut.disabled = state.scale <= .6; ui.zoomIn.disabled = state.scale >= 2.2;
  ui.deletePage.disabled = false; ui.deletePage.title = state.selected.size > 1 ? `Удалить страницы (${state.selected.size})` : "Удалить страницу";
  ui.ocrButton.disabled = state.ocr.running;
  ui.editCanvas.style.cursor = state.ocr.selectingArea ? "crosshair" : state.tool === "text" ? "text" : state.tool === "draw" && state.drawMode === "move" ? (state.moving || state.transforming ? "grabbing" : "grab") : state.tool === "draw" ? "crosshair" : "default";
  const editing = state.ocr.selectingArea || state.tool === "text" || state.tool === "draw";
  ui.editCanvas.style.touchAction = editing ? "none" : "pan-x pan-y";
  ui.editCanvas.style.pointerEvents = editing ? "auto" : "none";
  ui.textLayer.style.pointerEvents = editing ? "none" : "auto";
}

function hexToRgb(hex) { const n = parseInt(hex.slice(1), 16); return { r: ((n >> 16) & 255) / 255, g: ((n >> 8) & 255) / 255, b: (n & 255) / 255 }; }

async function createTextImage(doc, edit, pageWidth) {
  const pixelRatio = 3; const fontSize = edit.size * pageWidth; const canvas = document.createElement("canvas");
  const measure = canvas.getContext("2d"); measure.font = `600 ${fontSize * pixelRatio}px system-ui, sans-serif`;
  canvas.width = Math.ceil(measure.measureText(edit.text).width + fontSize * pixelRatio * .3);
  canvas.height = Math.ceil(fontSize * pixelRatio * 1.5);
  const ctx = canvas.getContext("2d"); ctx.font = `600 ${fontSize * pixelRatio}px system-ui, sans-serif`; ctx.fillStyle = edit.color;
  ctx.textBaseline = "alphabetic"; ctx.fillText(edit.text, 0, fontSize * pixelRatio * 1.12);
  const image = await doc.embedPng(canvas.toDataURL("image/png"));
  return { image, width: canvas.width / pixelRatio, height: canvas.height / pixelRatio, baselineOffset: fontSize * 1.12 };
}

async function createRotatedShapeOverlay(doc, edit, pageWidth, pageHeight) {
  const scale = Math.min(2, 2400 / Math.max(pageWidth, pageHeight)); const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(pageWidth * scale); canvas.height = Math.ceil(pageHeight * scale); const ctx = canvas.getContext("2d"); ctx.scale(scale, scale);
  const shapeWidth = Math.abs(edit.end.x - edit.start.x) * pageWidth; const shapeHeight = Math.abs(edit.end.y - edit.start.y) * pageHeight;
  const cx = (edit.start.x + edit.end.x) / 2 * pageWidth; const cy = (edit.start.y + edit.end.y) / 2 * pageHeight;
  ctx.translate(cx, cy); ctx.rotate(edit.rotation || 0); ctx.strokeStyle = edit.color; ctx.lineWidth = edit.size * pageWidth;
  if (edit.fillOpacity > 0) { ctx.save(); ctx.globalAlpha = edit.fillOpacity; ctx.fillStyle = edit.fillColor; if (edit.type === "rectangle") ctx.fillRect(-shapeWidth / 2, -shapeHeight / 2, shapeWidth, shapeHeight); else { ctx.beginPath(); ctx.ellipse(0, 0, shapeWidth / 2, shapeHeight / 2, 0, 0, Math.PI * 2); ctx.fill(); } ctx.restore(); }
  if (edit.type === "rectangle") ctx.strokeRect(-shapeWidth / 2, -shapeHeight / 2, shapeWidth, shapeHeight); else { ctx.beginPath(); ctx.ellipse(0, 0, shapeWidth / 2, shapeHeight / 2, 0, 0, Math.PI * 2); ctx.stroke(); }
  return doc.embedPng(canvas.toDataURL("image/png"));
}

async function savePdf() {
  if (!state.pages.length) return;
  ui.save.disabled = true; ui.save.textContent = "Сохраняем…";
  try {
    const doc = await PDFDocument.create(); const sourceDocs = new Map();
    for (const [id, source] of state.sources) sourceDocs.set(id, await PDFDocument.load(source.bytes));
    for (const pageInfo of state.pages) {
      const [page] = await doc.copyPages(sourceDocs.get(pageInfo.sourceId), [pageInfo.pageIndex]); doc.addPage(page);
      const { width, height } = page.getSize(); const edits = pageInfo.edits;
      for (const edit of edits) {
        const color = rgb(...Object.values(hexToRgb(edit.color)));
        if (edit.type === "text") {
          const textImage = await createTextImage(doc, edit, width);
          page.drawImage(textImage.image, { x: edit.x * width, y: height - edit.y * height - textImage.baselineOffset, width: textImage.width, height: textImage.height });
        }
        if ((edit.type === "rectangle" || edit.type === "ellipse") && edit.rotation) {
          const overlay = await createRotatedShapeOverlay(doc, edit, width, height); page.drawImage(overlay, { x: 0, y: 0, width, height }); continue;
        }
        if (edit.type === "draw") for (let i = 1; i < edit.points.length; i++) page.drawLine({ start: { x: edit.points[i-1].x * width, y: height - edit.points[i-1].y * height }, end: { x: edit.points[i].x * width, y: height - edit.points[i].y * height }, thickness: edit.size * width, color, opacity: .95 });
        if (edit.type === "line") page.drawLine({ start: { x: edit.start.x * width, y: height - edit.start.y * height }, end: { x: edit.end.x * width, y: height - edit.end.y * height }, thickness: edit.size * width, color, opacity: .95 });
        if (edit.type === "rectangle") {
          const x = Math.min(edit.start.x, edit.end.x) * width; const top = Math.min(edit.start.y, edit.end.y); const shapeWidth = Math.abs(edit.end.x - edit.start.x) * width; const shapeHeight = Math.abs(edit.end.y - edit.start.y) * height;
          const fillColor = rgb(...Object.values(hexToRgb(edit.fillColor ?? edit.color)));
          page.drawRectangle({ x, y: height - top * height - shapeHeight, width: shapeWidth, height: shapeHeight, color: fillColor, opacity: edit.fillOpacity ?? 0, borderColor: color, borderWidth: edit.size * width, borderOpacity: .95 });
        }
        if (edit.type === "ellipse") {
          const shapeWidth = Math.abs(edit.end.x - edit.start.x) * width; const shapeHeight = Math.abs(edit.end.y - edit.start.y) * height;
          const x = Math.min(edit.start.x, edit.end.x) * width + shapeWidth / 2; const top = Math.min(edit.start.y, edit.end.y) * height;
          const fillColor = rgb(...Object.values(hexToRgb(edit.fillColor ?? edit.color)));
          page.drawEllipse({ x, y: height - top - shapeHeight / 2, xScale: shapeWidth / 2, yScale: shapeHeight / 2, color: fillColor, opacity: edit.fillOpacity ?? 0, borderColor: color, borderWidth: edit.size * width, borderOpacity: .95 });
        }
      }
    }
    const output = await doc.save(); const blob = new Blob([output], { type: "application/pdf" }); const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a"); anchor.href = url; anchor.download = `${ui.fileName.textContent.replace(/\.pdf$/i, "")}-изменено.pdf`; anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000); toast("Новый PDF сохранён");
  } catch (error) { console.error(error); toast("Не удалось сохранить PDF"); }
  finally { ui.save.disabled = false; ui.save.textContent = "Сохранить PDF"; }
}

function beginOcrAreaSelection() {
  clearOcrArea(); setTool("ocr"); state.ocr.selectingArea = true; state.ocr.areaPageId = state.pages[state.page - 1].id;
  ui.ocrRangeBox.hidden = true; document.querySelectorAll(".ocr-action").forEach(button => button.classList.toggle("active", button.dataset.ocrAction === "area"));
  updateControls(); toast("Протяните рамку вокруг текста");
}

function parsePageSelection(scope) {
  if (scope === "current" || scope === "area") return [state.page - 1];
  if (scope === "all") return state.pages.map((_, index) => index);
  const selected = new Set();
  for (const part of ui.ocrRange.value.split(",")) {
    const match = part.trim().match(/^(\d+)(?:\s*-\s*(\d+))?$/); if (!match) continue;
    const from = Math.max(1, Math.min(state.pages.length, Number(match[1])));
    const to = Math.max(1, Math.min(state.pages.length, Number(match[2] ?? match[1])));
    for (let page = Math.min(from, to); page <= Math.max(from, to); page++) selected.add(page - 1);
  }
  return [...selected].sort((a, b) => a - b);
}

function setOcrProgress(text, percent) {
  ui.ocrProgressText.textContent = text; ui.ocrProgressPercent.textContent = `${Math.round(percent)}%`; ui.ocrProgressBar.value = percent;
}

async function ensureOcrWorker() {
  if (state.ocr.worker) return state.ocr.worker;
  setOcrProgress("Загрузка OCR…", 0);
  state.ocr.worker = await Tesseract.createWorker(["rus", "eng"], 1, {
    workerPath: "/vendor/tesseract/worker.min.js",
    corePath: "/vendor/tesseract/core/tesseract-core-simd-lstm.wasm.js",
    langPath: "/vendor/tesseract/lang",
    gzip: true,
    logger: message => {
      if (typeof message.progress === "number") setOcrProgress(message.status || "Распознавание…", message.progress * 100);
    },
  });
  return state.ocr.worker;
}

function flattenOcrWords(data) {
  const words = [];
  for (const block of data.blocks ?? []) for (const paragraph of block.paragraphs ?? []) for (const line of paragraph.lines ?? []) {
    const lineHeight = line.bbox ? line.bbox.y1 - line.bbox.y0 : null;
    for (const word of line.words ?? []) words.push({ ...word, lineHeight: lineHeight || word.bbox.y1 - word.bbox.y0 });
  }
  return words.length ? words : (data.words ?? []).map(word => ({ ...word, lineHeight: word.bbox.y1 - word.bbox.y0 }));
}

function flattenOcrLines(data) {
  const lines = [];
  for (const block of data.blocks ?? []) for (const paragraph of block.paragraphs ?? []) for (const line of paragraph.lines ?? []) {
    const text = line.text?.trim() || (line.words ?? []).map(word => word.text).join(" ").trim();
    if (text && line.bbox) lines.push({ text, bbox: line.bbox });
  }
  return lines;
}

function flattenOcrSegments(data) {
  const segments = [];
  for (const block of data.blocks ?? []) for (const paragraph of block.paragraphs ?? []) for (const line of paragraph.lines ?? []) {
    const words = (line.words ?? []).filter(word => word.text?.trim() && word.bbox); if (!words.length) continue;
    const lineHeight = line.bbox ? line.bbox.y1 - line.bbox.y0 : Math.max(...words.map(word => word.bbox.y1 - word.bbox.y0));
    let group = [words[0]];
    const flush = () => {
      const x0 = Math.min(...group.map(word => word.bbox.x0)); const y0 = Math.min(...group.map(word => word.bbox.y0));
      const x1 = Math.max(...group.map(word => word.bbox.x1)); const y1 = Math.max(...group.map(word => word.bbox.y1));
      segments.push({ x0, y0, x1, y1 });
    };
    for (let i = 1; i < words.length; i++) {
      const gap = words[i].bbox.x0 - words[i - 1].bbox.x1;
      if (gap > lineHeight * 2.2) { flush(); group = []; }
      group.push(words[i]);
    }
    flush();
  }
  return segments;
}

async function recognizePage(index, worker, position, total, area = null) {
  const pageInfo = state.pages[index]; const page = await state.sources.get(pageInfo.sourceId).pdf.getPage(pageInfo.pageIndex + 1);
  const base = page.getViewport({ scale: 1 }); const scale = Math.min(3, Math.max(1.8, 2200 / base.width)); const viewport = page.getViewport({ scale });
  const canvas = document.createElement("canvas"); canvas.width = Math.ceil(viewport.width); canvas.height = Math.ceil(viewport.height);
  setOcrProgress(`Страница ${index + 1} (${position}/${total}): подготовка`, ((position - 1) / total) * 100);
  await page.render({ canvasContext: canvas.getContext("2d"), viewport }).promise;
  let input = canvas; let offsetX = 0; let offsetY = 0; let factorX = 1; let factorY = 1;
  if (area) {
    const sx = Math.floor(area.x * canvas.width); const sy = Math.floor(area.y * canvas.height);
    const sw = Math.max(1, Math.ceil(area.width * canvas.width)); const sh = Math.max(1, Math.ceil(area.height * canvas.height));
    input = document.createElement("canvas"); input.width = sw; input.height = sh; input.getContext("2d").drawImage(canvas, sx, sy, sw, sh, 0, 0, sw, sh);
    offsetX = area.x; offsetY = area.y; factorX = area.width; factorY = area.height;
  }
  const result = await worker.recognize(input, {}, { text: true, blocks: true }); if (state.ocr.cancelled) return;
  const recognized = flattenOcrWords(result.data).filter(word => word.text?.trim() && (word.confidence ?? 100) >= 20).map(word => ({
    text: word.text.trim(), x: offsetX + (word.bbox.x0 / input.width) * factorX, y: offsetY + (word.bbox.y0 / input.height) * factorY,
    width: ((word.bbox.x1 - word.bbox.x0) / input.width) * factorX, height: ((word.bbox.y1 - word.bbox.y0) / input.height) * factorY,
    fontHeight: (word.lineHeight / input.height) * factorY,
  }));
  const recognizedLines = flattenOcrLines(result.data).map(line => ({
    text: line.text, x: offsetX + (line.bbox.x0 / input.width) * factorX, y: offsetY + (line.bbox.y0 / input.height) * factorY,
    width: ((line.bbox.x1 - line.bbox.x0) / input.width) * factorX, height: ((line.bbox.y1 - line.bbox.y0) / input.height) * factorY,
  }));
  const recognizedRegions = flattenOcrSegments(result.data).map(segment => {
    const normalized = {
      x: offsetX + (segment.x0 / input.width) * factorX, y: offsetY + (segment.y0 / input.height) * factorY,
      width: ((segment.x1 - segment.x0) / input.width) * factorX, height: ((segment.y1 - segment.y0) / input.height) * factorY,
    };
    const paddingX = .0025; const paddingY = .0015;
    const x = Math.max(0, normalized.x - paddingX); const y = Math.max(0, normalized.y - paddingY);
    return { x, y, width: Math.min(1 - x, normalized.width + paddingX * 2), height: Math.min(1 - y, normalized.height + paddingY * 2) };
  });
  pageInfo.ocr = area ? [...(pageInfo.ocr ?? []).filter(word => word.x + word.width / 2 < area.x || word.x + word.width / 2 > area.x + area.width || word.y + word.height / 2 < area.y || word.y + word.height / 2 > area.y + area.height), ...recognized] : recognized;
  pageInfo.ocrLines = area ? [...(pageInfo.ocrLines ?? []).filter(line => line.x + line.width / 2 < area.x || line.x + line.width / 2 > area.x + area.width || line.y + line.height / 2 < area.y || line.y + line.height / 2 > area.y + area.height), ...recognizedLines] : recognizedLines;
  pageInfo.ocrRegions = area ? [...(pageInfo.ocrRegions ?? []).filter(region => region.x + region.width / 2 < area.x || region.x + region.width / 2 > area.x + area.width || region.y + region.height / 2 < area.y || region.y + region.height / 2 > area.y + area.height), ...recognizedRegions] : recognizedRegions;
  state.textCache.delete(pageInfo.id); setOcrProgress(`Страница ${index + 1} распознана`, (position / total) * 100);
}

async function startOcr(scope) {
  if (state.ocr.running) return;
  if (scope === "area" && !state.ocr.area) { beginOcrAreaSelection(); return; }
  const indexes = parsePageSelection(scope); if (!indexes.length) { toast("Укажите страницы для распознавания"); return; }
  setTool("ocr"); state.ocr.running = true; state.ocr.cancelled = false; ui.ocrProgress.hidden = false;
  ui.ocrCancel.hidden = false;
  document.querySelectorAll(".ocr-action").forEach(button => { button.disabled = true; button.classList.toggle("active", button.dataset.ocrAction === scope); });
  ui.ocrRangeStart.disabled = true; updateControls();
  try {
    const worker = await ensureOcrWorker();
    for (let i = 0; i < indexes.length && !state.ocr.cancelled; i++) await recognizePage(indexes[i], worker, i + 1, indexes.length, scope === "area" ? state.ocr.area : null);
    if (!state.ocr.cancelled) { setOcrProgress("Готово", 100); toast(scope === "area" ? "Область распознана" : `Распознано страниц: ${indexes.length}`); await renderPage(); }
  } catch (error) { if (!state.ocr.cancelled) { console.error(error); toast("Не удалось распознать текст"); setOcrProgress("Ошибка OCR", 0); } }
  finally {
    state.ocr.running = false; document.querySelectorAll(".ocr-action").forEach(button => button.disabled = false); ui.ocrRangeStart.disabled = false; ui.ocrCancel.hidden = true;
    clearOcrArea(); setTool("ocr"); updateControls();
  }
}

async function cancelOcr() {
  if (!state.ocr.running) return;
  state.ocr.cancelled = true; if (state.ocr.worker) { await state.ocr.worker.terminate(); state.ocr.worker = null; }
  state.ocr.running = false; setOcrProgress("Остановлено", 0); document.querySelectorAll(".ocr-action").forEach(button => button.disabled = false); ui.ocrRangeStart.disabled = false; ui.ocrCancel.hidden = true; updateControls();
}

ui.fileInput.addEventListener("change", (e) => e.target.files[0] && loadPdf(e.target.files[0], false));
ui.appendInput.addEventListener("change", async e => { for (const file of e.target.files) await loadPdf(file, true); e.target.value = ""; });
document.querySelectorAll(".tool[data-tool]").forEach(button => button.addEventListener("click", () => setTool(button.dataset.tool)));
document.querySelectorAll(".draw-action").forEach(button => button.addEventListener("click", () => {
  state.drawMode = button.dataset.drawMode; state.selectedEdit = null; state.moving = null; state.transforming = null;
  document.querySelectorAll(".draw-action").forEach(item => item.classList.toggle("active", item === button)); syncDrawingControls(); redrawEdits(); updateControls();
}));
ui.color.addEventListener("input", () => updateSelectedDrawing("color", ui.color.value));
ui.fillColor.addEventListener("input", () => updateSelectedDrawing("fillColor", ui.fillColor.value));
ui.size.addEventListener("input", () => { ui.sizeOutput.textContent = ui.size.value; updateSelectedDrawing("thickness", ui.size.value); });
ui.fillOpacity.addEventListener("input", () => { ui.fillOpacityOutput.textContent = `${ui.fillOpacity.value}%`; updateSelectedDrawing("fillOpacity", ui.fillOpacity.value); });
ui.editCanvas.addEventListener("pointerdown", onPointerDown); ui.editCanvas.addEventListener("pointermove", onPointerMove);
ui.editCanvas.addEventListener("pointerup", onPointerUp); ui.editCanvas.addEventListener("pointercancel", onPointerUp);
ui.undo.addEventListener("click", () => { pageEdits().pop(); redrawEdits(); });
ui.deletePage.addEventListener("click", deleteSelectedPages);
ui.prev.addEventListener("click", () => goToPage(state.page - 1)); ui.next.addEventListener("click", () => goToPage(state.page + 1));
ui.pageInput.addEventListener("change", () => goToPage(ui.pageInput.value));
ui.zoomIn.addEventListener("click", async () => { state.scale = Math.min(2.2, state.scale + .2); await renderPage(); });
ui.zoomOut.addEventListener("click", async () => { state.scale = Math.max(.6, state.scale - .2); await renderPage(); });
ui.save.addEventListener("click", savePdf);
document.querySelectorAll(".ocr-action").forEach(button => button.addEventListener("click", () => {
  const scope = button.dataset.ocrAction; document.querySelectorAll(".ocr-action").forEach(item => item.classList.toggle("active", item === button));
  if (scope === "range") { clearOcrArea(); ui.ocrRangeBox.hidden = false; ui.ocrRange.focus(); return; }
  ui.ocrRangeBox.hidden = true; if (scope === "area") beginOcrAreaSelection(); else startOcr(scope);
}));
ui.ocrRangeStart.addEventListener("click", () => startOcr("range")); ui.ocrRange.addEventListener("keydown", e => { if (e.key === "Enter") startOcr("range"); }); ui.ocrCancel.addEventListener("click", cancelOcr);
let searchTimer;
ui.searchInput.addEventListener("input", () => { clearTimeout(searchTimer); searchTimer = setTimeout(runSearch, 350); });
ui.searchInput.addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); clearTimeout(searchTimer); runSearch(); } });
ui.searchPrev.addEventListener("click", () => showSearchResult(-1)); ui.searchNext.addEventListener("click", () => showSearchResult(1));
window.addEventListener("resize", () => { if (state.pages.length) renderPage(); });
document.addEventListener("keydown", async e => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f" && state.pages.length) {
    e.preventDefault(); ui.searchInput.focus(); ui.searchInput.select(); return;
  }
  if (e.key === "Escape" && document.activeElement === ui.searchInput) { clearSearch(); ui.searchInput.blur(); await renderPage(); return; }
  const tag = e.target.tagName; if (["INPUT", "TEXTAREA", "SELECT"].includes(tag) || !state.pages.length) return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "a") {
    e.preventDefault(); state.selected = new Set(state.pages.map(page => page.id)); syncThumbnailSelection(); updateControls(); return;
  }
  if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); await deleteSelectedPages(); return; }
  if (e.key === "ArrowLeft" || e.key === "ArrowUp" || e.key === "ArrowRight" || e.key === "ArrowDown") {
    e.preventDefault(); const direction = (e.key === "ArrowLeft" || e.key === "ArrowUp") ? -1 : 1;
    await selectPage(state.page - 1 + direction, { range: e.shiftKey, keep: e.ctrlKey || e.metaKey });
  }
});
