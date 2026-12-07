-- =====================================================================
-- HENZO – 0075 : pas de date dans le futur pour ce qui s'est déjà passé
--
-- Une vente, une dépense, une mortalité, une pesée, un paiement… ne peut
-- pas être datée après aujourd'hui (heure du Cameroun). Une date future
-- cachait la ligne des listes (ex. une dépense datée du 24/12 introuvable).
-- Restent libres : échéances, livraisons prévues, congés, contrats, tâches,
-- prix à partir d'une date, et les lignes créées automatiquement.
-- Seules les nouvelles lignes et les dates modifiées sont contrôlées : les
-- anciennes lignes se valident ou s'annulent normalement.
-- Relançable sans erreur.
-- =====================================================================

-- today in Cameroon (UTC+1, no summer time)
create or replace function public.aujourdhui_cameroun()
returns date
language sql
stable
set search_path = ''
as $$ select ((now() at time zone 'UTC') + interval '1 hour')::date $$;

create or replace function public.pas_de_date_future()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_col text := tg_argv[0];
  v_date date := (to_jsonb(new) ->> v_col)::date;
begin
  if v_date is null then return new; end if;
  if tg_op = 'UPDATE' and v_date is not distinct from (to_jsonb(old) ->> v_col)::date then return new; end if;
  if v_date > public.aujourdhui_cameroun() then
    raise exception 'Date dans le futur (%) : la date ne peut pas dépasser aujourd''hui (%)',
      to_char(v_date, 'DD/MM/YYYY'), to_char(public.aujourdhui_cameroun(), 'DD/MM/YYYY');
  end if;
  return new;
end;
$$;

do $do$
declare
  c record;
begin
  for c in select * from (values
    ('ventes', 'date_vente'), ('ventes_boutique', 'date_vente'), ('depenses', 'date_depense'),
    ('mortalites', 'date_constat'), ('pesees', 'date_pesee'), ('pontes', 'date_ponte'), ('observations', 'date_observation'),
    ('ajustements_oeufs', 'date_ajustement'), ('comptages_stock_bande', 'date_comptage'), ('livraisons_poussins', 'date_livraison'),
    ('paiements_clients', 'date_paiement'), ('paiements_fournisseurs', 'date_paiement'), ('paiements_impots', 'date_paiement'),
    ('transferts_caisses', 'date_transfert'), ('verifications_caisse', 'date_verification'),
    ('avances_salaire', 'date_avance'), ('avances_commandes', 'date_avance'), ('heures_sup', 'date_jour'), ('evaluations', 'date_eval'),
    ('prets', 'date_pret'), ('remboursements_prets', 'date_remboursement'), ('operations_investisseurs', 'date_operation'),
    ('envois_boutique', 'date_envoi'), ('versements_boutique', 'date_versement'), ('clotures_boutique', 'date_cloture'),
    ('fabrications', 'date_fabrication'), ('commissions_recues', 'date_reception')
  ) as t(tbl, col)
  loop
    if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = c.tbl and column_name = c.col) then
      execute format('drop trigger if exists pas_de_date_future on public.%I', c.tbl);
      execute format('create trigger pas_de_date_future before insert or update on public.%I for each row execute function public.pas_de_date_future(%L)', c.tbl, c.col);
    end if;
  end loop;
end;
$do$;

revoke execute on function public.pas_de_date_future() from public, anon, authenticated;
