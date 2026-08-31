-- 若 notes 表已存在，執行此 migration 以支援多段經文引用
alter table public.notes
  add column if not exists scripture_refs jsonb not null default '[]';

update public.notes
set scripture_refs = jsonb_build_array(
  jsonb_strip_nulls(
    jsonb_build_object(
      'book', book,
      'chapter', chapter,
      'verseStart', verse_start,
      'verseEnd', verse_end
    )
  )
)
where scripture_refs = '[]'::jsonb
  and book is not null
  and chapter is not null;
