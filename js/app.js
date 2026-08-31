/**
 * 聖經 + 靈修/崇拜筆記 — 主程式
 * 未登入：localStorage｜已登入：Supabase 雲端
 */

import {
  supabaseConfigured,
  initAuth,
  onAuthChange,
  signIn,
  signOut,
  requestPasswordReset,
  updatePassword,
  onPasswordRecovery,
  fetchCloudCategories,
  fetchCloudTags,
  fetchCloudNotes,
  upsertCloudNote,
  deleteCloudNote,
  upsertCloudEntity,
  deleteCloudEntity,
  stripEntityFromCloudNotes,
} from "./supabase-api.js";

const STORAGE_KEY = "bible-notes-v1";
/** DB 欄位仍有 color（NOT NULL），寫入時用固定值，介面不再使用 */
const ENTITY_COLOR = "#8b7355";

const state = {
  books: [],
  seedCategories: [],
  seedTags: [],
  categories: [],
  tags: [],
  seedNotes: [],
  notes: [],
  cloudCategories: [],
  cloudTags: [],
  cloudNotes: [],
  user: null,
  currentBook: null,
  currentChapter: null,
  chapterCache: {},
  activeCategories: new Set(),
  activeTags: new Set(),
  searchQuery: "",
  currentView: "bible",
  editingNoteId: null,
  manageKind: null,
  editingMetaId: null,
};

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => document.querySelectorAll(sel);

function isCloudMode() {
  return Boolean(supabaseConfigured && state.user);
}

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function todayISO() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function uid(prefix = "id") {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function toastError(err) {
  const msg = err?.message || String(err);
  console.error(err);
  alert(msg);
}

// ── localStorage ──────────────────────────────────────

function emptyEntityStore() {
  return { custom: [], overrides: {}, deleted: [] };
}

function readStore() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return {
        custom: [],
        overrides: {},
        deleted: [],
        categories: emptyEntityStore(),
        tags: emptyEntityStore(),
      };
    }
    const data = JSON.parse(raw);
    return {
      custom: Array.isArray(data.custom) ? data.custom : [],
      overrides: data.overrides && typeof data.overrides === "object" ? data.overrides : {},
      deleted: Array.isArray(data.deleted) ? data.deleted : [],
      categories: {
        ...emptyEntityStore(),
        ...(data.categories || {}),
        custom: Array.isArray(data.categories?.custom) ? data.categories.custom : [],
        overrides:
          data.categories?.overrides && typeof data.categories.overrides === "object"
            ? data.categories.overrides
            : {},
        deleted: Array.isArray(data.categories?.deleted) ? data.categories.deleted : [],
      },
      tags: {
        ...emptyEntityStore(),
        ...(data.tags || {}),
        custom: Array.isArray(data.tags?.custom) ? data.tags.custom : [],
        overrides:
          data.tags?.overrides && typeof data.tags.overrides === "object"
            ? data.tags.overrides
            : {},
        deleted: Array.isArray(data.tags?.deleted) ? data.tags.deleted : [],
      },
    };
  } catch {
    return {
      custom: [],
      overrides: {},
      deleted: [],
      categories: emptyEntityStore(),
      tags: emptyEntityStore(),
    };
  }
}

function writeStore(store) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
}

function mergeEntities(seedList, entityStore) {
  const seedIds = new Set(seedList.map((e) => e.id));
  const fromSeed = seedList
    .filter((e) => !entityStore.deleted.includes(e.id))
    .map((e) => (entityStore.overrides[e.id] ? { ...entityStore.overrides[e.id] } : { ...e }));
  const custom = entityStore.custom.filter((e) => e && e.id && !seedIds.has(e.id));
  return [...fromSeed, ...custom];
}

function rebuildTaxonomy() {
  if (isCloudMode()) {
    // 雲端模式以 Supabase 為準，唔再合併 seed（否則刪咗預設分類會彈返嚟）
    state.categories = state.cloudCategories.map((c) => ({ ...c }));
    state.tags = state.cloudTags.map((t) => ({ ...t }));
    return;
  }
  const store = readStore();
  state.categories = mergeEntities(state.seedCategories, store.categories);
  state.tags = mergeEntities([], store.tags);
}

function rebuildNotes() {
  if (isCloudMode()) {
    const deleted = new Set(readStore().deleted || []);
    const cloudById = new Map(state.cloudNotes.map((n) => [n.id, n]));
    const seeds = state.seedNotes
      .filter((n) => !cloudById.has(n.id) && !deleted.has(n.id))
      .map((n) => ({ ...n }));
    state.notes = [...seeds, ...state.cloudNotes].map(normalizeNoteTags);
    return;
  }
  const store = readStore();
  const seedIds = new Set(state.seedNotes.map((n) => n.id));
  const fromSeed = state.seedNotes
    .filter((n) => !store.deleted.includes(n.id))
    .map((n) => (store.overrides[n.id] ? { ...store.overrides[n.id] } : { ...n }));
  const custom = store.custom.filter((n) => n && n.id && !seedIds.has(n.id));
  state.notes = [...fromSeed, ...custom].map(normalizeNoteTags);
}

async function refreshCloudData() {
  if (!isCloudMode()) return;
  const [cats, tags, notes] = await Promise.all([
    fetchCloudCategories(),
    fetchCloudTags(),
    fetchCloudNotes(),
  ]);
  state.cloudCategories = cats;
  state.cloudTags = tags;
  state.cloudNotes = notes;
  rebuildTaxonomy();
  rebuildNotes();
}

async function ensureSeedCategoriesInCloud() {
  if (!isCloudMode()) return;
  if (state.cloudCategories.length > 0) return;
  // 首次登入：把預設分類寫入雲端
  for (const cat of state.seedCategories) {
    await upsertCloudEntity("category", { ...cat, color: ENTITY_COLOR });
  }
  state.cloudCategories = await fetchCloudCategories();
  rebuildTaxonomy();
}

function normalizeNoteTags(note) {
  const n = { ...note, categories: [...(note.categories || [])] };
  const valid = new Set(state.tags.map((t) => t.id));
  n.tags = (Array.isArray(n.tags) ? n.tags : []).filter((id) => valid.has(id));
  n.keywords = [];
  return n;
}

async function saveNote(note) {
  if (isCloudMode()) {
    await upsertCloudNote(note);
    const idx = state.cloudNotes.findIndex((n) => n.id === note.id);
    if (idx >= 0) state.cloudNotes[idx] = note;
    else state.cloudNotes.push(note);
    rebuildNotes();
    return;
  }
  const store = readStore();
  const isSeed = state.seedNotes.some((n) => n.id === note.id);

  if (isSeed) {
    store.overrides[note.id] = note;
    store.deleted = store.deleted.filter((id) => id !== note.id);
  } else {
    const idx = store.custom.findIndex((n) => n.id === note.id);
    if (idx >= 0) store.custom[idx] = note;
    else store.custom.push(note);
  }

  writeStore(store);
  rebuildNotes();
}

