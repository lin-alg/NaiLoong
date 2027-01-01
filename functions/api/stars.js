// 固定公开仓库，不转发访客参数或请求头。仅此路径使用 Pages Functions。
export async function onRequestGet({ request, waitUntil }) {
  const key = new Request(new URL("/api/stars", request.url));
  const cache = caches.default;
  const cached = await cache.match(key);
  if (cached) return cached;

  // GitHub 对共享出口的匿名请求可能限流。徽章服务也只接受精确整数。
  const sources = [
    ["https://api.github.com/repos/lin-alg/NaiLoong", data => data.stargazers_count],
    ["https://img.shields.io/github/stars/lin-alg/NaiLoong.json", data =>
      data.label === "stars" && /^\d+$/.test(data.message) ? Number(data.message) : null]
  ];
  for (const [url, readCount] of sources) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1600);
    try {
      const response = await fetch(url, {
        headers: { "User-Agent": "nai-hub-stars" },
        signal: controller.signal
      });
      if (!response.ok) continue;
      const count = readCount(await response.json());
      if (!Number.isSafeInteger(count) || count < 0) continue;
      const result = Response.json({ stargazers_count: count }, {
        headers: { "Cache-Control": "public, max-age=3600" }
      });
      waitUntil(cache.put(key, result.clone()));
      return result;
    } catch { /* 尝试下一来源，均失败时由浏览器回退。 */ }
    finally { clearTimeout(timer); }
  }
  return new Response(null, { status: 503, headers: { "Cache-Control": "no-store" } });
}
