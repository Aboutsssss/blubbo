export function openSidePreview(detail = {}) {
  window.dispatchEvent(new CustomEvent("blubbo-side-preview", { detail }));
}
export const canPreview = name => /\.(html?|md|markdown|docx|xlsx|pptx|pdf|png|jpe?g|gif|webp|svg|txt|csv|tsv|json|js|mjs|jsx|ts|tsx|py|css|xml|ya?ml|go|rs|java|sql|sh|log)$/i.test(name || "");
