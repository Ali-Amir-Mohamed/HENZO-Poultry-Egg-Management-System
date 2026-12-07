-- =====================================================================
-- HENZO – 0074 : suivi des sauvegardes dans HENZO (Réglages > Sauvegarde)
--
-- La sauvegarde elle-même reste HORS de HENZO : chaque nuit, GitHub exporte
-- la base, la chiffre et l'envoie dans un stockage séparé. Ici on garde
-- seulement le RÉSULTAT de chaque sauvegarde, pour que le directeur voie :
--   * la dernière sauvegarde (réussie ou échouée), l'historique ;
--   * une notification si une sauvegarde échoue ou si aucune n'a réussi
--     depuis plus de 30 heures ;
--   * le bouton « Sauvegarder maintenant » (fonction lancer-sauvegarde).
-- GitHub écrit le résultat avec noter_sauvegarde() à la fin de chaque sauvegarde.
-- Relançable sans erreur.
-- =====================================================================

create table if not exists public.sauvegardes (
  id             uuid primary key default gen_random_uuid(),
  demandee_le    timestamptz not null default now(),
  demandee_par   uuid references public.profiles (id),
  origine        text not null default 'nuit' check (origine in ('nuit', 'manuel')),
  statut         text not null default 'en_cours' check (statut in ('en_cours', 'reussie', 'echouee')),
  terminee_le    timestamptz,
  stockage       text check (stockage in ('externe', 'github')),
  taille_octets  bigint,
  lien           text,
  message        text
);
create index if not exists sauvegardes_date on public.sauvegardes (demandee_le desc);

alter table public.sauvegardes enable row level security;
drop policy if exists sauvegardes_select on public.sauvegardes;
create policy sauvegardes_select on public.sauvegardes for select to authenticated using (public.a_role('directeur'));
revoke all on public.sauvegardes from anon, authenticated;
grant select on public.sauvegardes to authenticated;

-- the farm where the director receives the backup alerts (the first one created)
create or replace function public.ferme_principale()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$ select id from public.fermes order by created_at limit 1 $$;

-- Result written by GitHub at the end of each backup (connection of the database owner)
create or replace function public.noter_sauvegarde(p_id uuid, p_origine text, p_reussie boolean, p_stockage text,
                                                   p_taille bigint default null, p_lien text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_msg text := case
    when not p_reussie then 'La sauvegarde a échoué : ouvrez le détail sur GitHub.'
    when p_stockage = 'non' then 'Sauvegarde faite, gardée 30 jours sur GitHub : le stockage séparé n''est pas encore configuré.'
    else null end;
begin
  if p_id is not null then
    update public.sauvegardes set statut = case when p_reussie then 'reussie' else 'echouee' end, terminee_le = now(),
           stockage = case when p_stockage = 'oui' then 'externe' else 'github' end, taille_octets = p_taille, lien = p_lien, message = v_msg
    where id = p_id returning id into v_id;
  end if;
  if v_id is null then
    insert into public.sauvegardes (origine, statut, terminee_le, stockage, taille_octets, lien, message)
    values (case when p_origine = 'nuit' then 'nuit' else 'manuel' end, case when p_reussie then 'reussie' else 'echouee' end, now(),
            case when p_stockage = 'oui' then 'externe' else 'github' end, p_taille, p_lien, v_msg);
  end if;
end;
$$;
revoke execute on function public.noter_sauvegarde(uuid, text, boolean, text, bigint, text) from public, anon, authenticated;

-- A failed backup: the director is told at once
create or replace function public.alerte_sauvegarde()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.statut = 'echouee' and (tg_op = 'INSERT' or old.statut is distinct from 'echouee') then
    perform public.notifier(public.ferme_principale(), 'directeur', 'sauvegarde_echouee',
      'La sauvegarde des données a échoué' || coalesce(' : ' || new.message, ''), '/reglages?tab=sauvegarde');
  end if;
  return null;
end;
$$;
drop trigger if exists alerte_sauvegarde on public.sauvegardes;
create trigger alerte_sauvegarde after insert or update of statut on public.sauvegardes
  for each row execute function public.alerte_sauvegarde();

-- Every morning: a backup asked but never answered is marked failed, and the director is told
-- when no backup has succeeded for more than 30 hours (at most once a day)
create or replace function public.verifier_sauvegardes()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ferme uuid := public.ferme_principale();
begin
  update public.sauvegardes set statut = 'echouee', terminee_le = now(), message = 'Pas de réponse de GitHub après 2 heures'
  where statut = 'en_cours' and demandee_le < now() - interval '2 hours';
  if v_ferme is not null
     and not exists (select 1 from public.sauvegardes where statut = 'reussie' and terminee_le > now() - interval '30 hours')
     and not exists (select 1 from public.notifications where type_notification = 'sauvegarde_absente' and created_at > now() - interval '20 hours') then
    perform public.notifier(v_ferme, 'directeur', 'sauvegarde_absente',
      'Aucune sauvegarde réussie depuis plus de 30 heures : vérifiez Réglages > Sauvegarde', '/reglages?tab=sauvegarde');
  end if;
end;
$$;
revoke execute on function public.verifier_sauvegardes() from public, anon, authenticated;
revoke execute on function public.alerte_sauvegarde() from public, anon, authenticated;
revoke execute on function public.ferme_principale() from public, anon, authenticated;

-- Each morning at 8 h UTC (9 h in Cameroon), after the night backup (4 h), if pg_cron exists
do $do$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    perform cron.schedule('henzo-verifier-sauvegardes', '0 8 * * *', 'select public.verifier_sauvegardes()');
  end if;
exception when others then
  raise notice 'Vérification automatique des sauvegardes non programmée (%)', sqlerrm;
end;
$do$;
