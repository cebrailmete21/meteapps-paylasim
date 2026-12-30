// GitHub'ın sunucusunda çalışır: ID'si verilen Instagram videosunu saatinde paylaşır.
// Depo herkese açık: video ve metin şifreli durur, video yalnız paylaşım sırasında açılır. Günlüğe metin yazma.
import { createDecipheriv } from 'node:crypto'
// Sıra: sira/*.json, bitenler: biten/*.json, videolar: "videolar" sürümünün dosyaları.
const DEPO = process.env.GITHUB_REPOSITORY
const GH = process.env.GH_TOKEN
const IG = process.env.IG_TOKEN
const GHAPI = process.env.GH_API || 'https://api.github.com'
const IGAPI = process.env.IG_API || 'https://graph.instagram.com/v27.0'
const ID = process.env.ID
const YUKLE = process.env.GH_UPLOAD || 'https://uploads.github.com'
const EN_GEC = 24 * 3600e3  // bundan çok geciken video paylaşılmaz
const HIZ = Number(process.env.HIZ || 1)
const bekle = (ms) => new Promise((o) => setTimeout(o, ms / HIZ))

async function gh(yontem, yol, veri, ek = {}) {
  const r = await fetch(`${GHAPI}${yol}`, {
    method: yontem, redirect: 'manual', signal: AbortSignal.timeout(60000),
    headers: { Authorization: `Bearer ${GH}`, Accept: 'application/vnd.github+json', 'User-Agent': 'yayin-paneli', ...ek },
    body: veri && JSON.stringify(veri),
  })
  if (r.status >= 400) throw Object.assign(new Error(`GitHub ${r.status}`), { durum: r.status })
  return r
}

function coz(b) { // iv(12) + şifreli veri + etiket(16)
  const c = createDecipheriv('aes-256-gcm', Buffer.from(process.env.SIFRE, 'base64'), b.subarray(0, 12))
  c.setAuthTag(b.subarray(b.length - 16))
  return Buffer.concat([c.update(b.subarray(12, b.length - 16)), c.final()])
}
const varlikSil = (no) => no && gh('DELETE', `/repos/${DEPO}/releases/assets/${no}`).catch(() => {})
const varlikAdresi = async (no) => (await gh('GET', `/repos/${DEPO}/releases/assets/${no}`, null, { Accept: 'application/octet-stream' })).headers.get('location')
async function videoAc(k, uz) {
  const r = await fetch(await varlikAdresi(k.varlik), { signal: AbortSignal.timeout(600000) })
  if (!r.ok) throw new Error('Video indirilemedi')
  const acik = coz(Buffer.from(await r.arrayBuffer()))
  const s = await (await gh('GET', `/repos/${DEPO}/releases/tags/videolar`)).json()
  const y = await fetch(`${YUKLE}/repos/${DEPO}/releases/${s.id}/assets?name=${k.id}-${Date.now()}${uz}`, {
    method: 'POST', body: acik, signal: AbortSignal.timeout(600000),
    headers: { Authorization: `Bearer ${GH}`, 'User-Agent': 'yayin-paneli', 'Content-Type': uz === '.mov' ? 'video/quicktime' : 'video/mp4' },
  })
  if (!y.ok) throw new Error(`Video açılamadı ${y.status}`)
  return (await y.json()).id
}

async function siraOku() {
  const [owner, name] = DEPO.split('/')
  const query = 'query($owner:String!,$name:String!){repository(owner:$owner,name:$name){object(expression:"HEAD:sira"){... on Tree{entries{name oid object{... on Blob{text}}}}}}}'
  const j = await (await gh('POST', '/graphql', { query, variables: { owner, name } })).json()
  if (j.errors) throw new Error('Sıra okunamadı')
  return (j.data.repository.object?.entries || []).filter((e) => e.name.endsWith('.json')).map((e) => ({ ...JSON.parse(e.object.text), sha: e.oid }))
}
const kodla = ({ sha, ...k }) => Buffer.from(JSON.stringify(k, null, 2)).toString('base64')
async function kaydet(k, klasor = 'sira') {
  const r = await gh('PUT', `/repos/${DEPO}/contents/${klasor}/${k.id}.json`, { message: `${k.id}: ${k.durum}`, content: kodla(k), ...(klasor === 'sira' ? { sha: k.sha } : {}) })
  if (klasor === 'sira') k.sha = (await r.json()).content.sha
}
async function bitir(k) {
  try { await kaydet(k, 'biten') } catch (e) { if (e.durum !== 422) throw e }
  await gh('DELETE', `/repos/${DEPO}/contents/sira/${k.id}.json`, { message: `${k.id}: sıradan çıktı`, sha: k.sha }).catch(() => {})
  await varlikSil(k.acik)
  if (k.durum === 'paylasildi') await varlikSil(k.varlik)
}

