// GitHub'da çalışır: Instagram rakamlarını okur, şifreleyip olcum.json'a yazar. Anahtar yalnız burada durduğu için panel kendisi okuyamaz.
import { createCipheriv, randomBytes } from 'node:crypto'
const { GITHUB_REPOSITORY: DEPO, GH_TOKEN, IG_TOKEN, IG_HESAP, SIFRE } = process.env
const ig = async (yol) => {
  const r = await fetch('https://graph.facebook.com/v27.0' + yol, { headers: { Authorization: `Bearer ${IG_TOKEN}` }, signal: AbortSignal.timeout(60000) })
  const j = await r.json().catch(() => ({}))
  if (!r.ok || j.error) throw new Error(j.error?.message || `Instagram ${r.status}`)
  return j
}
const gh = (yontem, yol, veri) => fetch(`https://api.github.com/repos/${DEPO}/${yol}`, { method: yontem, headers: { Authorization: `Bearer ${GH_TOKEN}`, 'User-Agent': 'yayin-paneli' }, body: veri && JSON.stringify(veri) })
const cikti = { an: Date.now() }
try {
  cikti.hesap = await ig(`/${IG_HESAP}?fields=followers_count,media_count`)
  cikti.videolar = (await ig(`/${IG_HESAP}/media?limit=50&fields=id,caption,timestamp,permalink,media_type,like_count,comments_count`)).data
  const izinler = (await ig('/me/permissions')).data
  cikti.izinler = izinler.map((x) => `${x.permission}:${x.status}`)
  cikti.izlenmeIzni = izinler.some((x) => x.permission === 'instagram_manage_insights' && x.status === 'granted')
  if (cikti.izlenmeIzni) for (const v of cikti.videolar) {
    for (const olcu of ['views', 'reach,saved,shares,ig_reels_avg_watch_time']) { // biri verilmezse öbürü yine gelsin
      try { for (const m of (await ig(`/${v.id}/insights?metric=${olcu}`)).data) v[m.name] = m.values?.[0]?.value } catch (e) { cikti.izlenmeHatasi = e.message }
    }
  }
} catch (e) { cikti.hata = e.message }
const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', Buffer.from(SIFRE, 'base64'), iv)
const gizli = Buffer.concat([iv, c.update(JSON.stringify(cikti)), c.final(), c.getAuthTag()]).toString('base64')
const eski = await gh('GET', 'contents/olcum.json')
const r = await gh('PUT', 'contents/olcum.json', { message: 'Rakamlar', content: Buffer.from(JSON.stringify({ gizli })).toString('base64'), ...(eski.ok ? { sha: (await eski.json()).sha } : {}) })
if (!r.ok) { console.log('Yazılamadı', r.status); process.exitCode = 1 }
