alter table public.studio_tasks add column draft_sections jsonb
  check (draft_sections is null or (jsonb_typeof(draft_sections) = 'object' and octet_length(draft_sections::text) <= 32000));
