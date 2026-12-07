import { Link, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { supabase } from '../lib/supabase'
import { must, useQuery } from '../hooks'
import { useAuth } from '../auth/AuthProvider'
import { can, TABLES } from '../config'
import { useAsk, useRun } from '../components/Dialog'
import Icon from '../components/Icon'
import { day, Loading, money, Panel } from '../components/ui'
import { Fact, Timeline, WeightCurve } from '../components/fiche'
import CapitalBande from './ferme/CapitalBande'
import StockBande from '../components/StockBande'

// One broiler flock as a single file: production, mortality, weight, feed,
// expenses, sales, stock used, profitability and full history.
export default function FicheBande() {
  const { id } = useParams()
  const { t, i18n } = useTranslation()
  const { role } = useAuth()
  const ask = useAsk()
  const run = useRun()
  const lang = i18n.resolvedLanguage
  const n = (v, d = 0) => (v == null ? '—' : Number(v).toLocaleString(lang, { maximumFractionDigits: d }))

  const q = useQuery(async () => {
    const [bande, ind, bilan, morts, pesees, conso, ventes, depenses, taches, resultat, livraisons, batiments] = await Promise.all([
      supabase.from(TABLES.bandes).select('*, fournisseur:tiers(nom)').eq('id', id).single(),
      supabase.from('indicateurs_bandes').select('*').eq('bande_id', id).maybeSingle(),
      supabase.from('bilans_bandes').select('*').eq('bande_id', id).maybeSingle(),
      supabase.from(TABLES.mortalites).select('id, date_constat, nombre, cause, created_at').eq('bande_id', id),
      supabase.from(TABLES.pesees).select('id, date_pesee, poids_moyen_g, nombre_peses, created_at').eq('bande_id', id).order('date_pesee'),
      supabase.from(TABLES.mouvementsStock).select('id, date_mouvement, quantite, created_at, article:articles(nom, unite)').eq('bande_id', id).eq('type_mouvement', 'sortie'),
      supabase.from(TABLES.ventes).select('id, date_vente, produit, unite, quantite, prix_unitaire, montant, nombre_sujets, annulee, created_at, client:tiers(nom)').eq('bande_id', id),
      supabase.from(TABLES.depenses).select('id, date_depense, categorie, libelle, montant, statut, annulee, created_at').eq('bande_id', id),
      supabase.from(TABLES.taches).select('id, titre, type_tache, date_prevue, statut, fait_le, produit').eq('bande_id', id).neq('statut', 'annule').order('date_prevue'),
      supabase.from('resultat_bandes').select('*').eq('bande_id', id).maybeSingle(),
      supabase.from('livraisons_poussins').select('id, date_livraison, nombre, notes').eq('bande_id', id).order('date_livraison').order('created_at'),
      supabase.from('batiments').select('id, nom').order('nom')
    ])
    return {
      bande: must(bande), ind: must(ind), bilan: must(bilan), morts: must(morts), pesees: must(pesees),
      conso: must(conso), ventes: must(ventes), depenses: must(depenses), taches: must(taches), resultat: must(resultat),
      livraisons: must(livraisons), batiments: must(batiments)
    }
  }, [id])

  if (!q.data) return <Loading error={q.error} />
  const { bande, bilan, morts, pesees, conso, ventes, depenses, taches, resultat, livraisons } = q.data
  const aVenir = taches.filter((x) => x.statut === 'a_faire')
  const canDeliver = can(role, 'bande.create') && bande.statut === 'en_cours'

  // Chicks delivered in several times: each delivery adds to the flock's initial number
  const ajouterLivraison = async () => {
    const v = await ask.form({ title: t('livraisons.add'), icon: 'drumstick', submit: t('dialog.save'), fields: [
      { name: 'date', label: t('livraisons.dateLabel'), type: 'date', max: new Date().toLocaleDateString('en-CA'), value: new Date().toLocaleDateString('en-CA'), required: true },
      { name: 'nombre', label: t('livraisons.numberLabel'), type: 'number', min: 1, required: true }] })
    if (v) await run(supabase.from('livraisons_poussins').insert({ bande_id: id, date_livraison: v.date, nombre: v.nombre }), q.reload)
  }
  const supprimerLivraison = async (l) => {
    if (!(await ask.confirm(t('livraisons.confirmRemove', { n: l.nombre, d: day(l.date_livraison, lang) }), { title: t('stock.remove'), icon: 'trash', danger: true }))) return
    await run(supabase.from('livraisons_poussins').delete().eq('id', l.id), q.reload)
  }
  // Edit the flock file (strain, building, planned sale, notes)
  const modifier = async () => {
    const v = await ask.form({ title: t('fiche.editTitle', { code: bande.code }), icon: 'drumstick', submit: t('dialog.save'), fields: [
      { name: 'souche', label: t('ferme.strain'), value: bande.souche ?? '' },
      { name: 'batiment_id', label: t('batiments.building'), type: 'select', value: bande.batiment_id ?? '',
        options: [{ value: '', label: '—' }, ...q.data.batiments.map((b) => ({ value: b.id, label: b.nom }))] },
      { name: 'date_vente_prevue', label: t('ferme.plannedSale'), type: 'date', value: bande.date_vente_prevue ?? '' },
      { name: 'notes', label: t('saisie.notes'), type: 'textarea', value: bande.notes ?? '' }] })
    if (v) await run(supabase.from(TABLES.bandes).update({ souche: v.souche || null, batiment_id: v.batiment_id || null,
      date_vente_prevue: v.date_vente_prevue || null, notes: v.notes || null }).eq('id', id), q.reload)
  }
  const batiment = q.data.batiments.find((b) => b.id === bande.batiment_id)
  // Closed flock: show the frozen report ; otherwise live figures
  const ind = bilan ?? q.data.ind

  const events = [
    ...(livraisons.length
      ? livraisons.map((l) => ({ date: l.date_livraison, icon: 'drumstick', tone: 'green', text: t('fiche.ev.arrival', { n: l.nombre }) }))
      : [{ date: bande.date_arrivee, icon: 'drumstick', tone: 'green', text: t('fiche.ev.arrival', { n: bande.nombre_initial }) }]),
    ...morts.map((m) => ({ date: m.date_constat, icon: 'alert', tone: 'rose', text: t('fiche.ev.death', { n: m.nombre }) + (m.cause ? ` · ${m.cause}` : '') })),
    ...pesees.map((p) => ({ date: p.date_pesee, icon: 'scale', tone: 'yolk', text: t('fiche.ev.weight', { g: n(p.poids_moyen_g), n: p.nombre_peses }) })),
    ...conso.map((c) => ({ date: c.date_mouvement, icon: 'box', tone: 'sky', text: `${n(c.quantite, 2)} ${t(`unites.${c.article?.unite}`)} ${c.article?.nom}` })),
    ...ventes.map((v) => ({ date: v.date_vente, icon: 'cart', tone: 'green', cancelled: v.annulee,
      text: `${t('fiche.ev.sale', { n: v.nombre_sujets ?? n(v.quantite, 2), produit: t(`produits.${v.produit}`) })} · ${money(v.montant, lang)}${v.client ? ` · ${v.client.nom}` : ''}` })),
    ...depenses.map((d) => ({ date: d.date_depense, icon: 'receipt', tone: 'rose', cancelled: d.annulee || d.statut === 'rejetee',
      text: `${d.libelle} · ${money(d.montant, lang)}${d.statut === 'a_valider' ? ` (${t('statuts.a_valider')})` : ''}` })),
    ...taches.filter((x) => x.statut === 'fait').map((x) => ({ date: x.fait_le.slice(0, 10), icon: 'check', tone: 'green', text: `${x.titre}${x.produit ? ` · ${x.produit}` : ''}` })),
    ...(bande.date_cloture ? [{ date: bande.date_cloture, icon: 'flag', tone: 'yolk', text: t(`statuts.${bande.statut}`) }] : [])
  ]

  return (
    <div className="stack">
      <Link to="/ferme" className="back"><Icon name="chevron" size={16} className="flip" />{t('fiche.back')}</Link>

      <section className="hero compact">
        <div>
          <p className="hero-date">{t('types.chair_pl')}{bande.souche ? ` · ${bande.souche}` : ''}{bande.fournisseur ? ` · ${bande.fournisseur.nom}` : ''}</p>
          <h1>{bande.code}</h1>
          <span className="chip">{t(`statuts.${bande.statut}`)}</span>
          {batiment && <span className="chip">{batiment.nom}</span>}
          {can(role, 'bande.create') && bande.statut !== 'cloturee' && <button className="btn ghost sm" onClick={modifier}><Icon name="note" size={14} />{t('common.edit')}</button>}
        </div>
        <div className="hero-facts">
          <div><span>{t('dashboard.age')}</span><strong>{t('dashboard.days', { n: ind?.age_jours })}</strong></div>
          <div><span>{t('ferme.remaining')}</span><strong>{n(ind?.restants)} / {n(bande.nombre_initial)}</strong></div>
        </div>
      </section>

      {bilan && (
        <div className="alert success"><Icon name="flag" size={18} />{t('fiche.frozen', { d: day(bilan.fige_le, lang) })}</div>
      )}

      {ind && (
        <>
          <h2 className="section-title"><span className="kpi-icon green sm"><Icon name="chart" size={18} /></span>{bilan ? t('fiche.report') : t('fiche.indicators')}</h2>
          <div className="facts big">
            <Fact label={t('fiche.mortality')} value={`${n(ind.morts)} (${n(ind.taux_mortalite, 1)} %)`} tone={Number(ind.taux_mortalite) > 5 ? 'bad' : ''} />
            <Fact label={t('ferme.sold')} value={n(ind.poulets_vendus)} />
            <Fact label={t('dashboard.weight')} value={ind.poids_moyen_g ? `${n(ind.poids_moyen_g)} g` : '—'} />
            <Fact label={t('fiche.gmq')} value={ind.gmq_g_jour ? `${n(ind.gmq_g_jour, 1)} g/j` : '—'} />
            <Fact label={t('fiche.feed')} value={`${n(ind.aliment_kg)} kg`} />
            <Fact label="FCR" value={n(ind.fcr, 2)} hint={t('fiche.fcrHint')} />
            <Fact label={t('fiche.duration')} value={t('dashboard.days', { n: ind.duree_jours })} />
            <Fact label={t('fiche.liveWeight')} value={`${n(ind.poids_vif_kg)} kg`} />
          </div>

          <Panel icon="wallet" tone="green" title={t('fiche.profitability')}>
            <table className="table money-table">
              <tbody>
                <tr><td>{t('fiche.costFeed')}</td><td>{money(ind.cout_aliment, lang)}</td></tr>
                <tr><td>{t('fiche.costHealth')}</td><td>{money(ind.cout_produits_sante, lang)}</td></tr>
                <tr><td>{t('fiche.costOther')}</td><td>{money(ind.autres_charges_directes, lang)}</td></tr>
                <tr className="sum"><td>{t('fiche.costTotal')}</td><td>{money(ind.cout_total, lang)}</td></tr>
                <tr><td>{t('fiche.turnover')}</td><td>{money(ind.chiffre_affaires, lang)}</td></tr>
                <tr className={`sum ${Number(ind.marge_brute) < 0 ? 'bad' : 'good'}`}><td>{t('fiche.margin')}</td><td>{money(ind.marge_brute, lang)}</td></tr>
                {resultat && (
                  <>
                    <tr><td>{t('fiche.overheadsShare')}</td><td>− {money(resultat.charges_generales, lang)}</td></tr>
                    <tr className={`sum ${Number(resultat.benefice_net) < 0 ? 'bad' : 'good'}`}><td>{t('fiche.netProfit')}</td><td>{money(resultat.benefice_net, lang)}</td></tr>
                    <tr><td>{t('fiche.investors10')}</td><td>− {money(resultat.dix_pourcent_investisseurs, lang)}</td></tr>
                    <tr><td>{t('fiche.loanRepaid')}</td><td>− {money(resultat.remboursements_prets, lang)}</td></tr>
                    <tr className={`sum ${Number(resultat.benefice_disponible) < 0 ? 'bad' : 'good'}`}><td>{t('fiche.availableProfit')}</td><td>{money(resultat.benefice_disponible, lang)}</td></tr>
                  </>
                )}
              </tbody>
            </table>
            {resultat && <p className="muted small">{t('fiche.netNote')}</p>}
            <div className="facts">
              <Fact label={t('fiche.costPerBird')} value={ind.cout_par_poulet_vendu ? money(ind.cout_par_poulet_vendu, lang) : '—'} />
              <Fact label={t('fiche.costPerKg')} value={ind.cout_par_kg ? money(ind.cout_par_kg, lang) : '—'} />
              <Fact label={t('fiche.avgPrice')} value={ind.prix_moyen_poulet ? money(ind.prix_moyen_poulet, lang) : '—'} />
            </div>
            {!bilan && <p className="note"><Icon name="clock" size={16} />{t('fiche.liveNote')}</p>}
          </Panel>
        </>
      )}

      {['directeur', 'finance', 'exploitation'].includes(role) && <CapitalBande bande={bande} />}
      {['directeur', 'exploitation'].includes(role) && <StockBande bande={bande} />}

      {(livraisons.length > 1 || canDeliver) && (
        <Panel icon="drumstick" tone="green" title={t('livraisons.title', { n: bande.nombre_initial })}
          actions={canDeliver ? <button className="btn primary sm" onClick={ajouterLivraison}><Icon name="plus" size={14} />{t('livraisons.add')}</button> : null}>
          <ul className="list">
            {livraisons.map((l) => (
              <li key={l.id}>
                <div className="grow">
                  <strong>{t('livraisons.line', { n: l.nombre })}</strong>
                  <div className="muted small">{day(l.date_livraison, lang)}{l.notes ? ` · ${l.notes}` : ''}</div>
                </div>
                {canDeliver && livraisons.length > 1 && (
                  <button className="btn ghost sm" onClick={() => supprimerLivraison(l)}><Icon name="trash" size={14} /></button>
                )}
              </li>
            ))}
          </ul>
          {canDeliver && <p className="muted small">{t('livraisons.hint')}</p>}
        </Panel>
      )}

      {aVenir.length > 0 && (
        <Panel icon="calendar" tone="yolk" title={t('planning.upcomingForFlock')} actions={<Link to="/planning" className="btn ghost sm">{t('nav.planning')}</Link>}>
          <ul className="list">
            {aVenir.slice(0, 8).map((x) => (
              <li key={x.id}>
                <div className="grow"><strong>{x.titre}</strong>{x.produit && <div className="muted small">{x.produit}</div>}</div>
                <span className={`tag ${x.date_prevue < new Date().toLocaleDateString('en-CA') ? 'danger' : 'warn'}`}>{day(x.date_prevue, lang)}</span>
              </li>
            ))}
          </ul>
        </Panel>
      )}

      {pesees.length > 1 && (
        <Panel icon="scale" tone="yolk" title={t('fiche.growth')}>
          <WeightCurve points={pesees.map((p) => ({ date: p.date_pesee, value: Number(p.poids_moyen_g) }))} lang={lang} />
        </Panel>
      )}

      <Panel icon="clock" tone="sky" title={t('fiche.history')}>
        <Timeline events={events} lang={lang} />
      </Panel>
    </div>
  )
}
