-- =====================================================================
-- HENZO – 0073 : grosse dépense sans fournisseur de la liste
--
-- Au-delà du seuil (100 000 FCFA par défaut), une dépense ne peut pas
-- rester anonyme. Avant : il fallait toujours un fournisseur de la liste,
-- même pour un loyer, un entretien ou un versement à une personne.
-- Maintenant : un fournisseur de la liste OU le nom de la personne payée
-- (« Payé à », colonne beneficiaire) suffit.
-- Le fournisseur de la liste reste obligatoire pour les achats de stock
-- (poussins, aliment, médicaments) et les achats à crédit (suivi de la dette).
-- Relançable sans erreur.
-- =====================================================================

create or replace function public.tiers_obligatoire()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_seuil numeric := (select seuil_tiers_obligatoire from public.fermes where id = new.ferme_id);
  v_montant numeric;
  v_cat text;
begin
  if tg_table_name = 'ventes' then
    if (to_jsonb(new) ->> 'boutique_id') is not null then return new; end if;   -- vente boutique au comptant
    v_montant := round((to_jsonb(new) ->> 'quantite')::numeric * (to_jsonb(new) ->> 'prix_unitaire')::numeric);
    if (to_jsonb(new) ->> 'client_id') is null and v_montant > v_seuil then
      raise exception 'Vente de % FCFA : indiquez le client (obligatoire au-delà de % FCFA)', v_montant, v_seuil;
    end if;
  else
    v_montant := (to_jsonb(new) ->> 'montant')::numeric;
    v_cat := to_jsonb(new) ->> 'categorie';
    if (to_jsonb(new) ->> 'fournisseur_id') is null and v_montant > v_seuil
       and v_cat not in ('salaires', 'retrait_associe', 'impots_taxes', 'cotisations_sociales') then
      if v_cat in ('poussins', 'aliment', 'medicament') then
        raise exception 'Achat de % FCFA : indiquez le fournisseur (obligatoire au-delà de % FCFA)', v_montant, v_seuil;
      elsif nullif(trim(coalesce(to_jsonb(new) ->> 'beneficiaire', '')), '') is null then
        raise exception 'Dépense de % FCFA : indiquez le fournisseur ou le nom de la personne payée (obligatoire au-delà de % FCFA)', v_montant, v_seuil;
      end if;
    end if;
  end if;
  return new;
end;
$$;