async function deleteNote(noteId) {
  if (isCloudMode()) {
    const inCloud = state.cloudNotes.some((n) => n.id === noteId);
    if (inCloud) {
      await deleteCloudNote(noteId);
      state.cloudNotes = state.cloudNotes.filter((n) => n.id !== noteId);
    }
    if (state.seedNotes.some((n) => n.id === noteId)) {
      const store = readStore();
      if (!store.deleted.includes(noteId)) store.deleted.push(noteId);
      writeStore(store);
    }
    rebuildNotes();
    return;
  }
  const store = readStore();
  const isSeed = state.seedNotes.some((n) => n.id === noteId);

  if (isSeed) {
    if (!store.deleted.includes(noteId)) store.deleted.push(noteId);
    delete store.overrides[noteId];
  } else {
    store.custom = store.custom.filter((n) => n.id !== noteId);
  }

  writeStore(store);
  rebuildNotes();
}

async function saveEntity(kind, entity) {
  if (isCloudMode()) {
    await upsertCloudEntity(kind, entity);
    const list =
      kind === "category" ? state.cloudCategories : state.cloudTags;
    const idx = list.findIndex((e) => e.id === entity.id);
    if (idx >= 0) list[idx] = entity;
    else list.push(entity);
    rebuildTaxonomy();
    return;
  }
  const store = readStore();
  const bucket = kind === "category" ? store.categories : store.tags;
  const seedList = kind === "category" ? state.seedCategories : state.seedTags;
  const isSeed = seedList.some((e) => e.id === entity.id);

  if (isSeed) {
    bucket.overrides[entity.id] = entity;
    bucket.deleted = bucket.deleted.filter((id) => id !== entity.id);
  } else {
    const idx = bucket.custom.findIndex((e) => e.id === entity.id);
    if (idx >= 0) bucket.custom[idx] = entity;
    else bucket.custom.push(entity);
  }

  writeStore(store);
  rebuildTaxonomy();
}

async function deleteEntity(kind, entityId) {
  if (isCloudMode()) {
    await stripEntityFromCloudNotes(kind, entityId);
    await deleteCloudEntity(kind, entityId);
    if (kind === "category") {
      state.cloudCategories = state.cloudCategories.filter((e) => e.id !== entityId);
    } else {
      state.cloudTags = state.cloudTags.filter((e) => e.id !== entityId);
    }
    state.cloudNotes = await fetchCloudNotes();
    rebuildTaxonomy();
    rebuildNotes();
    return;
  }
  const store = readStore();
  const bucket = kind === "category" ? store.categories : store.tags;
  const seedList = kind === "category" ? state.seedCategories : state.seedTags;
  const isSeed = seedList.some((e) => e.id === entityId);

  const existing =
    seedList.find((e) => e.id === entityId) ||
    bucket.custom.find((e) => e.id === entityId) ||
    bucket.overrides[entityId] ||
    (kind === "category" ? getCategoryInfo(entityId) : getTagInfo(entityId));
  const removedName = existing?.name;

  if (isSeed) {
    if (!bucket.deleted.includes(entityId)) bucket.deleted.push(entityId);
    delete bucket.overrides[entityId];
  } else {
    bucket.custom = bucket.custom.filter((e) => e.id !== entityId);
  }

  const strip = (note) => {
    const next = { ...note };
    if (kind === "category") {
      next.categories = (note.categories || []).filter((id) => id !== entityId);
    } else {
      next.tags = (note.tags || []).filter((id) => id !== entityId);
      if (removedName) {
        next.keywords = (note.keywords || []).filter((name) => name !== removedName);
      }
    }
    return next;
  };

  store.custom = store.custom.map(strip);
  for (const id of Object.keys(store.overrides)) {
    store.overrides[id] = strip(store.overrides[id]);
  }

  for (const seed of state.seedNotes) {
    if (store.overrides[seed.id]) continue;
    const normalized = normalizeNoteTags({ ...seed });
    const uses =
      kind === "category"
        ? (seed.categories || []).includes(entityId)
        : noteTagIds(normalized).includes(entityId);
    if (uses) store.overrides[seed.id] = strip(normalized);
  }

  writeStore(store);
  rebuildTaxonomy();
  rebuildNotes();
}
// ── 資料載入 ──────────────────────────────────────────

async function loadData() {
  const [books, notesData] = await Promise.all([
    fetch("data/books.json").then((r) => r.json()),
    fetch("data/notes.json").then((r) => r.json()),
  ]);
  state.books = books;
  state.seedCategories = notesData.categories;
  state.seedNotes = notesData.notes;
  state.seedTags = [];

  // 一次性清除舊的自動產生標籤
  if (localStorage.getItem("bible-tags-cleared-v1") !== "1") {
    const store = readStore();
    store.tags = emptyEntityStore();
    for (const note of store.custom) {
      note.tags = [];
      note.keywords = [];
    }
    for (const id of Object.keys(store.overrides)) {
      store.overrides[id] = {
        ...store.overrides[id],
        tags: [],
        keywords: [],
      };
    }
    writeStore(store);
    localStorage.setItem("bible-tags-cleared-v1", "1");
  }

  rebuildTaxonomy();
  rebuildNotes();
}

async function loadChapter(bookId, chapter) {
  const key = `${bookId}-${chapter}`;
  if (state.chapterCache[key]) return state.chapterCache[key];

  try {
    const res = await fetch(`data/chapters/${key}.json`);
    if (!res.ok) return null;
    const data = await res.json();
    state.chapterCache[key] = data;
    return data;
  } catch {
    return null;
  }
}

// ── 工具函式 ──────────────────────────────────────────

function getBook(bookId) {
  return state.books.find((b) => b.id === bookId);
}

function getCategoryInfo(id) {
  return state.categories.find((c) => c.id === id);
}

function getTagInfo(id) {
  return state.tags.find((t) => t.id === id);
}

function noteTagIds(note) {
  return Array.isArray(note.tags) ? note.tags : [];
}

function formatRef(ref) {
  const book = getBook(ref.book);
  const name = book ? book.name : ref.book;
  const vStart = ref.verseStart;
  const vEnd = ref.verseEnd;
  if (vStart && vEnd && vStart !== vEnd) {
    return `${name} ${ref.chapter}:${vStart}-${vEnd}`;
  }
  if (vStart) return `${name} ${ref.chapter}:${vStart}`;
  return `${name} ${ref.chapter}章`;
}

function bookOrderIndex(bookId) {
  const idx = state.books.findIndex((b) => b.id === bookId);
  return idx >= 0 ? idx : 9999;
}

function sortReferences(refs) {
  return [...(refs || [])].sort((a, b) => {
    const byBook = bookOrderIndex(a.book) - bookOrderIndex(b.book);
    if (byBook !== 0) return byBook;
    const byChapter = (a.chapter || 0) - (b.chapter || 0);
    if (byChapter !== 0) return byChapter;
    return (a.verseStart ?? 0) - (b.verseStart ?? 0);
  });
}

function noteMatchesChapter(note, bookId, chapter) {
  return note.references.some(
    (r) => r.book === bookId && r.chapter === chapter
  );
}

