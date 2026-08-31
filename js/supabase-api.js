/**
 * Supabase 客戶端：登入與筆記／分類／標籤 CRUD
 */
import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";

const cfg = window.SUPABASE_CONFIG || {};
export const supabaseConfigured = Boolean(cfg.url && cfg.anonKey && !cfg.anonKey.includes("PASTE_"));

export const supabase = supabaseConfigured
  ? createClient(cfg.url, cfg.anonKey, {
      auth: {
        detectSessionInUrl: true,
        persistSession: true,
        autoRefreshToken: true,
      },
    })
  : null;

export function getSessionUser() {
  return stateUser;
}

let stateUser = null;
let authListeners = [];
let recoveryListeners = [];

export function onAuthChange(fn) {
  authListeners.push(fn);
  fn(stateUser);
}

export function onPasswordRecovery(fn) {
  recoveryListeners.push(fn);
}

function emitAuth() {
  authListeners.forEach((fn) => fn(stateUser));
}

export async function initAuth() {
  if (!supabase) return null;
  const { data } = await supabase.auth.getSession();
  stateUser = data.session?.user ?? null;
  emitAuth();
  supabase.auth.onAuthStateChange((event, session) => {
    stateUser = session?.user ?? null;
    emitAuth();
    if (event === "PASSWORD_RECOVERY") {
      recoveryListeners.forEach((fn) => fn());
    }
  });
  return stateUser;
}

export async function signIn(email, password) {
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) throw error;
  stateUser = data.user;
  emitAuth();
  return data.user;
}

export async function signOut() {
  const { error } = await supabase.auth.signOut();
  if (error) throw error;
  stateUser = null;
  emitAuth();
}

function authRedirectTo() {
  const url = new URL(window.location.href);
  url.hash = "";
  url.search = "";
  return url.toString().replace(/\/$/, "") || window.location.origin;
}

/** 寄出重設密碼郵件 */
export async function requestPasswordReset(email) {
  const { error } = await supabase.auth.resetPasswordForEmail(email, {
    redirectTo: authRedirectTo(),
  });
  if (error) throw error;
}

/** 登入後或重設連結進入後，更新密碼 */
export async function updatePassword(newPassword) {
  const { data, error } = await supabase.auth.updateUser({ password: newPassword });
  if (error) throw error;
  return data;
}

function requireUser() {
  if (!stateUser) throw new Error("請先登入");
  return stateUser;
}

// ── 資料轉換 ──────────────────────────────────────────

export function rowToNote(row) {
  let references = [];
  if (Array.isArray(row.scripture_refs) && row.scripture_refs.length) {
    references = row.scripture_refs.map((r) => ({
      book: r.book,
      chapter: r.chapter,
      ...(r.verseStart
        ? { verseStart: r.verseStart, verseEnd: r.verseEnd || r.verseStart }
        : {}),
    }));
  } else if (row.book && row.chapter) {
    references = [
      {
        book: row.book,
        chapter: row.chapter,
        ...(row.verse_start
          ? { verseStart: row.verse_start, verseEnd: row.verse_end || row.verse_start }
          : {}),
      },
    ];
  }
  return {
    id: row.id,
    title: row.title,
    content: row.content || "",
    references,
    categories: row.category_ids || [],
    tags: row.tag_ids || [],
    keywords: [],
    createdAt: row.note_date,
    updatedAt: (row.updated_at || "").slice(0, 10),
  };
}

function normalizeReferences(refs) {
  return (refs || [])
    .map((r) => {
      const ref = {
        book: r.book,
        chapter: parseInt(r.chapter, 10),
      };
      if (r.verseStart) {
        ref.verseStart = parseInt(r.verseStart, 10);
        ref.verseEnd = parseInt(r.verseEnd || r.verseStart, 10);
      }
      return ref;
    })
    .filter((r) => r.book && r.chapter >= 1);
}

export function noteToRow(note, userId) {
  const references = normalizeReferences(note.references);
  const ref = references[0] || {};
  return {
    id: note.id,
    user_id: userId,
    title: note.title,
    content: note.content,
    book: ref.book || "",
    chapter: ref.chapter || 1,
    verse_start: ref.verseStart ?? null,
    verse_end: ref.verseEnd ?? null,
    scripture_refs: references,
    category_ids: note.categories || [],
    tag_ids: note.tags || [],
    note_date: note.createdAt,
  };
}

export function rowToEntity(row) {
  return { id: row.id, name: row.name, color: row.color };
}

// ── 讀取 ──────────────────────────────────────────────

export async function fetchCloudCategories() {
  const { data, error } = await supabase
    .from("categories")
    .select("*")
    .order("name");
  if (error) throw error;
  return (data || []).map(rowToEntity);
}

export async function fetchCloudTags() {
  const { data, error } = await supabase.from("tags").select("*").order("name");
  if (error) throw error;
  return (data || []).map(rowToEntity);
}

export async function fetchCloudNotes() {
  const { data, error } = await supabase
    .from("notes")
    .select("*")
    .order("note_date", { ascending: false });
  if (error) throw error;
  return (data || []).map(rowToNote);
}

// ── 寫入 ──────────────────────────────────────────────

export async function upsertCloudNote(note) {
  const user = requireUser();
  const row = noteToRow(note, user.id);
  const { error } = await supabase.from("notes").upsert(row);
  if (error) throw error;
}

export async function deleteCloudNote(noteId) {
  requireUser();
  const { error } = await supabase.from("notes").delete().eq("id", noteId);
  if (error) throw error;
}

export async function upsertCloudEntity(kind, entity) {
  const user = requireUser();
  const table = kind === "category" ? "categories" : "tags";
  const { error } = await supabase.from(table).upsert({
    id: entity.id,
    user_id: user.id,
    name: entity.name,
    color: entity.color || "#8b7355",
  });
  if (error) throw error;
}

export async function deleteCloudEntity(kind, entityId) {
  requireUser();
  const table = kind === "category" ? "categories" : "tags";
  const { error } = await supabase.from(table).delete().eq("id", entityId);
  if (error) throw error;
}

export async function stripEntityFromCloudNotes(kind, entityId) {
  requireUser();
  const { data, error } = await supabase.from("notes").select("*");
  if (error) throw error;
  const field = kind === "category" ? "category_ids" : "tag_ids";
  for (const row of data || []) {
    const list = row[field] || [];
    if (!list.includes(entityId)) continue;
    const next = list.filter((id) => id !== entityId);
    const { error: upErr } = await supabase
      .from("notes")
      .update({ [field]: next })
      .eq("id", row.id);
    if (upErr) throw upErr;
  }
}
