-- December Club — 오늘 방문자 수 + 지금까지 총 방문자 수
-- supabase.sql 을 이미 실행한 프로젝트에 이것만 실행 (supabase-visits.sql 내용도 들어 있어서 그건 따로 안 해도 됨)
-- 여러 번 실행해도 안전함
-- Supabase 대시보드 → SQL Editor → New query 에 붙여 넣고 Run
-- 총 방문자 = 지금까지 번호를 받은 사람 수 (사이트를 열면 브라우저마다 번호를 하나 받음). 숫자만 돌려줌

create table if not exists public.daily_visits (
  day      date not null,
  visitor  text not null check (char_length(visitor) between 8 and 64),
  primary key (day, visitor)
);
-- 표는 밖에서 직접 못 건드리고, 아래 함수로만
alter table public.daily_visits enable row level security;
revoke all on public.daily_visits from anon, authenticated;

-- 오늘 방문 기록 + 오늘 총 방문자 수 (같은 방문자는 하루에 한 번만)
create or replace function public.visit_today(p_visitor text)
returns integer
language plpgsql security definer set search_path = public as $$
declare d date := (now() at time zone 'Asia/Seoul')::date;
begin
  if p_visitor ~ '^[A-Za-z0-9_-]{8,64}$' then
    insert into daily_visits (day, visitor) values (d, p_visitor) on conflict do nothing;
  end if;
  return (select count(*) from daily_visits where day = d);
end $$;

grant execute on function public.visit_today(text) to anon, authenticated;

-- 오늘 방문 기록 + 오늘 방문자 수 + 지금까지 총 방문자 수
create or replace function public.visit_stats(p_visitor text)
returns table (today integer, total bigint)
language plpgsql security definer set search_path = public as $$
begin
  return query select public.visit_today(p_visitor), (select count(*) from members);
end $$;

grant execute on function public.visit_stats(text) to anon, authenticated;

-- API 가 새 함수를 바로 알아보도록
notify pgrst, 'reload schema';
