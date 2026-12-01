/* Aplica a marca da loja (cor e logo) definida em config.js nas duas páginas. */
(() => {
  const b = (window.FIDELIDADE_CONFIG || {}).BRAND || {};
  const cor = /^#([0-9a-f]{6})$/i.test(b.cor || "") ? b.cor : "";
  if (cor) {
    const r = parseInt(cor.slice(1, 3), 16), g = parseInt(cor.slice(3, 5), 16), bl = parseInt(cor.slice(5, 7), 16);
    const lum = (0.299 * r + 0.587 * g + 0.114 * bl) / 255;
    const root = document.documentElement.style;
    root.setProperty("--accent", cor);
    root.setProperty("--accent-ink", lum > 0.6 ? "#111111" : "#ffffff");
  }
  if (b.logo) {
    document.addEventListener("DOMContentLoaded", () => {
      const bar = document.querySelector(".topbar > div");
      if (!bar) return;
      const img = document.createElement("img");
      img.src = b.logo; img.alt = "Logo"; img.className = "logo";
      img.addEventListener("error", () => img.remove());
      bar.prepend(img);
    });
  }
})();
