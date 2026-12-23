-- Initial schema. Additive only: safe to run on an empty project, never drops anything.

create table if not exists public.stimuli (
  id        uuid primary key default gen_random_uuid(),
  list      text not null check (list in ('pilot','test')),
  order_no  int  not null check (order_no between 1 and 4),
  position  int  not null check (position >= 1),
  item      text not null,
  type      text not null check (type in ('target','filler','pseudo')),
  class     text not null default '' check (class in ('','plain','aspirated')),
  place     text not null default '' check (place in ('','velar','retroflex','dental','labial')),
  word      text not null,
  sentence  text not null,
  unique (list, order_no, position),
  unique (list, order_no, item)
);

create table if not exists public.participant_keys (
  id                  uuid primary key default gen_random_uuid(),
  key                 text not null unique,
  role                text not null check (role in ('speaker','listener')),
  label               text not null default '',
  list                text check (list in ('pilot','test')),
  order_no            int  check (order_no between 1 and 4),
  block_id            text,
  self_speaker_key_id uuid references public.participant_keys(id),
  parent_key_id       uuid references public.participant_keys(id),
  items_subset        jsonb,
  notes               text not null default '',
  created_at          timestamptz not null default now(),
  revoked_at          timestamptz
);
create index if not exists participant_keys_parent_idx on public.participant_keys (parent_key_id);

create table if not exists public.sessions (
  id                 uuid primary key default gen_random_uuid(),
  key_id             uuid not null unique references public.participant_keys(id),
  role               text not null check (role in ('speaker','listener')),
  started_at         timestamptz not null default now(),
  completed_at       timestamptz,
  last_seen_at       timestamptz not null default now(),
  user_agent         text not null default '',
  track_settings     jsonb not null default '[]'::jsonb,
  audio_context_rate int,
  capture_method     text,
  consent            jsonb not null,
  consent_version    text not null,
  background         jsonb,
  completion_code    text
);

create table if not exists public.recordings (
  id           uuid primary key default gen_random_uuid(),
  session_id   uuid not null references public.sessions(id),
  item         text not null,
  position     int  not null,
  take_count   int  not null check (take_count >= 1),
  storage_path text not null unique,
  sample_rate  int  not null,
  bit_depth    int  not null,
  duration_ms  int  not null,
  peak_dbfs    real not null,
  rms_dbfs     real not null,
  flags        text[] not null default '{}',
  status       text not null default 'pending' check (status in ('ok','flagged','rejected','pending')),
  admin_note   text not null default '',
  uploaded_at  timestamptz not null default now(),
  unique (session_id, item)
);

create table if not exists public.listening_trials (
  id                    uuid primary key default gen_random_uuid(),
  block_id              text not null,
  trial_no              int  not null,
  audio_path            text not null,
  option_plain          text not null,
  option_aspirated      text not null,
  correct_class         text not null check (correct_class in ('plain','aspirated')),
  is_practice           boolean not null default false,
  is_catch              boolean not null default false,
  condition             text not null,
  source_speaker_key_id uuid references public.participant_keys(id),
  source_item           text not null default '',
  unique (block_id, trial_no)
);

create table if not exists public.listening_responses (
  id           uuid primary key default gen_random_uuid(),
  session_id   uuid not null references public.sessions(id),
  trial_id     uuid not null references public.listening_trials(id),
  chosen_class text not null check (chosen_class in ('plain','aspirated')),
  is_correct   boolean not null,
  rt_ms        int  not null,
  n_plays      int  not null check (n_plays between 1 and 2),
  left_option  text not null check (left_option in ('plain','aspirated')),
  answered_at  timestamptz not null default now(),
  unique (session_id, trial_id)
);

create table if not exists public.admin_audit_log (
  id         uuid primary key default gen_random_uuid(),
  action     text not null,
  target     text not null default '',
  details    jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

-- RLS on every table with no policies: anon/authenticated get nothing; the server's secret key bypasses RLS.
alter table public.stimuli             enable row level security;
alter table public.participant_keys    enable row level security;
alter table public.sessions            enable row level security;
alter table public.recordings          enable row level security;
alter table public.listening_trials    enable row level security;
alter table public.listening_responses enable row level security;
alter table public.admin_audit_log     enable row level security;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('audio', 'audio', false, 10485760, array['audio/wav'])
on conflict (id) do nothing;
