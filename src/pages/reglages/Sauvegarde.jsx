import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { supabase } from '../../lib/supabase'
import { classeurExcel } from '../../lib/xlsx'
import Icon from '../../components/Icon'
import { Panel } from '../../components/ui'

// Backups (director only).
// The backup itself stays OUTSIDE HENZO: every night GitHub exports the database, encrypts it and sends it to a separate
// storage (.github/workflows/sauvegarde.yml, restore: docs/RESTAURATION.md). HENZO shows its result (table sauvegardes,
// written by GitHub), can ask for one now (function lancer-sauvegarde), and lets the director download all the data.

// [table, sheet name in the Excel file]; the push subscriptions (device keys) are left out
const TABLES = [
  ['fermes', 'Fermes et sociétés'], ['profiles', 'Comptes'], ['membres_fermes', 'Accès aux fermes'], ['batiments', 'Bâtiments'],
  ['tiers', 'Clients et fournisseurs'], ['articles', 'Articles'], ['prix_vente', 'Prix de vente'],
  ['bandes', 'Bandes'], ['commandes_poussins', 'Commandes poussins'], ['livraisons_poussins', 'Livraisons poussins'], ['lots_pondeuses', 'Lots pondeuses'],
  ['mortalites', 'Mortalités'], ['pontes', 'Pontes'], ['pesees', 'Pesées'], ['observations', 'Observations'], ['ajustements_oeufs', 'Ajustements œufs'],
  ['mouvements_stock', 'Mouvements de stock'], ['affectations_stock', 'Stock des bandes'], ['comptages_stock_bande', 'Comptages stock bande'],
  ['caisses', 'Caisses'], ['ecritures', 'Mouvements de caisse'], ['transferts_caisses', 'Transferts de caisse'], ['verifications_caisse', 'Vérifications de caisse'],
  ['ventes', 'Ventes'], ['paiements_clients', 'Paiements clients'], ['relances_clients', 'Relances clients'],
  ['depenses', 'Dépenses'], ['paiements_fournisseurs', 'Paiements fournisseurs'],
  ['factures', 'Factures'], ['facture_lignes', 'Lignes de factures'], ['paiements_impots', 'Impôts payés'], ['plan_comptable', 'Plan comptable'],
  ['bilans_bandes', 'Bilans des bandes'], ['capital_bandes', 'Capital des bandes'],
  ['investisseurs', 'Investisseurs'], ['operations_investisseurs', 'Opérations investisseurs'], ['distributions_investisseurs', 'Distributions investisseurs'],
  ['prets', 'Prêts'], ['echeances_prets', 'Échéances des prêts'], ['remboursements_prets', 'Remboursements de prêts'],
  ['employes', 'Personnel'], ['documents_employes', 'Documents du personnel'], ['presences', 'Présences'], ['heures_sup', 'Heures supplémentaires'],
  ['conges', 'Congés'], ['evaluations', 'Évaluations'], ['parametres_paie', 'Paramètres de paie'], ['preparations_paie', 'Préparations de paie'],
  ['periodes_paie', 'Mois de paie'], ['paies', 'Paies'], ['bulletins_paie', 'Bulletins de paie'], ['avances_salaire', 'Avances sur salaire'],
  ['modeles_taches', 'Modèles de tâches'], ['taches', 'Tâches'], ['taches_realisations', 'Tâches réalisées'],
  ['boutiques', 'Boutiques'], ['prix_boutique', 'Prix boutique'], ['envois_boutique', 'Envois boutique'], ['envois_lignes', 'Lignes des envois'],
  ['ventes_boutique', 'Ventes boutique'], ['mouvements_stock_boutique', 'Stock boutique'], ['mouvements_caisse_boutique', 'Caisse boutique'],
  ['clotures_boutique', 'Clôtures boutique'], ['versements_boutique', 'Versements boutique'],
  ['commandes_eleveurs', 'Commandes éleveurs'], ['avances_commandes', 'Avances sur commandes'], ['commissions_recues', 'Commissions'],
  ['achats_intersocietes', 'Achats entre sociétés'], ['formules_aliment', 'Formules aliment'], ['formules_lignes', 'Lignes des formules'], ['fabrications', 'Fabrications'],
  ['admin_documents', 'Documents administratifs'], ['admin_echeances', 'Échéances administratives'], ['admin_terrains', 'Terrains'], ['admin_comptes_bancaires', 'Comptes bancaires'],
  ['demandes_correction', 'Demandes de correction'], ['notifications', 'Notifications'], ['journal_activite', 'Journal des modifications'], ['connexions', 'Connexions'],
  ['sauvegardes', 'Sauvegardes']
]