async function ig(yontem, yol, veri) {
  const r = await fetch(`${IGAPI}${yol}`, {
    method: yontem, signal: AbortSignal.timeout(90000),
    headers: { Authorization: `Bearer ${IG}`, 'Content-Type': 'application/json' }, body: veri && JSON.stringify(veri),
  })
  const j = await r.json().catch(() => ({}))
  if (!r.ok || j.error) throw Object.assign(new Error(j.error?.error_user_msg || j.error?.message || `Instagram ${r.status}`), { kod: j.error?.code })
  return j
}

let hesapNo = null
async function hazirla(k) {
  if (!hesapNo) { const m = await ig('GET', '/me?fields=user_id'); hesapNo = (m.data?.[0] || m).user_id }
  if (k.kap) {
    const { status_code: s } = await ig('GET', `/${k.kap}?fields=status_code`)
    if (s !== 'ERROR' && s !== 'EXPIRED') return s
    k.kap = null
  }
  const g = JSON.parse(coz(Buffer.from(k.gizli, 'base64')))
  await varlikSil(k.acik)
  k.acik = await videoAc(k, g.uz)
  const adres = await varlikAdresi(k.acik)
  if (!adres) throw new Error('Video adresi alınamadı')
  const c = await ig('POST', `/${hesapNo}/media`, {
    media_type: 'REELS', video_url: adres, caption: g.metin, share_to_feed: true,
    ...(g.kapakMs > 0 ? { thumb_offset: g.kapakMs } : {}), ...(g.yapayZeka ? { is_ai_generated: true } : {}),
  })
  k.kap = c.id
  k.durum = 'hazirlaniyor'
  try { await kaydet(k) } catch (e) { await varlikSil(k.acik); throw e }
  return 'IN_PROGRESS'
}

async function paylas(k) {
  let no = null
  try { no = (await ig('POST', `/${hesapNo}/media_publish`, { creation_id: k.kap })).id } catch (e) {
    // Cevap kaybolduysa iki kez paylaşmamak için önce gerçek duruma bak.
    await bekle(5000)
    const { status_code: s } = await ig('GET', `/${k.kap}?fields=status_code`)
    if (s !== 'PUBLISHED') throw e
  }
  k.durum = 'paylasildi'
  k.paylasildi = new Date().toISOString()
  if (no) k.baglanti = await ig('GET', `/${no}?fields=permalink`).then((x) => x.permalink, () => undefined)
}

const biten = new Set()
let hatali = 0
const deneme = {}
for (;;) {
  let sira
  try { sira = await siraOku() } catch (e) { console.log(e.message); await bekle(30000); sira = null; if ((deneme._ = (deneme._ || 0) + 1) > 10) throw e; continue }
  deneme._ = 0
  const simdi = Date.now()
  const isler = sira.filter((k) => k.id === ID && !biten.has(k.id))
  if (!isler.length) break
  let uyku = 60000
  for (const k of isler) {
    const t = Date.parse(k.zaman)
    try {
      if (!IG) throw Object.assign(new Error('Instagram bağlantısı yok. Panelden bağla.'), { kesin: true })
      if (simdi - t > EN_GEC && !k.kap) throw Object.assign(new Error('Yayın saati bir günden fazla geçti.'), { kesin: true })
      const s = await hazirla(k)
      if (s === 'PUBLISHED') { k.durum = 'paylasildi'; k.paylasildi ||= new Date().toISOString() }
      else if (s === 'FINISHED' && t <= Date.now()) await paylas(k)
      else { uyku = Math.min(uyku, s === 'FINISHED' ? Math.max(500, t - Date.now()) : 10000); continue }
      biten.add(k.id)
      console.log(k.id, k.durum)
      await bitir(k)
    } catch (e) {
      console.log(k.id, 'hata:', e.message)
      if (e.durum === 404 || e.durum === 409) { uyku = 5000; if (!(await siraOku().catch(() => [k])).some((x) => x.id === k.id)) biten.add(k.id) } // kullanıcı sildi
      deneme[k.id] = (deneme[k.id] || 0) + 1
      if (!biten.has(k.id) && (e.kesin || e.kod === 190 || deneme[k.id] >= 4)) {
        biten.add(k.id); hatali++
        k.durum = 'hata'; k.hata = e.kod === 190 ? 'Instagram izni bitmiş. Panelden yeniden bağla.' : e.message
        await bitir(k)
      } else uyku = Math.min(uyku, 30000)
    }
  }
  await bekle(uyku)
}
console.log('Bitti.')
if (hatali) process.exitCode = 1 // GitHub e-posta ile haber verir
