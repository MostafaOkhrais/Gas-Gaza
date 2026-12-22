-- جداول بادئتها gas_ لتتعايش مع أي جداول أخرى في المشروع.
create table if not exists gas_sheets (
  id bigserial primary key,
  name text not null,
  total integer not null check (total > 0),
  round integer not null default 1,
  post_id bigint,
  created_at timestamptz not null default now()
);

create table if not exists gas_posts (
  id bigserial primary key,
  origin_chat_id bigint,
  origin_message_id bigint,
  post_date date not null,
  text text not null,
  parsed jsonb,
  confidence real,
  status text not null default 'pending' check (status in ('pending','awaiting_fix','confirmed','rejected')),
  review_chat_id bigint,
  review_message_id bigint,
  created_at timestamptz not null default now(),
  unique (origin_chat_id, origin_message_id)
);

create table if not exists gas_entries (
  id bigserial primary key,
  post_id bigint references gas_posts(id) on delete set null,
  entry_date date not null,
  trucks integer,
  benef integer,
  created_at timestamptz not null default now()
);

-- أمثلة مؤكّدة/مصحّحة: تُضاف إلى تعليمات النموذج ليتعلّم صيغة الهيئة
create table if not exists gas_examples (
  id bigserial primary key,
  text text not null,
  expected jsonb not null,
  corrected boolean not null default false,
  created_at timestamptz not null default now()
);

alter table gas_sheets   enable row level security;
alter table gas_posts    enable row level security;
alter table gas_entries  enable row level security;
alter table gas_examples enable row level security;

-- القراءة العامة لما تحتاجه الصفحة فقط؛ الكتابة من الدالة (service role) فقط.
create policy gas_sheets_read  on gas_sheets  for select to anon using (true);
create policy gas_entries_read on gas_entries for select to anon using (true);
