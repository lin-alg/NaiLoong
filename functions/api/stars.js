// 固定公开仓库，不转发访客参数或请求头。仅此路径使用 Pages Functions。
export async function onRequestGet({ request, waitUntil }) {
  const key = new Request(new URL("/api/stars", request.url));
  const cache = caches.default;
  const cached = await cache.match(key);
  if (cached) return cached;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3000);
  try {
    const response = await fetch("https://api.github.com/repos/lin-alg/NaiLoong", {
      headers: { "User-Agent": "nai-hub-stars" },
      signal: controller.signal
    });
    if (response.ok) {
      const { stargazers_count: count } = await response.json();
      if (Number.isSafeInteger(count) && count >= 0) {
        const result = Response.json({ stargazers_count: count }, {
          headers: { "Cache-Control": "public, max-age=3600" }
        });
        waitUntil(cache.put(key, result.clone()));
        return result;
      }
    }
  } catch { /* 超时或上游不可用时，由浏览器回退。 */ }
  finally { clearTimeout(timer); }
  return new Response(null, { status: 503, headers: { "Cache-Control": "no-store" } });
}