function noteMatchesVerse(note, bookId, chapter, verse) {
  return note.references.some((r) => {
    if (r.book !== bookId || r.chapter !== chapter) return false;
    if (!r.verseStart) return true;
    const end = r.verseEnd || r.verseStart;
    return verse >= r.verseStart && verse <= end;
  });
}

function chaptersWithNotes(bookId) {
  const chapters = new Set();
  for (const note of state.notes) {
    for (const ref of note.references) {
      if (ref.book === bookId) chapters.add(ref.chapter);
    }
  }
  return chapters;
}

function filterNotes(notes) {
  let result = notes;

  if (state.activeCategories.size > 0) {
    result = result.filter((n) =>
      (n.categories || []).some((c) => state.activeCategories.has(c))
    );
  }

  if (state.activeTags.size > 0) {
    result = result.filter((n) =>
      noteTagIds(n).some((t) => state.activeTags.has(t))
    );
  }

  const q = state.searchQuery.trim().toLowerCase();
  if (q) {
    result = result.filter((n) => {
      const inTitle = n.title.toLowerCase().includes(q);
      const inContent = n.content.toLowerCase().includes(q);
      const inTags = noteTagIds(n).some((id) => {
        const t = getTagInfo(id);
        return t && t.name.toLowerCase().includes(q);
      });
      const inCats = (n.categories || []).some((id) => {
        const c = getCategoryInfo(id);
        return c && c.name.toLowerCase().includes(q);
      });
      const inRefs = n.references.some((r) => {
        const book = getBook(r.book);
        return book && book.name.toLowerCase().includes(q);
      });
      return inTitle || inContent || inTags || inCats || inRefs;
    });
  }

  return result;
}

function afterDataChange() {
  rebuildTaxonomy();
  rebuildNotes();
  for (const id of [...state.activeCategories]) {
    if (!getCategoryInfo(id)) state.activeCategories.delete(id);
  }
  for (const id of [...state.activeTags]) {
    if (!getTagInfo(id)) state.activeTags.delete(id);
  }
  renderFilters();
  if (state.currentBook) renderChapterNav();
  if (state.currentBook && state.currentChapter) renderScripture();
  refreshNotesViews();
  if (state.manageKind) renderManageList();
  updateAuthUI();
}

// ── 渲染：書卷列表 ────────────────────────────────────

function renderBookList(filterText = "") {
  const otList = $("#book-list-ot");
  const ntList = $("#book-list-nt");
  otList.innerHTML = "";
  ntList.innerHTML = "";
  const q = filterText.trim().toLowerCase();

  for (const book of state.books) {
    if (
      q &&
      !book.name.toLowerCase().includes(q) &&
      !book.abbr.toLowerCase().includes(q) &&
      !book.id.toLowerCase().includes(q)
    ) {
      continue;
    }
    const li = document.createElement("li");
    const btn = document.createElement("button");
    btn.className = "book-btn";
    btn.textContent = book.name;
    btn.dataset.book = book.id;
    if (state.currentBook === book.id) btn.classList.add("active");
    btn.addEventListener("click", () => selectBook(book.id));
    li.appendChild(btn);
    (book.testament === "ot" ? otList : ntList).appendChild(li);
  }
}

function selectBook(bookId) {
  state.currentBook = bookId;
  state.currentChapter = null;
  closeNoteDetailPanel();
  const filter = $("#book-filter")?.value || "";
  renderBookList(filter);
  renderChapterNav();
  renderScripture();
  renderRelatedNotes();
  updateURL();
}

function renderChapterNav() {
  const nav = $("#chapter-nav");
  nav.innerHTML = "";
  if (!state.currentBook) return;

  const book = getBook(state.currentBook);
  const notedChapters = chaptersWithNotes(state.currentBook);

  for (let i = 1; i <= book.chapters; i++) {
    const btn = document.createElement("button");
    btn.className = "chapter-btn";
    btn.textContent = i;
    btn.dataset.chapter = i;
    if (notedChapters.has(i)) btn.classList.add("has-notes");
    if (state.currentChapter === i) btn.classList.add("active");
    btn.addEventListener("click", () => selectChapter(i));
    nav.appendChild(btn);
  }
}

async function selectChapter(chapter) {
  state.currentChapter = chapter;
  closeNoteDetailPanel();
  renderChapterNav();
  await renderScripture();
  renderRelatedNotes();
  updateURL();
}

async function renderScripture() {
  const container = $("#scripture-content");
  const title = $("#chapter-title");

  if (!state.currentBook) {
    title.textContent = "請選擇書卷與章";
    container.innerHTML =
      '<p class="placeholder">從左側選擇書卷，再點選章節開始閱讀。</p>';
    return;
  }

  const book = getBook(state.currentBook);

  if (!state.currentChapter) {
    title.textContent = book.name;
    container.innerHTML =
      '<p class="placeholder">請點選上方章節數字開始閱讀。</p>';
    return;
  }

  title.textContent = `${book.name} 第 ${state.currentChapter} 章`;
  container.innerHTML = '<p class="placeholder">載入中…</p>';

  const data = await loadChapter(state.currentBook, state.currentChapter);

  if (!data) {
    container.innerHTML = `<div class="no-text-notice">
      <p>此章節經文尚未匯入。</p>
    </div>`;
    return;
  }

  const html = data.verses
    .map((v) => {
      const hasNote = state.notes.some((n) =>
        noteMatchesVerse(n, state.currentBook, state.currentChapter, v.n)
      );
      return `<p class="verse${hasNote ? " has-note" : ""}" data-verse="${v.n}">
        <span class="verse-num">${v.n}</span>${escapeHtml(v.text)}
      </p>`;
    })
    .join("");

  container.innerHTML = html;

  container.querySelectorAll(".verse.has-note").forEach((el) => {
    el.style.cursor = "pointer";
    el.addEventListener("click", () => {
      const verse = parseInt(el.dataset.verse, 10);
      const related = state.notes.filter((n) =>
        noteMatchesVerse(n, state.currentBook, state.currentChapter, verse)
      );
      setActiveVerse(verse);
      if (related.length === 1) {
        showNoteDetailInPanel(related[0]);
      } else if (related.length > 1) {
        showNotesListInPanel(related);
      }
    });
  });
}

// ── 渲染：筆記卡片 ────────────────────────────────────

function renderMetaTags(note) {
  const cats = (note.categories || [])
    .map((c) => {
      const info = getCategoryInfo(c);
      if (!info) return "";
      return `<span class="tag tag-category">${escapeHtml(info.name)}</span>`;
    })
    .join("");

  const tags = noteTagIds(note)
    .map((id) => {
      const info = getTagInfo(id);
      if (!info) return "";
      return `<span class="tag tag-label">${escapeHtml(info.name)}</span>`;
    })
    .join("");

  return { cats, tags };
}