async function toutLire(table) {
  const rows = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from(table).select('*').range(from, from + 999)
    if (error) {
      // a table this account cannot read (or not created on this database) is simply left out
      if (rows.length === 0) return null
      throw new Error(`${table} : ${error.message}`)
    }
    rows.push(...data)
    if (data.length < 1000) return rows
  }
}

const telecharger = (blob, nom) => {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = nom
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(a.href), 2000)
}

const heure = (d, lang) => new Date(d).toLocaleString(lang, { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
const taille = (o) => (o == null ? '' : o >= 1048576 ? `${(o / 1048576).toLocaleString(undefined, { maximumFractionDigits: 1 })} Mo` : `${Math.max(1, Math.round(o / 1024))} Ko`)

export default function Sauvegarde() {
  return (
    <>
      <EtatSauvegardes />
      <Telechargement />
    </>
  )
}

function EtatSauvegardes() {
  const { t, i18n } = useTranslation()
  const lang = i18n.resolvedLanguage
  const [liste, setListe] = useState(null)
  const [absente, setAbsente] = useState(false)
  const [action, setAction] = useState({ busy: false, error: null, info: null })

  const charger = async () => {
    const { data, error } = await supabase.from('sauvegardes').select('*').order('demandee_le', { ascending: false }).limit(30)
    if (error) { setAbsente(true); setListe([]); return }
    setListe(data)
  }
  useEffect(() => { charger() }, [])
  const enCours = (liste ?? []).some((s) => s.statut === 'en_cours')
  // while a backup runs, look again every 15 seconds
  useEffect(() => {
    if (!enCours) return
    const id = setInterval(charger, 15000)
    return () => clearInterval(id)
  }, [enCours])

  const lancer = async () => {
    setAction({ busy: true, error: null, info: null })
    const { data, error } = await supabase.functions.invoke('lancer-sauvegarde', { body: {} })
    let message = data?.error
    if (error && !message) {
      try { message = (await error.context?.json())?.error } catch { /* ignore */ }
      if (!message) message = /not found|404/i.test(String(error.message ?? '')) || error.context?.status === 404 ? t('sauvegarde.noFunction') : error.message
    }
    setAction({ busy: false, error: message ?? null, info: message ? null : t('sauvegarde.asked') })
    charger()
  }

  if (liste === null) return <Panel icon="cloud" tone="sky" title={t('sauvegarde.autoTitle')}><p className="muted">{t('common.loading')}</p></Panel>

  const derniere = liste[0]
  const reussie = liste.find((s) => s.statut === 'reussie')
  const heures = reussie ? (Date.now() - new Date(reussie.terminee_le ?? reussie.demandee_le).getTime()) / 3600000 : null
  const aJour = heures != null && heures < 30

  return (
    <Panel icon="cloud" tone="sky" title={t('sauvegarde.autoTitle')} subtitle={t('sauvegarde.autoText')}>
      {absente ? (
        <div className="alert warn"><Icon name="alert" size={18} />{t('sauvegarde.noTable')}</div>
      ) : (
        <>
          <div className={`sv-etat ${reussie ? (aJour ? 'ok' : 'retard') : 'aucune'}`}>
            <span className="sv-pastille" />
            <div>
              <strong>{reussie ? t('sauvegarde.lastOk', { d: heure(reussie.terminee_le ?? reussie.demandee_le, lang) }) : t('sauvegarde.never')}</strong>
              <div className="small">
                {reussie ? (aJour ? t('sauvegarde.ago', { n: Math.max(1, Math.round(heures)) }) : t('sauvegarde.late', { n: Math.round(heures) })) : t('sauvegarde.neverHint')}
                {reussie?.taille_octets ? ` · ${taille(reussie.taille_octets)}` : ''}
              </div>
            </div>
          </div>
          {derniere?.statut === 'echouee' && (
            <div className="alert danger"><Icon name="alert" size={18} />
              <span>{t('sauvegarde.lastFailed', { d: heure(derniere.demandee_le, lang) })} {derniere.message}
                {derniere.lien && <> · <a href={derniere.lien} target="_blank" rel="noreferrer">{t('sauvegarde.details')}</a></>}</span>
            </div>
          )}
          {reussie?.stockage === 'github' && <div className="alert warn"><Icon name="alert" size={18} />{t('sauvegarde.githubOnly')}</div>}
        </>
      )}

      {action.error && <div className="alert danger"><Icon name="alert" size={18} />{action.error}</div>}
      {action.info && <div className="alert success"><Icon name="check" size={18} />{action.info}</div>}
      {!absente && (
        <button className="btn primary block" onClick={lancer} disabled={action.busy || enCours}>
          <Icon name="sync" size={18} />{enCours ? t('sauvegarde.running') : action.busy ? t('common.loading') : t('sauvegarde.now')}
        </button>
      )}
      <p className="muted small">{t('sauvegarde.nowHint')}</p>

      {liste.length > 0 && (
        <>
          <h3 className="sv-titre">{t('sauvegarde.history')}</h3>
          <ul className="list">
            {liste.map((s) => (
              <li key={s.id}>
                <div className="grow">
                  <strong>{heure(s.demandee_le, lang)}</strong>
                  <div className="muted small">
                    {t(`sauvegarde.origine.${s.origine}`)}
                    {s.taille_octets ? ` · ${taille(s.taille_octets)}` : ''}
                    {s.stockage ? ` · ${t(`sauvegarde.stockage.${s.stockage}`)}` : ''}
                    {s.statut === 'echouee' && s.message ? ` · ${s.message}` : ''}
                  </div>
                </div>
                <span className={`tag ${s.statut === 'reussie' ? 'ok' : s.statut === 'echouee' ? 'danger' : 'warn'}`}>{t(`sauvegarde.statut.${s.statut}`)}</span>
                {s.lien && <a className="btn ghost sm" href={s.lien} target="_blank" rel="noreferrer" title={t('sauvegarde.details')} aria-label={t('sauvegarde.details')}><Icon name="eye" size={14} /></a>}
              </li>
            ))}
          </ul>
        </>
      )}
      <p className="muted small">{t('sauvegarde.autoWhere')}</p>
    </Panel>
  )
}

function Telechargement() {
  const { t } = useTranslation()
  const [state, setState] = useState({ busy: null, progress: '', error: null, done: null })

  const exporter = async (format) => {
    setState({ busy: format, progress: '', error: null, done: null })
    try {
      const donnees = []
      for (const [i, [table, nom]] of TABLES.entries()) {
        setState((s) => ({ ...s, progress: `${i + 1}/${TABLES.length}` }))
        const rows = await toutLire(table)
        if (rows?.length) donnees.push({ table, nom, rows })
      }
      const total = donnees.reduce((s, d) => s + d.rows.length, 0)
      const date = new Date().toLocaleDateString('en-CA')
      if (format === 'excel') {
        const feuilles = donnees.map(({ nom, rows }) => {
          const colonnes = [...new Set(rows.flatMap((r) => Object.keys(r)))]
          return { nom, colonnes, lignes: rows.map((r) => colonnes.map((c) => r[c])) }
        })
        telecharger(classeurExcel(feuilles), `henzo-donnees-${date}.xlsx`)
      } else {
        const tables = Object.fromEntries(donnees.map((d) => [d.table, d.rows]))
        telecharger(new Blob([JSON.stringify({ exporte_le: new Date().toISOString(), application: 'HENZO', tables }, null, 1)], { type: 'application/json' }), `henzo-donnees-${date}.json`)
      }
      setState({ busy: null, progress: '', error: null, done: t('sauvegarde.done', { n: total.toLocaleString(), f: donnees.length }) })
    } catch (e) {
      setState({ busy: null, progress: '', error: e.message, done: null })
    }
  }

  return (
    <Panel icon="download" tone="green" title={t('sauvegarde.exportTitle')} subtitle={t('sauvegarde.exportHint')}>
      {state.error && <div className="alert danger"><Icon name="alert" size={18} />{state.error}</div>}
      {state.done && <div className="alert success"><Icon name="check" size={18} />{state.done}</div>}
      <button className="btn primary block" onClick={() => exporter('excel')} disabled={!!state.busy}>
        <Icon name="download" size={18} />{state.busy === 'excel' ? `${t('common.loading')} ${state.progress}` : t('sauvegarde.excel')}
      </button>
      <button className="btn ghost block" onClick={() => exporter('json')} disabled={!!state.busy}>
        <Icon name="download" size={18} />{state.busy === 'json' ? `${t('common.loading')} ${state.progress}` : t('sauvegarde.json')}
      </button>
      <p className="muted small">{t('sauvegarde.exportWhere')}</p>
    </Panel>
  )
}
