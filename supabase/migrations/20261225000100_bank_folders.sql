-- =============================================================================
-- Question bank folders (หมวดหมู่ / หมวดย่อย)
--
-- Run this AFTER 20261213001200_randomized_questions.sql. Safe to re-run.
--
-- Until now a sub-category was only a name with slashes ("MIS/บทที่ 2/ง่าย").
-- Categories now form a real tree: question_bank_categories.parent_id points
-- to the folder above (NULL: a top folder). A folder can hold questions and
-- sub-folders at the same time.
--
-- Existing data is converted, nothing is lost: each "A/B/C" category keeps
-- its id and its questions, is renamed "C", and gets folders "A" and "A/B"
-- above it (an existing category with that name is reused, otherwise a new
-- empty folder is made). Examinations and random groups refer to category ids
-- only, so they are not affected.
--
-- Rules (trigger private.check_bank_category_tree):
--   * a folder name has no "/" and is unique among its siblings (any case);
--   * a sub-folder belongs to the owner of its parent;
--   * a folder cannot be moved under itself or one of its sub-folders;
--   * at most 10 levels.
-- A folder that still has sub-folders cannot be deleted on its own (the
-- application deletes a folder together with its empty sub-folders).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Column
-- -----------------------------------------------------------------------------
alter table public.question_bank_categories
  add column if not exists parent_id uuid references public.question_bank_categories (id);
create index if not exists question_bank_categories_parent_idx
  on public.question_bank_categories (parent_id) where parent_id is not null;

-- -----------------------------------------------------------------------------
-- 2. Convert "A/B/C" names into folders
-- -----------------------------------------------------------------------------
drop index if exists public.question_bank_categories_owner_name_key;

do $$
declare
  v_cat    record;
  v_parts  text[];
  v_parent uuid;
  v_found  uuid;
  i        integer;
begin
  for v_cat in
    select c.id, c.owner_id, c.course_id, c.name
    from public.question_bank_categories c
    where c.parent_id is null and position('/' in c.name) > 0
    -- Shorter paths first, so "A/B" is found when "A/B/C" is converted.
    order by c.owner_id, array_length(string_to_array(c.name, '/'), 1), c.name
  loop
    v_parts := array(select btrim(p) from unnest(string_to_array(v_cat.name, '/')) p where btrim(p) <> '');
    if coalesce(array_length(v_parts, 1), 0) = 0 then
      continue;
    end if;
    v_parent := null;
    for i in 1 .. array_length(v_parts, 1) - 1 loop
      select c.id into v_found
      from public.question_bank_categories c
      where c.owner_id = v_cat.owner_id
        and c.parent_id is not distinct from v_parent
        and lower(c.name) = lower(v_parts[i])
        and c.id <> v_cat.id
      limit 1;
      if v_found is null then
        -- A folder that existed only as part of names: shared like the category below it.
        insert into public.question_bank_categories (owner_id, course_id, name, parent_id)
        values (v_cat.owner_id, v_cat.course_id, left(v_parts[i], 300), v_parent)
        returning id into v_found;
      end if;
      v_parent := v_found;
    end loop;
    update public.question_bank_categories
       set name = left(v_parts[array_length(v_parts, 1)], 300), parent_id = v_parent
     where id = v_cat.id;
  end loop;
end;
$$;

-- Two categories that now meet in the same folder with the same name (e.g. a
-- category "A/B" next to a converted "A/B/x"... only possible with odd case
-- or spaces) get a number, so the unique rule below can be created.
do $$
declare
  v_dup record;
begin
  for v_dup in
    select id, row_number() over (partition by owner_id, parent_id, lower(name) order by created_at, id) as n
    from public.question_bank_categories
  loop
    if v_dup.n > 1 then
      update public.question_bank_categories
         set name = left(name, 290) || ' (' || v_dup.n || ')'
       where id = v_dup.id;
    end if;
  end loop;
end;
$$;

create unique index if not exists question_bank_categories_sibling_name_key
  on public.question_bank_categories
  (owner_id, coalesce(parent_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(name));

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'question_bank_categories_name_no_slash') then
    alter table public.question_bank_categories
      add constraint question_bank_categories_name_no_slash check (position('/' in name) = 0);
  end if;
end;
$$;

-- -----------------------------------------------------------------------------
-- 3. Tree rules
-- -----------------------------------------------------------------------------
create or replace function private.check_bank_category_tree()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid;
  v_depth integer := 0;
  v_cur   uuid := new.parent_id;
begin
  if new.parent_id is null then
    return new;
  end if;
  if tg_op = 'UPDATE' and new.parent_id is not distinct from old.parent_id
     and new.owner_id = old.owner_id then
    return new;
  end if;

  select owner_id into v_owner from public.question_bank_categories where id = new.parent_id;
  if v_owner is null or v_owner <> new.owner_id then
    raise exception 'BANK_FOLDER_PARENT' using errcode = '42501';
  end if;

  -- Walk up from the new parent: never reach this folder, at most 10 levels.
  while v_cur is not null loop
    if v_cur = new.id then
      raise exception 'BANK_FOLDER_CYCLE' using errcode = '22023';
    end if;
    v_depth := v_depth + 1;
    if v_depth >= 10 then
      raise exception 'BANK_FOLDER_DEPTH' using errcode = '22023';
    end if;
    select parent_id into v_cur from public.question_bank_categories where id = v_cur;
  end loop;
  return new;
end;
$$;

drop trigger if exists check_bank_category_tree on public.question_bank_categories;
create trigger check_bank_category_tree
  before insert or update of parent_id, owner_id on public.question_bank_categories
  for each row execute function private.check_bank_category_tree();

revoke all on function private.check_bank_category_tree() from public, anon, authenticated;