function createNoteCard(note, { openInPanel = false } = {}) {
  const card = document.createElement("article");
  card.className = "note-card";
  card.dataset.id = note.id;
  const { cats, tags } = renderMetaTags(note);
  const refs = sortReferences(note.references).map((r) => formatRef(r)).join(" · ");

  card.innerHTML = `
    <h3>${escapeHtml(note.title)}</h3>
    <p class="note-excerpt">${escapeHtml(note.content)}</p>
    <div class="note-meta">
      <span class="note-ref">${escapeHtml(refs)}</span>
      ${cats}${tags}
      <span class="note-date">${escapeHtml(note.createdAt || note.updatedAt)}</span>
    </div>
  `;

  card.addEventListener("click", () => {
    if (openInPanel || state.currentView === "bible") {
      showNoteDetailInPanel(note);
    } else {
      openNoteModal(note);
    }
  });
  return card;
}

function setActiveVerse(verseNum) {
  $$("#scripture-content .verse.is-active").forEach((el) =>
    el.classList.remove("is-active")
  );
  if (verseNum == null) return;
  const el = $(`#scripture-content .verse[data-verse="${verseNum}"]`);
  if (el) el.classList.add("is-active");
}

function showNotesListInPanel(notes) {
  const sidebar = $("#sidebar-notes");
  const list = $("#related-notes");
  const detail = $("#note-detail-panel");
  const countEl = $("#related-count");
  sidebar?.classList.remove("showing-detail");
  if (detail) detail.hidden = true;
  list.hidden = false;
  list.innerHTML = "";
  countEl.textContent = notes.length;
  if (!notes.length) {
    list.innerHTML = '<p class="empty-notes">此節尚無筆記</p>';
    return;
  }
  notes.forEach((n) => list.appendChild(createNoteCard(n, { openInPanel: true })));
}

function showNoteDetailInPanel(note) {
  const sidebar = $("#sidebar-notes");
  const detail = $("#note-detail-panel");
  const content = $("#note-detail-content");
  if (!sidebar || !detail || !content) {
    openNoteModal(note);
    return;
  }

  const { cats, tags } = renderMetaTags(note);
  const refs = sortReferences(note.references)
    .map(
      (r) =>
        `<button type="button" class="ref-link" data-book="${r.book}" data-chapter="${r.chapter}">${escapeHtml(formatRef(r))}</button>`
    )
    .join("");

  content.innerHTML = `
    <h2>${escapeHtml(note.title)}</h2>
    <div class="note-refs">${refs}</div>
    <p class="note-body">${escapeHtml(note.content)}</p>
    <div class="note-meta">${cats} ${tags}<span class="note-date">${escapeHtml(note.createdAt || note.updatedAt)}</span></div>
    <div class="modal-actions">
      <button type="button" class="btn-secondary" id="btn-panel-edit-note">編輯</button>
      <button type="button" class="btn-danger" id="btn-panel-delete-note">刪除</button>
    </div>
  `;

  content.querySelectorAll(".ref-link").forEach((link) => {
    link.addEventListener("click", () => {
      switchView("bible");
      selectBook(link.dataset.book);
      selectChapter(parseInt(link.dataset.chapter, 10));
    });
  });

  $("#btn-panel-edit-note")?.addEventListener("click", () => {
    openNoteForm(note);
  });

  $("#btn-panel-delete-note")?.addEventListener("click", async () => {
    if (!confirm(`確定刪除「${note.title}」？`)) return;
    try {
      await deleteNote(note.id);
      closeNoteDetailPanel();
      afterDataChange();
    } catch (err) {
      toastError(err);
    }
  });

  sidebar.classList.add("showing-detail");
  detail.hidden = false;
  $("#related-notes").hidden = true;
}

function closeNoteDetailPanel() {
  const sidebar = $("#sidebar-notes");
  const detail = $("#note-detail-panel");
  sidebar?.classList.remove("showing-detail");
  if (detail) {
    detail.hidden = true;
    $("#note-detail-content").innerHTML = "";
  }
  const list = $("#related-notes");
  if (list) list.hidden = false;
  setActiveVerse(null);
}

function renderRelatedNotes(overrideNotes) {
  closeNoteDetailPanel();
  const container = $("#related-notes");
  const countEl = $("#related-count");
  container.innerHTML = "";

  if (!state.currentBook || !state.currentChapter) {
    countEl.textContent = "0";
    container.innerHTML = '<p class="empty-notes">選擇章節後顯示相關筆記</p>';
    return;
  }

  let notes =
    overrideNotes ||
    state.notes.filter((n) =>
      noteMatchesChapter(n, state.currentBook, state.currentChapter)
    );

  notes = filterNotes(notes);
  countEl.textContent = notes.length;

  if (notes.length === 0) {
    container.innerHTML = '<p class="empty-notes">本章尚無符合條件的筆記</p>';
    return;
  }

  notes.forEach((n) =>
    container.appendChild(createNoteCard(n, { openInPanel: true }))
  );
}

function renderAllNotes() {
  const container = $("#all-notes");
  const countEl = $("#notes-result-count");
  container.innerHTML = "";

  const notes = filterNotes(state.notes);
  countEl.textContent = `共 ${notes.length} 則筆記`;

  if (notes.length === 0) {
    container.innerHTML =
      '<p class="empty-notes">找不到符合條件的筆記，請調整搜尋、分類或標籤篩選。</p>';
    return;
  }

  notes
    .slice()
    .sort((a, b) =>
      (b.createdAt || b.updatedAt || "").localeCompare(a.createdAt || a.updatedAt || "")
    )
    .forEach((n) => container.appendChild(createNoteCard(n)));
}

// ── 篩選 chips ────────────────────────────────────────

function renderFilters() {
  renderChipRow({
    container: $("#category-filters"),
    items: state.categories,
    activeSet: state.activeCategories,
    chipClass: "category-chip",
    dataAttr: "category",
    onToggle: toggleCategory,
    onClear: () => {
      state.activeCategories.clear();
      updateChipStyles("category");
      refreshNotesViews();
    },
  });

  renderChipRow({
    container: $("#tag-filters"),
    items: state.tags,
    activeSet: state.activeTags,
    chipClass: "tag-chip",
    dataAttr: "tag",
    onToggle: toggleTag,
    onClear: () => {
      state.activeTags.clear();
      updateChipStyles("tag");
      refreshNotesViews();
    },
  });

  updateChipStyles("category");
  updateChipStyles("tag");
}

function renderChipRow({ container, items, activeSet, chipClass, dataAttr, onToggle, onClear }) {
  container.innerHTML = "";

  const allBtn = document.createElement("button");
  allBtn.className = `${chipClass} active`;
  allBtn.textContent = "全部";
  allBtn.dataset[dataAttr] = "";
  allBtn.addEventListener("click", onClear);
  container.appendChild(allBtn);

  for (const item of items) {
    const btn = document.createElement("button");
    btn.className = chipClass;
    btn.textContent = item.name;
    btn.dataset[dataAttr] = item.id;
    btn.addEventListener("click", () => onToggle(item.id));
    container.appendChild(btn);
  }
}

function toggleCategory(id) {
  if (state.activeCategories.has(id)) state.activeCategories.delete(id);
  else state.activeCategories.add(id);
  updateChipStyles("category");
  refreshNotesViews();
}

function toggleTag(id) {
  if (state.activeTags.has(id)) state.activeTags.delete(id);
  else state.activeTags.add(id);
  updateChipStyles("tag");
  refreshNotesViews();
}

