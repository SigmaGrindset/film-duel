create table if not exists films (
  id int primary key,
  imdb_id text, title text not null, release_date date, runtime int,
  genres text[] not null default '{}',
  original_language text not null, adult boolean not null default false,
  overview text not null default '', poster_path text, tmdb_rating numeric(4,2), tmdb_votes int not null default 0,
  imdb_rating numeric(3,1), imdb_votes int, rating_checked_at timestamptz,
  detailed_at timestamptz, recommended_at timestamptz, updated_at timestamptz not null default now()
);
create table if not exists recommendations (
  from_film int not null references films on delete cascade,
  to_film int not null references films on delete cascade,
  primary key (from_film, to_film)
);
create index if not exists recommendations_to_film on recommendations (to_film);
create table if not exists directors (id int primary key, name text not null, films_at timestamptz);  -- films_at: when their whole filmography was read
create table if not exists directed (
  director_id int not null references directors on delete cascade,
  film_id int not null references films on delete cascade,
  primary key (director_id, film_id)
);
create index if not exists directed_film on directed (film_id);
create table if not exists library (
  owner_email text not null, film_id int not null references films,
  state text not null check (state in ('unsorted','sorted','unranked','watchlist','hidden','none')),
  tap text check (tap in ('meh','liked','loved')), skipped boolean not null default false,
  added_at timestamptz not null default now(),
  primary key (owner_email, film_id), check (state not in ('sorted','unranked') or tap is not null)
);
create table if not exists duels (
  seq bigint generated always as identity, id uuid primary key, owner_email text not null,
  film_a int not null references films, film_b int not null references films,
  winner text not null check (winner in ('a','b','draw')), created_at timestamptz not null default now(),
  check (film_a <> film_b)
);
create table if not exists hidden_premises (owner_email text, film_id int references films, primary key (owner_email, film_id));
create table if not exists settings (owner_email text primary key, min_rating numeric(3,1) default 7.0, dueling boolean not null default false);  -- null: off; no row: 7.0
