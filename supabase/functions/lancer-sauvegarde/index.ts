// Supabase Edge Function « lancer-sauvegarde »
// Bouton « Sauvegarder maintenant » de HENZO (Réglages > Sauvegarde), réservé au directeur.
// Elle demande à GitHub de lancer tout de suite la sauvegarde chiffrée (.github/workflows/sauvegarde.yml) ;
// GitHub écrit ensuite le résultat dans la table « sauvegardes » (fonction noter_sauvegarde).
// Secret à créer dans Supabase > Edge Functions > Secrets :
//   GITHUB_SAUVEGARDE_TOKEN : clé GitHub « fine-grained », limitée au dépôt HENZO, droit « Actions : Read and write ».
// Cette clé reste chez Supabase : elle n'est jamais envoyée à l'appli.
// Déploiement : Supabase > Edge Functions > Deploy a new function > Via Editor > nom « lancer-sauvegarde ».
import { createClient } from 'npm:@supabase/supabase-js@2'

const DEPOT = Deno.env.get('GITHUB_DEPOT') ?? 'Ali-Amir-Mohamed/HENZO-Poultry-Egg-Management-System'
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  try {
    const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
      auth: { persistSession: false, autoRefreshToken: false }
    })

    // Qui appelle ? Seul un directeur actif est autorisé.
    const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '')
    const { data: { user }, error: authError } = await admin.auth.getUser(token)
    if (authError || !user) return json({ error: 'Non connecté' }, 401)
    const { data: me } = await admin.from('profiles').select('role, actif').eq('id', user.id).single()
    if (!me || !me.actif || me.role !== 'directeur') return json({ error: 'Réservé au directeur' }, 403)

    const cle = Deno.env.get('GITHUB_SAUVEGARDE_TOKEN')
    if (!cle) return json({ error: 'La clé GitHub n’est pas encore configurée (secret GITHUB_SAUVEGARDE_TOKEN dans Supabase).' }, 400)

    // Une seule sauvegarde à la fois
    const { data: enCours } = await admin.from('sauvegardes').select('id').eq('statut', 'en_cours')
      .gt('demandee_le', new Date(Date.now() - 30 * 60 * 1000).toISOString()).limit(1)
    if (enCours?.length) return json({ error: 'Une sauvegarde est déjà en cours : attendez quelques minutes.' }, 409)

    const { data: demande, error: insertError } = await admin.from('sauvegardes')
      .insert({ origine: 'manuel', demandee_par: user.id }).select('id').single()
    if (insertError) return json({ error: insertError.message }, 400)

    const r = await fetch(`https://api.github.com/repos/${DEPOT}/actions/workflows/sauvegarde.yml/dispatches`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${cle}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'henzo-sauvegarde' },
      body: JSON.stringify({ ref: 'main', inputs: { demande_id: demande.id } })
    })
    if (r.status !== 204) {
      const raison = r.status === 401 ? 'clé GitHub refusée ou expirée' : r.status === 403 || r.status === 404 ? 'la clé GitHub n’a pas le droit « Actions » sur le dépôt HENZO' : `réponse GitHub ${r.status}`
      await admin.from('sauvegardes').update({ statut: 'echouee', terminee_le: new Date().toISOString(), message: `GitHub n’a pas lancé la sauvegarde : ${raison}` }).eq('id', demande.id)
      return json({ error: `GitHub n’a pas lancé la sauvegarde : ${raison}.` }, 502)
    }
    return json({ ok: true, id: demande.id })
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 500)
  }
})