function updateChipStyles(kind) {
  const chipClass = kind === "category" ? ".category-chip" : ".tag-chip";
  const dataAttr = kind === "category" ? "category" : "tag";
  const activeSet = kind === "category" ? state.activeCategories : state.activeTags;

  $$(chipClass).forEach((chip) => {
    const id = chip.dataset[dataAttr];
    if (!id) {
      chip.classList.toggle("active", activeSet.size === 0);
      return;
    }
    chip.classList.toggle("active", activeSet.has(id));
  });
}

function refreshNotesViews() {
  if (state.currentView === "bible") renderRelatedNotes();
  if (state.currentView === "notes") renderAllNotes();
}

// ── Modal：詳情 ───────────────────────────────────────

function openNoteModal(note) {
  const modal = $("#note-modal");
  const content = $("#modal-content");
  const { cats, tags } = renderMetaTags(note);

  const refs = sortReferences(note.references)
    .map(
      (r) =>
        `<button type="button" class="ref-link" data-book="${r.book}" data-chapter="${r.chapter}">${escapeHtml(formatRef(r))}</button>`
    )
    .join("");

  content.innerHTML = `
    <div class="modal-content">
      <h2>${escapeHtml(note.title)}</h2>
      <div class="note-refs">${refs}</div>
      <p class="note-body">${escapeHtml(note.content).replace(/\n/g, "<br>")}</p>
      <div class="note-meta">${cats} ${tags}<span class="note-date">${escapeHtml(note.createdAt || note.updatedAt)}</span></div>
      <div class="modal-actions">
        <button type="button" class="btn-secondary" id="btn-edit-note">編輯</button>
        <button type="button" class="btn-danger" id="btn-delete-note">刪除</button>
      </div>
      <p class="storage-hint">筆記儲存在此瀏覽器的 localStorage</p>
    </div>
  `;

  content.querySelectorAll(".ref-link").forEach((link) => {
    link.addEventListener("click", () => {
      modal.close();
      switchView("bible");
      selectBook(link.dataset.book);
      selectChapter(parseInt(link.dataset.chapter, 10));
    });
  });

  $("#btn-edit-note").addEventListener("click", () => {
    modal.close();
    openNoteForm(note);
  });

  $("#btn-delete-note").addEventListener("click", async () => {
    if (!confirm(`確定刪除「${note.title}」？`)) return;
    try {
      await deleteNote(note.id);
      modal.close();
      afterDataChange();
    } catch (err) {
      toastError(err);
    }
  });

  modal.showModal();
}

// ── Modal：筆記表單 ───────────────────────────────────

function bookOptionsHtml(selectedId) {
  return state.books
    .map(
      (b) =>
        `<option value="${b.id}"${b.id === selectedId ? " selected" : ""}>${escapeHtml(b.name)}（${escapeHtml(b.abbr)}）</option>`
    )
    .join("");
}

function syncRefRowChapterMax(row) {
  const bookSelect = row.querySelector(".ref-book");
  const chapterInput = row.querySelector(".ref-chapter");
  const book = getBook(bookSelect.value);
  if (book) {
    chapterInput.max = book.chapters;
    if (parseInt(chapterInput.value, 10) > book.chapters) {
      chapterInput.value = book.chapters;
    }
  }
}

function createRefRow(ref = {}) {
  const row = document.createElement("div");
  row.className = "form-ref-row";
  const bookId = ref.book || state.currentBook || state.books[0]?.id;
  const chapter = ref.chapter || state.currentChapter || 1;
  row.innerHTML = `
    <div class="form-row">
      <label class="form-field grow">
        <span>書卷</span>
        <select class="ref-book" required>${bookOptionsHtml(bookId)}</select>
      </label>
      <label class="form-field">
        <span>章</span>
        <input type="number" class="ref-chapter" required min="1" max="150" value="${chapter}" />
      </label>
      <label class="form-field">
        <span>節起</span>
        <input type="number" class="ref-verse-start" min="1" max="176" placeholder="可空" value="${ref.verseStart || ""}" />
      </label>
      <label class="form-field">
        <span>節迄</span>
        <input type="number" class="ref-verse-end" min="1" max="176" placeholder="可空" value="${ref.verseEnd || ""}" />
      </label>
      <button type="button" class="btn-remove-ref" title="移除此段經文" aria-label="移除此段經文">×</button>
    </div>
  `;
  row.querySelector(".ref-book").addEventListener("change", () => syncRefRowChapterMax(row));
  row.querySelector(".btn-remove-ref").addEventListener("click", () => {
    const list = $("#form-references-list");
    if (list.children.length <= 1) return;
    row.remove();
    updateRemoveRefButtons();
  });
  syncRefRowChapterMax(row);
  return row;
}

function updateRemoveRefButtons() {
  const rows = $$("#form-references-list .form-ref-row");
  rows.forEach((row) => {
    const btn = row.querySelector(".btn-remove-ref");
    btn.disabled = rows.length <= 1;
    btn.hidden = rows.length <= 1;
  });
}

function renderFormReferences(refs) {
  const list = $("#form-references-list");
  list.innerHTML = "";
  const items = refs?.length ? refs : [{}];
  items.forEach((ref) => list.appendChild(createRefRow(ref)));
  updateRemoveRefButtons();
}

function addFormReference(defaults = {}) {
  $("#form-references-list").appendChild(createRefRow(defaults));
  updateRemoveRefButtons();
}

function collectFormReferences() {
  const rows = $$("#form-references-list .form-ref-row");
  const references = [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const bookId = row.querySelector(".ref-book").value;
    const chapter = parseInt(row.querySelector(".ref-chapter").value, 10);
    const verseStartRaw = row.querySelector(".ref-verse-start").value;
    const verseEndRaw = row.querySelector(".ref-verse-end").value;

    if (!bookId || !getBook(bookId)) {
      throw new Error(`第 ${i + 1} 段：請選擇書卷`);
    }
    if (!chapter || chapter < 1) {
      throw new Error(`第 ${i + 1} 段：請填寫正確章節`);
    }
    const book = getBook(bookId);
    if (chapter > book.chapters) {
      throw new Error(`第 ${i + 1} 段：${book.name} 只有 ${book.chapters} 章`);
    }

    let verseStart = verseStartRaw ? parseInt(verseStartRaw, 10) : null;
    let verseEnd = verseEndRaw ? parseInt(verseEndRaw, 10) : null;
    if (verseStart && !verseEnd) verseEnd = verseStart;
    if (verseEnd && !verseStart) verseStart = verseEnd;
    if (verseStart && verseEnd && verseEnd < verseStart) {
      throw new Error(`第 ${i + 1} 段：節迄不可小於節起`);
    }

    references.push({
      book: bookId,
      chapter,
      ...(verseStart ? { verseStart, verseEnd } : {}),
    });
  }
  if (!references.length) throw new Error("請至少新增一段經文");
  return sortReferences(references);
}

