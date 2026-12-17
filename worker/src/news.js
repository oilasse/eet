// Headlines from RSS and Atom feeds, fetched for the app (browsers can't read most feeds
// directly). Each feed is cached for 10 minutes. Only https feeds that look like RSS or Atom
// are read, up to 2 MB each.

const MAX_FEEDS = 10;
const MAX_BYTES = 2e6;
const PER_FEED = 25;
const TTL = 600;

const decode = s => decode1(decode1(s));      // twice: Atom html titles are escaped twice
const decode1 = s => s
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/<[^>]+>/g, '')
  .replace(/&#x([0-9a-f]+);/gi, (m, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (m, d) => String.fromCodePoint(+d))
  .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ')
  .replace(/&amp;/g, '&')
  .replace(/\s+/g, ' ').trim();

const tag = (block, name) => {
  const m = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i').exec(block);
  return m ? m[1] : '';
};

// [{title, link, ts}] from feed XML, newest first
export function parseFeed(xml) {
  const items = [];
  const atom = /<feed[\s>]/i.test(xml) && !/<rss[\s>]/i.test(xml);
  const re = atom ? /<entry[\s>][\s\S]*?<\/entry>/gi : /<item[\s>][\s\S]*?<\/item>/gi;
  for (const m of xml.matchAll(re)) {
    const b = m[0];
    const title = decode(tag(b, 'title'));
    if (!title) continue;
    let link = '';
    if (atom) {
      const alt = /<link[^>]*rel=["']alternate["'][^>]*>/i.exec(b) || /<link(?![^>]*rel=)[^>]*>/i.exec(b) || /<link[^>]*>/i.exec(b);
      link = alt ? (/href=["']([^"']+)["']/i.exec(alt[0]) || [])[1] || '' : '';
    } else {
      link = decode(tag(b, 'link')) || decode(tag(b, 'guid'));
    }
    const when = decode(tag(b, 'pubDate') || tag(b, 'published') || tag(b, 'updated') || tag(b, 'dc:date'));
    const ts = Date.parse(when) || null;
    if (!/^https?:\/\//.test(link)) link = '';
    items.push({ title: title.slice(0, 300), link: link.replace(/&amp;/g, '&'), ts });
  }
  items.sort((a, b) => (b.ts || 0) - (a.ts || 0));
  return items.slice(0, PER_FEED);
}

export function feedTitle(xml) {
  const ch = /<channel[\s>][\s\S]*?<\/channel>/i.exec(xml);
  const head = ch ? ch[0].split(/<item[\s>]/i)[0] : xml.split(/<entry[\s>]/i)[0];
  return decode(tag(head, 'title')).slice(0, 60);
}

async function readCapped(res) {
  const reader = res.body.getReader();
  const chunks = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.length;
    if (n > MAX_BYTES) { reader.cancel(); throw new Error('feed too large'); }
    chunks.push(value);
  }
  const all = new Uint8Array(n);
  let i = 0;
  for (const c of chunks) { all.set(c, i); i += c.length; }
  return new TextDecoder().decode(all);
}

async function oneFeed(url, ctx) {
  const cache = caches.default;
  const key = new Request(`https://eet-news.cache/${encodeURIComponent(url)}`);
  const hit = await cache.match(key);
  if (hit) return hit.json();
  let out;
  try {
    const res = await fetch(url, { headers: { 'User-Agent': 'EET headlines (github.com/oilasse/eet)', Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml' }, redirect: 'follow' });
    if (!res.ok) throw new Error(`feed ${res.status}`);
    const xml = await readCapped(res);
    if (!/<(rss|feed|rdf:RDF)[\s>]/i.test(xml.slice(0, 4000))) throw new Error('not an RSS or Atom feed');
    out = { url, title: feedTitle(xml), items: parseFeed(xml) };
  } catch (e) {
    out = { url, error: String(e.message || e).slice(0, 120), items: [] };
  }
  const resp = new Response(JSON.stringify(out), { headers: { 'Content-Type': 'application/json', 'Cache-Control': `max-age=${out.error ? 120 : TTL}` } });
  ctx?.waitUntil?.(cache.put(key, resp.clone()));
  return out;
}

export async function news(urls, ctx) {
  const list = [...new Set(urls)].filter(u => /^https:\/\/[^\s]+$/.test(u) && u.length < 500).slice(0, MAX_FEEDS);
  return { feeds: await Promise.all(list.map(u => oneFeed(u, ctx))) };
}
