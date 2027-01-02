-- A player's country is the first one the site sees them in. It stays when
-- they travel, and they can change it once, by hand. Run in the Supabase SQL
-- Editor. Additive and re-runnable.
--
-- Browser tabs opened before this shipped, and the installed apps until
-- their next version, still write the detected country on every visit. The
-- trigger keeps the stored country instead of refusing that write, so those
-- clients get no error and a trip never spends the player's one change.
--
-- For a player who already has a country, the one stored when this runs is
-- the one that stays. Where they first played was never recorded.

-- When the player used their one change; null while they still have it.
-- Left out of the column grants in results-hardening.sql on purpose, so only
-- change_country() can stamp it.
alter table public.profiles add column if not exists country_changed_at timestamptz;

create or replace function public.keep_profile_country()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
    -- The first country a profile gets.
    if old.country is null or new.country is not distinct from old.country then
        return new;
    end if;
    -- change_country() stamps its change in the same statement. A browser
    -- cannot, because it has no grant on country_changed_at.
    if old.country_changed_at is null and new.country_changed_at is not null then
        return new;
    end if;
    -- The SQL Editor and the service role carry no player and may correct a row.
    if auth.uid() is null then
        return new;
    end if;
    new.country := old.country;
    return new;
end;
$$;

-- A trigger function; nobody should be able to call it over the API.
revoke execute on function public.keep_profile_country() from public, anon, authenticated;

drop trigger if exists profiles_keep_country on public.profiles;
create trigger profiles_keep_country before update of country on public.profiles
    for each row execute function public.keep_profile_country();

-- The one change. Returns 'changed', or why nothing changed: 'same' (already
-- that country, which does not spend the change), 'used' (already changed
-- once) or 'unset' (no country yet; the first visit that detects one sets it).
--
-- The list is ISO 3166-1 plus XK, which the CDN reports for Kosovo. Keep it
-- the same as COUNTRY_CODES in frontend/src/utils/countries.ts: a code saved
-- here is permanent, so a made-up one must not get in. countries.spec.ts
-- fails when the two lists differ.
create or replace function public.change_country(p_country text)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
    uid uuid := auth.uid();
    cur record;
begin
    if uid is null then
        raise exception 'sign in first' using errcode = '28000';
    end if;
    if p_country is null or not (p_country = any (array[
        'AD','AE','AF','AG','AI','AL','AM','AO','AQ','AR','AS','AT','AU','AW','AX','AZ',
        'BA','BB','BD','BE','BF','BG','BH','BI','BJ','BL','BM','BN','BO','BQ','BR','BS','BT','BV','BW','BY','BZ',
        'CA','CC','CD','CF','CG','CH','CI','CK','CL','CM','CN','CO','CR','CU','CV','CW','CX','CY','CZ',
        'DE','DJ','DK','DM','DO','DZ',
        'EC','EE','EG','EH','ER','ES','ET',
        'FI','FJ','FK','FM','FO','FR',
        'GA','GB','GD','GE','GF','GG','GH','GI','GL','GM','GN','GP','GQ','GR','GS','GT','GU','GW','GY',
        'HK','HM','HN','HR','HT','HU',
        'ID','IE','IL','IM','IN','IO','IQ','IR','IS','IT',
        'JE','JM','JO','JP',
        'KE','KG','KH','KI','KM','KN','KP','KR','KW','KY','KZ',
        'LA','LB','LC','LI','LK','LR','LS','LT','LU','LV','LY',
        'MA','MC','MD','ME','MF','MG','MH','MK','ML','MM','MN','MO','MP','MQ','MR','MS','MT','MU','MV','MW','MX','MY','MZ',
        'NA','NC','NE','NF','NG','NI','NL','NO','NP','NR','NU','NZ',
        'OM',
        'PA','PE','PF','PG','PH','PK','PL','PM','PN','PR','PS','PT','PW','PY',
        'QA',
        'RE','RO','RS','RU','RW',
        'SA','SB','SC','SD','SE','SG','SH','SI','SJ','SK','SL','SM','SN','SO','SR','SS','ST','SV','SX','SY','SZ',
        'TC','TD','TF','TG','TH','TJ','TK','TL','TM','TN','TO','TR','TT','TV','TW','TZ',
        'UA','UG','UM','US','UY','UZ',
        'VA','VC','VE','VG','VI','VN','VU',
        'WF','WS',
        'XK',
        'YE','YT',
        'ZA','ZM','ZW'
    ])) then
        raise exception 'unknown country' using errcode = '22023';
    end if;

    -- One statement, so two devices cannot both spend the change.
    update profiles
       set country = p_country, country_changed_at = now()
     where id = uid
       and country is not null
       and country <> p_country
       and country_changed_at is null;
    if found then
        return 'changed';
    end if;

    select country, country_changed_at into cur from profiles where id = uid;
    return case
        when cur.country = p_country then 'same'
        when cur.country_changed_at is not null then 'used'
        else 'unset'
    end;
end;
$$;

-- Signed in only. Both PUBLIC and anon have to be named (see presence.sql).
revoke execute on function public.change_country(text) from public, anon;
grant execute on function public.change_country(text) to authenticated;

-- Verify: expect one row, profiles_keep_country.
select tgname from pg_trigger
 where tgrelid = 'public.profiles'::regclass and not tgisinternal;