function populateFormCheckboxes(containerId, items, selected, nameAttr) {
  const box = $(containerId);
  if (!items.length) {
    box.innerHTML = '<p class="empty-notes" style="padding:0">尚無項目，可在下方直接新增。</p>';
    return;
  }
  box.innerHTML = items
    .map(
      (item) => `
      <label>
        <input type="checkbox" name="${nameAttr}" value="${item.id}" ${selected.includes(item.id) ? "checked" : ""} />
        ${escapeHtml(item.name)}
      </label>`
    )
    .join("");
}

function getCheckedIds(containerSel, nameAttr) {
  return [...$$(`${containerSel} input[name="${nameAttr}"]:checked`)].map(
    (el) => el.value
  );
}

function refreshFormTaxonomy(kind, newlySelectedId = null) {
  if (kind === "category") {
    const selected = getCheckedIds("#form-categories", "category");
    if (newlySelectedId && !selected.includes(newlySelectedId)) {
      selected.push(newlySelectedId);
    }
    populateFormCheckboxes("#form-categories", state.categories, selected, "category");
  } else {
    const selected = getCheckedIds("#form-tags", "tag");
    if (newlySelectedId && !selected.includes(newlySelectedId)) {
      selected.push(newlySelectedId);
    }
    populateFormCheckboxes("#form-tags", state.tags, selected, "tag");
  }
  renderFilters();
}

async function addInlineEntity(kind) {
  const isCat = kind === "category";
  const nameInput = $(isCat ? "#inline-cat-name" : "#inline-tag-name");
  const name = nameInput.value.trim();
  const errEl = $("#form-error");

  if (!name) {
    errEl.textContent = isCat ? "請輸入分類名稱" : "請輸入標籤名稱";
    errEl.hidden = false;
    nameInput.focus();
    return;
  }

  const list = isCat ? state.categories : state.tags;
  if (list.some((x) => x.name === name)) {
    errEl.textContent = "名稱已存在";
    errEl.hidden = false;
    return;
  }

  const entity = {
    id: uid(isCat ? "cat" : "tag"),
    name,
    color: ENTITY_COLOR,
  };
  try {
    await saveEntity(kind, entity);
    nameInput.value = "";
    errEl.hidden = true;
    refreshFormTaxonomy(kind, entity.id);
  } catch (err) {
    errEl.textContent = err.message || "新增失敗";
    errEl.hidden = false;
  }
}

function openNoteForm(note = null, defaults = {}) {
  state.editingNoteId = note ? note.id : null;
  $("#form-modal-title").textContent = note ? "編輯筆記" : "新增筆記";
  $("#form-error").hidden = true;
  $("#form-error").textContent = "";

  const refs = note?.references?.length
    ? sortReferences(note.references)
    : defaults.book
      ? [
          {
            book: defaults.book,
            chapter: defaults.chapter || state.currentChapter || 1,
            ...(defaults.verseStart
              ? { verseStart: defaults.verseStart, verseEnd: defaults.verseEnd }
              : {}),
          },
        ]
      : [
          {
            book: state.currentBook || state.books[0]?.id,
            chapter: state.currentChapter || 1,
            ...(defaults.verseStart
              ? { verseStart: defaults.verseStart, verseEnd: defaults.verseEnd }
              : {}),
          },
        ];

  $("#form-note-id").value = note?.id || "";
  $("#form-title").value = note?.title || "";
  $("#form-content").value = note?.content || "";
  renderFormReferences(refs);
  $("#form-date").value = note?.createdAt || defaults.createdAt || todayISO();
  $("#inline-cat-name").value = "";
  $("#inline-tag-name").value = "";

  populateFormCheckboxes(
    "#form-categories",
    state.categories,
    note?.categories || defaults.categories || [],
    "category"
  );
  populateFormCheckboxes(
    "#form-tags",
    state.tags,
    note ? noteTagIds(note) : defaults.tags || [],
    "tag"
  );

  $("#note-form-modal").showModal();
  $("#form-title").focus();
}

function closeNoteForm() {
  $("#note-form-modal").close();
  state.editingNoteId = null;
}

function collectFormNote() {
  const title = $("#form-title").value.trim();
  const content = $("#form-content").value.trim();
  const date = $("#form-date").value;
  const categories = getCheckedIds("#form-categories", "category");
  const tags = getCheckedIds("#form-tags", "tag");

  if (!title) throw new Error("請填寫標題");
  if (!content) throw new Error("請填寫內容");
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new Error("請選擇有效日期");
  }

  const references = collectFormReferences();

  const keywords = tags
    .map((id) => getTagInfo(id)?.name)
    .filter(Boolean);

  return {
    id: state.editingNoteId || uid("note"),
    title,
    content,
    references,
    categories,
    tags,
    keywords,
    createdAt: date,
    updatedAt: todayISO(),
  };
}

function setupNoteForm() {
  $("#btn-add-reference").addEventListener("click", () => {
    addFormReference({
      book: state.currentBook || state.books[0]?.id,
      chapter: state.currentChapter || 1,
    });
  });

  $("#inline-cat-add").addEventListener("click", () => addInlineEntity("category"));
  $("#inline-tag-add").addEventListener("click", () => addInlineEntity("tag"));

  $("#inline-cat-name").addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      addInlineEntity("category");
    }
  });
  $("#inline-tag-name").addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      addInlineEntity("tag");
    }
  });

  $("#note-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = $("#form-error");
    try {
      const note = collectFormNote();
      await saveNote(note);
      closeNoteForm();
      afterDataChange();
      switchView("bible");
      selectBook(note.references[0].book);
      selectChapter(note.references[0].chapter);
    } catch (err) {
      errEl.textContent = err.message || "儲存失敗";
      errEl.hidden = false;
    }
  });

  $("#form-cancel").addEventListener("click", closeNoteForm);
  $("#form-modal-close").addEventListener("click", closeNoteForm);
  $("#note-form-modal").addEventListener("click", (e) => {
    if (e.target === $("#note-form-modal")) closeNoteForm();
  });
}

// ── 管理分類／標籤 ────────────────────────────────────

function openManageModal(kind) {
  state.manageKind = kind;
  $("#manage-modal-title").textContent =
    kind === "category" ? "管理分類" : "管理標籤";
  $("#btn-manage-add").textContent =
    kind === "category" ? "＋ 新增分類" : "＋ 新增標籤";
  renderManageList();
  $("#manage-modal").showModal();
}

function closeManageModal() {
  $("#manage-modal").close();
  state.manageKind = null;
}

function renderManageList() {
  const list = $("#manage-list");
  const items = state.manageKind === "category" ? state.categories : state.tags;
  if (!items.length) {
    list.innerHTML = '<p class="empty-notes">尚無項目，點上方按鈕新增。</p>';
    return;
  }

  list.innerHTML = items
    .map(
      (item) => `
      <div class="manage-item" data-id="${item.id}">
        <span class="manage-item-name">${escapeHtml(item.name)}</span>
        <div class="manage-item-actions">
          <button type="button" class="btn-secondary btn-edit-meta">編輯</button>
          <button type="button" class="btn-danger btn-delete-meta">刪除</button>
        </div>
      </div>`
    )
    .join("");

  list.querySelectorAll(".manage-item").forEach((row) => {
    const id = row.dataset.id;
    const item = items.find((x) => x.id === id);
    row.querySelector(".btn-edit-meta").addEventListener("click", () => {
      openMetaForm(state.manageKind, item);
    });
    row.querySelector(".btn-delete-meta").addEventListener("click", async () => {
      const label = state.manageKind === "category" ? "分類" : "標籤";
      if (!confirm(`確定刪除${label}「${item.name}」？相關筆記上的標記也會移除。`)) return;
      try {
        await deleteEntity(state.manageKind, id);
        afterDataChange();
      } catch (err) {
        toastError(err);
      }
    });
  });
}

