alter table public.player_progression
add column if not exists trump_coin_count integer not null default 0 check (trump_coin_count >= 0);
