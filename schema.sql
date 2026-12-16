-- CODE Messenger: base schema. Run in Supabase SQL Editor.
create extension if not exists pgcrypto;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text unique not null check (username ~ '^[a-z0-9_]{3,20}$'),
  display_name text not null default '',
  bio text not null default '',
  avatar_url text,
  created_at timestamptz not null default now()
);

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public
as $$
declare uname text;
begin
  uname := lower(coalesce(new.raw_user_meta_data->>'username', split_part(new.email,'@',1)));
  uname := regexp_replace(uname, '[^a-z0-9_]', '', 'g');
  if length(uname) < 3 then uname := 'user_' || substr(new.id::text,1,8); end if;
  insert into public.profiles(id, username, display_name)
  values(new.id, uname, coalesce(new.raw_user_meta_data->>'display_name', uname))
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
for each row execute procedure public.handle_new_user();

create table if not exists public.friendships (
  id uuid primary key default gen_random_uuid(),
  requester_id uuid not null references public.profiles(id) on delete cascade,
  addressee_id uuid not null references public.profiles(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending','accepted','rejected','blocked')),
  created_at timestamptz not null default now(),
  unique(requester_id, addressee_id),
  check (requester_id <> addressee_id)
);

create table if not exists public.conversations (
  id uuid primary key default gen_random_uuid(),
  created_by uuid not null references public.profiles(id),
  is_group boolean not null default false,
  title text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.conversation_members (
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key(conversation_id,user_id)
);

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  sender_id uuid not null references public.profiles(id),
  content text not null check (length(content) between 1 and 10000),
  created_at timestamptz not null default now(),
  edited_at timestamptz,
  deleted_at timestamptz
);

create index if not exists messages_conversation_created_idx on public.messages(conversation_id,created_at);
create index if not exists friendships_addressee_status_idx on public.friendships(addressee_id,status);

create or replace function public.is_conversation_member(cid uuid)
returns boolean language sql stable security definer set search_path=public
as $$ select exists(select 1 from public.conversation_members cm where cm.conversation_id=cid and cm.user_id=auth.uid()); $$;

alter table public.profiles enable row level security;
alter table public.friendships enable row level security;
alter table public.conversations enable row level security;
alter table public.conversation_members enable row level security;
alter table public.messages enable row level security;

drop policy if exists "profiles readable by authenticated" on public.profiles;
create policy "profiles readable by authenticated" on public.profiles for select to authenticated using (true);
drop policy if exists "users update own profile" on public.profiles;
create policy "users update own profile" on public.profiles for update to authenticated using (id=auth.uid()) with check (id=auth.uid());

drop policy if exists "friendship participants read" on public.friendships;
create policy "friendship participants read" on public.friendships for select to authenticated using (requester_id=auth.uid() or addressee_id=auth.uid());
drop policy if exists "send friend request" on public.friendships;
create policy "send friend request" on public.friendships for insert to authenticated with check (requester_id=auth.uid() and status='pending');
drop policy if exists "recipient responds" on public.friendships;
create policy "recipient responds" on public.friendships for update to authenticated using (addressee_id=auth.uid()) with check (addressee_id=auth.uid() and status in ('accepted','rejected','blocked'));

drop policy if exists "members read conversations" on public.conversations;
create policy "members read conversations" on public.conversations for select to authenticated using (public.is_conversation_member(id));
drop policy if exists "authenticated create conversation" on public.conversations;
create policy "authenticated create conversation" on public.conversations for insert to authenticated with check (created_by=auth.uid());
drop policy if exists "members read membership" on public.conversation_members;
create policy "members read membership" on public.conversation_members for select to authenticated using (public.is_conversation_member(conversation_id));
drop policy if exists "creator adds conversation members" on public.conversation_members;
create policy "creator adds conversation members" on public.conversation_members for insert to authenticated with check (
  user_id=auth.uid() or exists(select 1 from public.conversations c where c.id=conversation_id and c.created_by=auth.uid())
);
drop policy if exists "members read messages" on public.messages;
create policy "members read messages" on public.messages for select to authenticated using (public.is_conversation_member(conversation_id));
drop policy if exists "members send messages as self" on public.messages;
create policy "members send messages as self" on public.messages for insert to authenticated with check (sender_id=auth.uid() and public.is_conversation_member(conversation_id));

-- Enable Realtime for incoming messages.
do $$ begin
  alter publication supabase_realtime add table public.messages;
exception when duplicate_object then null;
when undefined_object then null;
end $$;

-- IMPORTANT: For production, add stricter conversation creation/member-invite
-- validation (e.g. accepted friendship requirement), rate limits, moderation,
-- storage policies, and admin authorization before public launch.


-- Media messages (images, videos, audio, and files)
alter table public.messages add column if not exists media_url text;
alter table public.messages add column if not exists media_type text
  check (media_type is null or media_type in ('image','video','audio','file'));

-- Private media bucket. Files are served only to authenticated conversation members
-- through signed URLs in production; this starter uses public URLs for simple setup.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('chat-media', 'chat-media', true, 52428800,
  array['image/*','video/*','audio/*','application/pdf','application/msword',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document'])
on conflict (id) do nothing;

drop policy if exists "authenticated upload chat media" on storage.objects;
create policy "authenticated upload chat media" on storage.objects
for insert to authenticated with check (bucket_id = 'chat-media' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "authenticated read chat media" on storage.objects;
create policy "authenticated read chat media" on storage.objects
for select to authenticated using (bucket_id = 'chat-media');