function openMetaForm(kind, entity = null) {
  state.editingMetaId = entity ? entity.id : null;
  $("#meta-form-kind").value = kind;
  $("#meta-form-id").value = entity?.id || "";
  $("#meta-form-title").textContent = entity
    ? kind === "category"
      ? "編輯分類"
      : "編輯標籤"
    : kind === "category"
      ? "新增分類"
      : "新增標籤";
  $("#meta-form-name").value = entity?.name || "";
  $("#meta-form-error").hidden = true;
  $("#meta-form-error").textContent = "";
  $("#meta-form-modal").showModal();
  $("#meta-form-name").focus();
}

function closeMetaForm() {
  $("#meta-form-modal").close();
  state.editingMetaId = null;
}

function setupManageForms() {
  $("#btn-manage-categories").addEventListener("click", () =>
    openManageModal("category")
  );
  $("#btn-manage-tags").addEventListener("click", () => openManageModal("tag"));
  $("#manage-modal-close").addEventListener("click", closeManageModal);
  $("#manage-modal").addEventListener("click", (e) => {
    if (e.target === $("#manage-modal")) closeManageModal();
  });
  $("#btn-manage-add").addEventListener("click", () => {
    openMetaForm(state.manageKind);
  });

  $("#meta-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = $("#meta-form-error");
    try {
      const kind = $("#meta-form-kind").value;
      const name = $("#meta-form-name").value.trim();
      if (!name) throw new Error("請填寫名稱");

      const list = kind === "category" ? state.categories : state.tags;
      const duplicate = list.find(
        (x) => x.name === name && x.id !== state.editingMetaId
      );
      if (duplicate) throw new Error("名稱已存在");

      const entity = {
        id: state.editingMetaId || uid(kind === "category" ? "cat" : "tag"),
        name,
        color: ENTITY_COLOR,
      };
      await saveEntity(kind, entity);
      closeMetaForm();
      afterDataChange();
    } catch (err) {
      errEl.textContent = err.message || "儲存失敗";
      errEl.hidden = false;
    }
  });

  $("#meta-form-cancel").addEventListener("click", closeMetaForm);
  $("#meta-form-close").addEventListener("click", closeMetaForm);
  $("#meta-form-modal").addEventListener("click", (e) => {
    if (e.target === $("#meta-form-modal")) closeMetaForm();
  });
}

// ── 視圖／搜尋／URL ───────────────────────────────────

function switchView(view) {
  state.currentView = view;
  $$(".view").forEach((v) => v.classList.remove("active"));
  $$(".tab").forEach((t) => {
    const isActive = t.dataset.view === view;
    t.classList.toggle("active", isActive);
    t.setAttribute("aria-selected", isActive);
  });
  $(`#view-${view}`).classList.add("active");
  if (view === "notes") renderAllNotes();
  if (view === "bible") renderRelatedNotes();
}

function setupSearch() {
  const input = $("#search-input");
  const clearBtn = $("#search-clear");

  input.addEventListener("input", () => {
    state.searchQuery = input.value;
    clearBtn.hidden = !input.value;
    refreshNotesViews();
    if (state.searchQuery && state.currentView === "bible") {
      switchView("notes");
    }
  });

  clearBtn.addEventListener("click", () => {
    input.value = "";
    state.searchQuery = "";
    clearBtn.hidden = true;
    refreshNotesViews();
  });
}

const BOOKS_COLLAPSE_KEY = "bible-books-collapsed";

function setBooksSidebarCollapsed(collapsed) {
  const view = $("#view-bible");
  const sidebar = $("#sidebar-books");
  const btn = $("#btn-toggle-books");
  view?.classList.toggle("books-collapsed", collapsed);
  sidebar?.classList.toggle("collapsed", collapsed);
  if (btn) {
    btn.setAttribute("aria-expanded", collapsed ? "false" : "true");
    btn.title = collapsed ? "展開書卷列表" : "收合書卷列表";
    btn.textContent = collapsed ? "›" : "‹";
  }
  localStorage.setItem(BOOKS_COLLAPSE_KEY, collapsed ? "1" : "0");
}

function setupBooksSidebarToggle() {
  const btn = $("#btn-toggle-books");
  if (!btn) return;
  const collapsed = localStorage.getItem(BOOKS_COLLAPSE_KEY) === "1";
  setBooksSidebarCollapsed(collapsed);
  btn.addEventListener("click", () => {
    const next = !$("#sidebar-books")?.classList.contains("collapsed");
    setBooksSidebarCollapsed(next);
  });
}

function updateURL() {
  const params = new URLSearchParams();
  if (state.currentBook) params.set("book", state.currentBook);
  if (state.currentChapter) params.set("chapter", state.currentChapter);
  if (state.currentView !== "bible") params.set("view", state.currentView);
  const qs = params.toString();
  history.replaceState(null, "", qs ? `?${qs}` : location.pathname);
}

function readURL() {
  const params = new URLSearchParams(location.search);
  const book = params.get("book");
  const chapter = params.get("chapter");
  const view = params.get("view");
  if (view === "notes") state.currentView = "notes";
  if (book && getBook(book)) state.currentBook = book;
  if (chapter) state.currentChapter = parseInt(chapter, 10);
}

// ── 登入 UI ───────────────────────────────────────────

/** @type {"login"|"forgot"|"reset"|"change"} */
let authMode = "login";

