// Servidor do Diário da Pitty. Ler é livre para quem tem o link; gravar exige a chave.
const PARTE = 8 * 1024 * 1024, MAX = 100 * 1024 * 1024, TOTAL = 950 * 1024 * 1024, DIA = 864e5;
const TIPOS = ['image/jpeg', 'video/mp4', 'video/quicktime', 'video/webm'];
const SITE = { 'index.html': 'text/html; charset=utf-8', 'pitty.webp': 'image/webp', 'capa.jpg': 'image/jpeg' };
const CAMPOS = { registros: ['tipo', 'dia', 'valor', 'nota', 'noite', 'hora', 'criado', 'qtd', 'midia', 'video', 'certa'], cuidados: ['texto', 'criado'], feitos: ['dia', 'cid', 'hora'] };
const BASE = { 'X-Robots-Tag': 'noindex, nofollow', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff' };
const CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' blob: data:; media-src 'self' blob:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const json = (d, status = 200) => Response.json(d, { status, headers: { ...BASE, 'Cache-Control': 'no-store' } });
const erro = (m, s) => json({ erro: m }, s);
const hash = async t => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)));
async function confere(req, chave) {
  const dada = req.headers.get('X-Chave');
  if (!dada || !chave) return false;
  const [a, b] = await Promise.all([hash(dada), hash(chave)]);
  return a.reduce((d, x, i) => d | (x ^ b[i]), 0) === 0;
}

export default {
  async fetch(req, env, ctx) {
    try { return await rota(req, env, ctx); } catch (e) { console.error(e); return erro('Algo deu errado. Tente de novo.', 500); }
  }
};

async function rota(req, env, ctx) {
  const url = new URL(req.url), p = url.pathname, ler = req.method === 'GET' || req.method === 'HEAD';
  if (ler) {
    if (p === '/' || p === '/preencher') return site(env, 'index.html');
    if (p === '/robots.txt') return new Response('User-agent: *\nDisallow: /\n');
    if (p.startsWith('/m/')) return midia(req, env, p.slice(3));
    if (p === '/api/estado') return estado(env, url.searchParams.get('dia') || '');
    if (p === '/api/midias') return lista(env);
    if (SITE[p.slice(1)]) return site(env, p.slice(1));
    return erro('Não encontrado', 404);
  }
  if (p.startsWith('/api/site/') && req.method === 'PUT') {
    if (!await confere(req, env.CHAVE_SITE)) return erro('Sem permissão', 401);
    const nome = p.slice(10);
    if (!SITE[nome]) return erro('Arquivo desconhecido', 400);
    await env.KV.put('site/' + nome, await req.arrayBuffer());
    return json({ ok: true });
  }
  if (!await confere(req, env.CHAVE)) return erro('Sem permissão', 401);
  if (p === '/api/doc' && req.method === 'POST') return grava(req, env);
  if (p === '/api/midia' && req.method === 'POST') {
    ctx.waitUntil(limpa(env));
    const { tipo, tam } = await req.json();
    if (!TIPOS.includes(tipo)) return erro('Esse tipo de arquivo não é aceito.', 400);
    if (!Number.isInteger(tam) || tam < 1 || tam > MAX) return erro('O vídeo passa de 100 MB. Mande um mais curto.', 400);
    const uso = await env.DB.prepare('SELECT COALESCE(SUM(tam),0) AS n FROM midia').first('n');
    if (uso + tam > TOTAL) return erro('O espaço de fotos e vídeos encheu. Apague alguns antigos.', 400);
    const id = crypto.randomUUID(), partes = Math.ceil(tam / PARTE);
    await env.DB.prepare('INSERT INTO midia (id,tipo,tam,partes,criado) VALUES (?,?,?,?,?)').bind(id, tipo, tam, partes, Date.now()).run();
    return json({ id, parte: PARTE });
  }
  const m = p.match(/^\/api\/midia\/([\w-]{36})\/(\d+|pronto)$/);
  if (m) {
    const r = await env.DB.prepare('SELECT * FROM midia WHERE id=? AND pronto IS NULL').bind(m[1]).first();
    if (!r) return erro('Envio não encontrado', 404);
    if (m[2] === 'pronto') { await env.DB.prepare('UPDATE midia SET pronto=1 WHERE id=?').bind(r.id).run(); return json({ ok: true }); }
    const n = +m[2], corpo = await req.arrayBuffer();
    if (n >= r.partes || corpo.byteLength !== Math.min(PARTE, r.tam - n * PARTE)) return erro('Envio incompleto. Tente de novo.', 400);
    await env.KV.put(`m/${r.id}/${n}`, corpo);
    return json({ ok: true });
  }
  return erro('Não encontrado', 404);
}

async function site(env, nome) {
  const b = await env.KV.get('site/' + nome, 'arrayBuffer');
  if (!b) return erro('Página ainda não enviada', 404);
  const html = nome === 'index.html';
  return new Response(b, { headers: { ...BASE, 'Content-Type': SITE[nome], 'Cache-Control': html ? 'no-cache' : 'public, max-age=3600', ...(html ? { 'Content-Security-Policy': CSP } : {}) } });
}

