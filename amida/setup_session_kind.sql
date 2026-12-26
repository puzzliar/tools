-- 公演（セッション）ごとの「本番／テスト用」の区分（2026-12-26 に本番DBへ適用済み）
-- 既定値がテスト用なので、この列を追加する前に作った公演はすべてテスト用になる
alter table public.amida_sessions
  add column if not exists is_test boolean not null default true;

comment on column public.amida_sessions.is_test is '公演の区分。true=テスト用 / false=本番';

notify pgrst, 'reload schema';
