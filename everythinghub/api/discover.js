const TOPICS = {
  world: "world",
  technology: "technology OR artificial intelligence",
  sports: "sports",
  entertainment: "entertainment OR movies OR music",
  business: "business OR economy OR markets"
};

function clean(value) {
  return String(value ?? "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&amp;/g, "&").replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">").replace(/\s+/g, " ").trim();
}

function dateFromGdelt(value) {
  const m = String(value || "").match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/);
  return m ? new Date(Date.UTC(+m[1], +m[2]-1, +m[3], +m[4], +m[5], +m[6])).toISOString() : "";
}

async function gdelt(query) {
  const u = new URL("https://api.gdeltproject.org/api/v2/doc/doc");
  u.searchParams.set("query", query);
  u.searchParams.set("mode", "ArtList");
  u.searchParams.set("format", "json");
  u.searchParams.set("maxrecords", "15");
  u.searchParams.set("sort", "HybridRel");
  const r = await fetch(u, { headers: { accept: "application/json", "user-agent": "EverythingHub/1.0" }, signal: AbortSignal.timeout(12000) });
  if (!r.ok) throw new Error("GDELT HTTP " + r.status);
  const data = await r.json();
  return (Array.isArray(data.articles) ? data.articles : []).flatMap(a => {
    const title = clean(a.title), url = String(a.url || "");
    if (!title || !/^https?:\/\//i.test(url)) return [];
    let source = clean(a.domain);
    try { source = source || new URL(url).hostname; } catch { return []; }
    return [{ title, url, source, snippet: "", image: "", publishedAt: dateFromGdelt(a.seendate) }];
  });
}

async function bing(query) {
  const r = await fetch("https://www.bing.com/search?q=" + encodeURIComponent(query) + "&format=rss", {
    headers: { accept: "application/rss+xml, application/xml, text/xml", "user-agent": "Mozilla/5.0 (compatible; EverythingHub/1.0)" },
    signal: AbortSignal.timeout(10000)
  });
  if (!r.ok) throw new Error("Bing RSS HTTP " + r.status);
  const xml = await r.text();
  return [...xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)].slice(0, 15).flatMap(m => {
    const item = m[1];
    const get = name => {
      const x = item.match(new RegExp("<" + name + "(?:\\s[^>]*)?>([\\s\\S]*?)</" + name + ">", "i"));
      return x ? clean(x[1]) : "";
    };
    const title = get("title"), url = get("link");
    if (!title || !/^https?:\/\//i.test(url)) return [];
    let source = "Web";
    try { source = new URL(url).hostname; } catch { return []; }
    return [{ title, url, source, snippet: get("description").slice(0, 400), image: "", publishedAt: get("pubDate") }];
  });
}

module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "public, s-maxage=60, stale-while-revalidate=120");
  res.setHeader("Access-Control-Allow-Origin", "*");
  if (req.method !== "GET") return res.status(405).json({ error: "GET required" });
  const topic = String(req.query.topic || "world").toLowerCase();
  const query = TOPICS[topic] || TOPICS.world;
  try {
    let results = await gdelt(query);
    let provider = "GDELT";
    if (!results.length) { results = await bing(query); provider = "Bing RSS fallback"; }
    return res.status(200).json({ topic, provider, count: results.length, results });
  } catch (error) {
    try {
      const results = await bing(query);
      return res.status(200).json({ topic, provider: "Bing RSS fallback", count: results.length, results });
    } catch (fallbackError) {
      return res.status(502).json({ topic, results: [], error: String(error).slice(0, 180), fallbackError: String(fallbackError).slice(0, 180) });
    }
  }
};
