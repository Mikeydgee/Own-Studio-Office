-- Each project can hold one uploaded photo in the private studio-files bucket.
-- The app serves it through an authenticated route, so the stored value is a
-- bucket path rather than a public URL.
alter table public.studio_projects
  add column cover_image_path text
  check (cover_image_path is null or cover_image_path ~ '^projects/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$');

grant update (cover_image_path) on public.studio_projects to authenticated;