function setAuthMode(mode) {
  authMode = mode;
  const title = $("#auth-modal-title");
  const hint = $("#auth-hint");
  const emailField = $("#auth-email-field");
  const passField = $("#auth-password-field");
  const pass2Field = $("#auth-password2-field");
  const passInput = $("#auth-password");
  const pass2Input = $("#auth-password2");
  const emailInput = $("#auth-email");
  const passLabel = $("#auth-password-label");
  const submit = $("#auth-submit");
  const forgot = $("#auth-forgot");

  $("#auth-error").hidden = true;
  $("#auth-info").hidden = true;

  // disabled 的欄位不會被 HTML 表單驗證，避免「確認密碼」干擾登入
  const setVisible = (field, input, visible, required = false) => {
    field.hidden = !visible;
    input.disabled = !visible;
    input.required = visible && required;
    if (!visible) input.value = "";
  };

  if (mode === "login") {
    title.textContent = "登入";
    hint.textContent = "登入後，筆記／分類／標籤會同步到雲端。";
    setVisible(emailField, emailInput, true, true);
    setVisible(passField, passInput, true, true);
    setVisible(pass2Field, pass2Input, false);
    passLabel.textContent = "密碼（至少 6 字）";
    passInput.autocomplete = "current-password";
    submit.textContent = "登入";
    forgot.hidden = false;
    forgot.textContent = "忘記密碼";
  } else if (mode === "forgot") {
    title.textContent = "忘記密碼";
    hint.textContent = "輸入帳號 Email，我們會寄重設密碼連結到你的信箱。";
    setVisible(emailField, emailInput, true, true);
    setVisible(passField, passInput, false);
    setVisible(pass2Field, pass2Input, false);
    submit.textContent = "寄出重設信";
    forgot.hidden = false;
    forgot.textContent = "返回登入";
  } else if (mode === "reset") {
    title.textContent = "設定新密碼";
    hint.textContent = "請輸入新密碼（至少 6 字）以完成重設。";
    setVisible(emailField, emailInput, false);
    setVisible(passField, passInput, true, true);
    setVisible(pass2Field, pass2Input, true, true);
    passLabel.textContent = "新密碼（至少 6 字）";
    passInput.autocomplete = "new-password";
    submit.textContent = "儲存新密碼";
    forgot.hidden = true;
  } else if (mode === "change") {
    title.textContent = "更改密碼";
    hint.textContent = "登入狀態下直接設定新密碼。";
    setVisible(emailField, emailInput, false);
    setVisible(passField, passInput, true, true);
    setVisible(pass2Field, pass2Input, true, true);
    passLabel.textContent = "新密碼（至少 6 字）";
    passInput.autocomplete = "new-password";
    submit.textContent = "更新密碼";
    forgot.hidden = true;
  }
}

function openAuthModal(mode = "login") {
  setAuthMode(mode);
  if (mode === "login" || mode === "forgot") {
    $("#auth-email").value = $("#auth-email").value || "";
    $("#auth-password").value = "";
    $("#auth-password2").value = "";
  } else {
    $("#auth-password").value = "";
    $("#auth-password2").value = "";
  }
  $("#auth-modal").showModal();
  if (mode === "forgot" || mode === "login") $("#auth-email").focus();
  else $("#auth-password").focus();
}

function updateAuthUI() {
  const status = $("#auth-status");
  const btn = $("#btn-auth");
  const changeBtn = $("#btn-change-password");
  if (!status || !btn) return;
  if (!supabaseConfigured) {
    status.textContent = "未設定雲端";
    status.classList.remove("online");
    btn.hidden = true;
    if (changeBtn) changeBtn.hidden = true;
    return;
  }
  if (state.user) {
    status.textContent = state.user.email || "已登入";
    status.classList.add("online");
    status.title = "資料同步至 Supabase";
    btn.textContent = "登出";
    if (changeBtn) changeBtn.hidden = false;
  } else {
    status.textContent = "本機模式";
    status.classList.remove("online");
    status.title = "登入後可同步到雲端";
    btn.textContent = "登入";
    if (changeBtn) changeBtn.hidden = true;
  }
}

function setupAuth() {
  const btn = $("#btn-auth");
  const modal = $("#auth-modal");
  if (!btn || !modal) return;

  btn.addEventListener("click", async () => {
    if (state.user) {
      try {
        await signOut();
      } catch (err) {
        toastError(err);
      }
      return;
    }
    openAuthModal("login");
  });

  $("#btn-change-password")?.addEventListener("click", () => {
    if (!state.user) return;
    openAuthModal("change");
  });

  $("#auth-modal-close")?.addEventListener("click", () => modal.close());
  modal.addEventListener("click", (e) => {
    if (e.target === modal) modal.close();
  });

  $("#auth-forgot")?.addEventListener("click", () => {
    if (authMode === "forgot") openAuthModal("login");
    else openAuthModal("forgot");
  });

  $("#auth-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = $("#auth-error");
    const infoEl = $("#auth-info");
    errEl.hidden = true;
    infoEl.hidden = true;
    const email = $("#auth-email").value.trim();
    const password = $("#auth-password").value;
    const password2 = $("#auth-password2").value;

    try {
      if (authMode === "login") {
        await signIn(email, password);
        modal.close();
      } else if (authMode === "forgot") {
        if (!email) throw new Error("請填寫 Email");
        await requestPasswordReset(email);
        infoEl.textContent =
          "若此 Email 已註冊，重設連結已寄出。請到信箱點擊連結後設定新密碼。（也請檢查垃圾郵件）";
        infoEl.hidden = false;
      } else if (authMode === "reset" || authMode === "change") {
        if (password.length < 6) throw new Error("密碼至少 6 字");
        if (password !== password2) throw new Error("兩次輸入的密碼不一致");
        await updatePassword(password);
        modal.close();
        alert("密碼已更新");
        // 清掉網址上的 recovery hash
        if (location.hash) {
          history.replaceState(null, "", location.pathname + location.search);
        }
      }
    } catch (err) {
      errEl.textContent = err.message || "操作失敗";
      errEl.hidden = false;
    }
  });

  onPasswordRecovery(() => {
    openAuthModal("reset");
  });

  onAuthChange(async (user) => {
    state.user = user;
    try {
      if (user) {
        await refreshCloudData();
        await ensureSeedCategoriesInCloud();
        rebuildTaxonomy();
        rebuildNotes();
      } else {
        state.cloudCategories = [];
        state.cloudTags = [];
        state.cloudNotes = [];
        rebuildTaxonomy();
        rebuildNotes();
      }
      afterDataChange();
    } catch (err) {
      toastError(err);
      updateAuthUI();
    }
  });
}

// ── 初始化 ────────────────────────────────────────────

async function init() {
  await loadData();
  if (supabaseConfigured) {
    await initAuth();
  }
  setupAuth();
  updateAuthUI();
  readURL();
  renderFilters();
  renderBookList();
  setupNoteForm();
  setupManageForms();

  if (state.currentBook) {
    renderChapterNav();
    if (state.currentChapter) {
      await renderScripture();
      renderRelatedNotes();
    }
  }

  switchView(state.currentView);

  $$(".tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      switchView(tab.dataset.view);
      updateURL();
    });
  });

  setupSearch();
  setupBooksSidebarToggle();

  $("#btn-note-detail-back")?.addEventListener("click", () => {
    closeNoteDetailPanel();
    renderRelatedNotes();
  });

  const bookFilter = $("#book-filter");
  if (bookFilter) {
    bookFilter.addEventListener("input", () => {
      renderBookList(bookFilter.value);
    });
  }

  const openNew = () =>
    openNoteForm(null, {
      book: state.currentBook,
      chapter: state.currentChapter,
    });

  $("#btn-new-note")?.addEventListener("click", openNew);
  $("#btn-new-note-list")?.addEventListener("click", openNew);
  $("#btn-new-note-chapter")?.addEventListener("click", () => {
    openNoteForm(null, {
      book: state.currentBook,
      chapter: state.currentChapter,
    });
  });

  $("#modal-close").addEventListener("click", () => $("#note-modal").close());
  $("#note-modal").addEventListener("click", (e) => {
    if (e.target === $("#note-modal")) $("#note-modal").close();
  });
}

init();