async function estado(env, dia) {
  if (!/^\d{4}-\d\d-\d\d$/.test(dia)) return erro('Dia inválido', 400);
  const q = (s, ...v) => env.DB.prepare(`SELECT id,json FROM docs WHERE apagado IS NULL AND ${s}`).bind(...v);
  const r = await env.DB.batch([q("col='registros' AND dia=?", dia), q("col='cuidados'"), q("col='feitos' AND dia=?", dia)]);
  const [registros, cuidados, feitos] = r.map(x => x.results.map(d => ({ ...JSON.parse(d.json), id: d.id })));
  return json({ registros, cuidados, feitos });
}

// Lista usada para a cópia no Google Drive
async function lista(env) {
  const { results } = await env.DB.prepare("SELECT json FROM docs WHERE col='registros' AND apagado IS NULL AND json LIKE '%\"tipo\":\"foto\"%' ORDER BY dia").all();
  return json(results.map(r => { const d = JSON.parse(r.json); return { id: d.midia, dia: d.dia, hora: d.hora, video: !!d.video, legenda: d.nota }; }));
}

async function grava(req, env) {
  const texto = await req.text();
  if (texto.length > 8000) return erro('Texto grande demais', 400);
  const { op, col, id, dados } = JSON.parse(texto);
  if (!CAMPOS[col] || !/^[\w-]{1,100}$/.test(id || '')) return erro('Registro inválido', 400);
  if (op === 'set') {
    const d = {};
    for (const c of CAMPOS[col]) if (['string', 'number', 'boolean'].includes(typeof dados?.[c])) d[c] = dados[c];
    if (col !== 'cuidados' && !/^\d{4}-\d\d-\d\d$/.test(d.dia || '')) return erro('Dia inválido', 400);
    await env.DB.prepare('INSERT INTO docs (col,id,dia,json) VALUES (?,?,?,?) ON CONFLICT(col,id) DO UPDATE SET dia=excluded.dia, json=excluded.json, apagado=NULL').bind(col, id, d.dia || null, JSON.stringify(d)).run();
    return json({ ok: true });
  }
  if (op !== 'del' && op !== 'volta') return erro('Pedido inválido', 400);
  const quando = op === 'del' ? Date.now() : null;
  const r = await env.DB.prepare('UPDATE docs SET apagado=? WHERE col=? AND id=? RETURNING json').bind(quando, col, id).first();
  const mid = r && JSON.parse(r.json).midia;
  if (mid) await env.DB.prepare('UPDATE midia SET apagado=? WHERE id=?').bind(quando, mid).run();
  return json({ ok: true });
}

async function midia(req, env, id) {
  const r = await env.DB.prepare('SELECT * FROM midia WHERE id=? AND pronto=1 AND apagado IS NULL').bind(id).first();
  if (!r) return erro('Não encontrado', 404);
  const h = { ...BASE, 'Content-Type': r.tipo === 'video/quicktime' ? 'video/mp4' : r.tipo, 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, max-age=3600' };
  const parte = n => env.KV.get(`m/${id}/${n}`, 'arrayBuffer');
  const faixa = (req.headers.get('Range') || '').match(/^bytes=(\d*)-(\d*)$/);
  if (faixa && (faixa[1] || faixa[2])) {
    const ini = faixa[1] ? +faixa[1] : Math.max(0, r.tam - +faixa[2]);
    if (ini >= r.tam) return new Response(null, { status: 416, headers: { ...h, 'Content-Range': `bytes */${r.tam}` } });
    // Responde no máximo até o fim da parte; o navegador pede o resto em seguida.
    const n = Math.floor(ini / PARTE), fim = Math.min(faixa[1] && faixa[2] ? +faixa[2] : r.tam - 1, (n + 1) * PARTE - 1, r.tam - 1);
    if (fim < ini) return new Response(null, { status: 416, headers: h });
    const b = await parte(n);
    if (!b) return erro('Ainda chegando', 404);
    return new Response(b.slice(ini - n * PARTE, fim - n * PARTE + 1), { status: 206, headers: { ...h, 'Content-Range': `bytes ${ini}-${fim}/${r.tam}` } });
  }
  h['Content-Length'] = String(r.tam);
  if (req.method === 'HEAD') return new Response(null, { headers: h });
  if (r.partes === 1) { const b = await parte(0); return b ? new Response(b, { headers: h }) : erro('Ainda chegando', 404); }
  let n = 0;
  return new Response(new ReadableStream({
    async pull(c) {
      if (n >= r.partes) return c.close();
      const b = await parte(n++);
      b ? c.enqueue(new Uint8Array(b)) : c.error(Error('parte ausente'));
    }
  }), { headers: h });
}

// Some de vez com o que foi apagado, ou ficou pela metade, há mais de um dia
async function limpa(env) {
  const t = Date.now() - DIA;
  const { results } = await env.DB.prepare('SELECT id,partes FROM midia WHERE apagado<? OR (pronto IS NULL AND criado<?) LIMIT 5').bind(t, t).all();
  for (const r of results) {
    for (let n = 0; n < r.partes; n++) await env.KV.delete(`m/${r.id}/${n}`);
    await env.DB.prepare('DELETE FROM midia WHERE id=?').bind(r.id).run();
  }
}
