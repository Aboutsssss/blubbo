export function openReview(detail = {}) {
  window.dispatchEvent(new CustomEvent("blubbo-open-review", { detail }));
}
export async function reviewApi(url, method = "GET", body) {
  const res = await fetch("/api/code-review" + url, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "请求失败");
  return data;
}
