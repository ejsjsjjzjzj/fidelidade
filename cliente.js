/* Fidelidade — página do cliente
 * Com Supabase: chama as funções públicas consultar_cartao / entrar_no_programa.
 * Sem Supabase (config.js vazio): lê os dados de demonstração salvos pelo painel do lojista
 * no mesmo navegador.
 */
(() => {
  const cfg = window.FIDELIDADE_CONFIG || {};
  const USE_SB = !!(cfg.SUPABASE_URL && cfg.SUPABASE_ANON_KEY && window.supabase);
  const sb = USE_SB ? window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY) : null;
  const DEMO_KEY = "fidelidade_demo_v1";
  const TEL_KEY = "fidelidade_cliente_tel";
  const slug = new URLSearchParams(location.search).get("loja") || "";

  const $ = (s) => document.querySelector(s);
  const show = (id, on = true) => $(id).classList.toggle("hidden", !on);

  function h(tag, props = {}, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === "class") el.className = v; else if (v != null && v !== false) el.setAttribute(k, v);
    }
    for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid);
    return el;
  }

  function normTel(raw) {
    let d = String(raw || "").replace(/\D/g, "");
    if ((d.length === 12 || d.length === 13) && d.startsWith("55")) d = d.slice(2);
    return d;
  }
  const telValido = (d) => d.length === 10 || d.length === 11;
  function fmtTel(d) {
    if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
    if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
    return d;
  }
  const store = {
    get() { try { return localStorage.getItem(TEL_KEY) || ""; } catch { return ""; } },
    set(v) { try { localStorage.setItem(TEL_KEY, v); } catch {} },
    del() { try { localStorage.removeItem(TEL_KEY); } catch {} },
  };

  let toastTimer;
  function toast(msg) {
    const t = $("#toast"); t.textContent = msg; t.classList.remove("hidden");
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.add("hidden"), 2500);
  }

  // ---------- acesso aos dados ----------
  function demoData() {
    try { return JSON.parse(localStorage.getItem(DEMO_KEY)); } catch { return null; }
  }
  function demoCartao(tel) {
    const d = demoData();
    if (!d) return { erro: "demo_vazio" };
    const l = d.loja, base = { loja: l.nome, meta: l.meta_pontos, premio: l.premio };
    const c = d.clientes.find((x) => x.telefone === tel);
    if (!c) return { ...base, cadastrado: false };
    let pts = 0, res = 0;
    for (const m of d.movs) if (m.cliente_id === c.id) (m.tipo === "ponto" ? pts++ : res++);
    return { ...base, cadastrado: true, nome: c.nome, saldo: Math.max(0, pts - res * l.meta_pontos) };
  }
  async function consultar(tel) {
    if (!USE_SB) return demoCartao(tel);
    const { data, error } = await sb.rpc("consultar_cartao", { p_slug: slug, p_tel: tel });
    if (error) throw error;
    return data;
  }
  async function cadastrar(tel, nome) {
    if (!USE_SB) {
      const d = demoData();
      if (!d) return { erro: "demo_vazio" };
      d.clientes.push({
        id: (crypto.randomUUID ? crypto.randomUUID() : String(Date.now())),
        loja_id: d.loja.id, telefone: tel, nome: nome || null, created_at: new Date().toISOString(),
      });
      localStorage.setItem(DEMO_KEY, JSON.stringify(d));
      return demoCartao(tel);
    }
    const { data, error } = await sb.rpc("entrar_no_programa", { p_slug: slug, p_tel: tel, p_nome: nome || "" });
    if (error) throw error;
    return data;
  }

  // ---------- telas ----------
  let telAtual = "";
  let timer = null;
  let ultimoSaldo = null;

  function mostrarErro(msg) {
    show("#tel-form", false); show("#novo-form", false); show("#cartao", false);
    const e = $("#erro"); e.replaceChildren(h("p", {}, msg)); show("#erro");
  }

  function pintarCartao(r) {
    $("#loja-nome").textContent = r.loja;
    $("#c-nome").textContent = r.nome || "Seu cartão";
    $("#c-tel").textContent = fmtTel(telAtual);
    const stamps = $("#c-stamps"); stamps.replaceChildren();
    for (let i = 1; i <= r.meta; i++) {
      stamps.append(h("div", { class: "stamp" + (i <= r.saldo ? " on" : "") }, i <= r.saldo ? "✓" : String(i)));
    }
    const pronto = r.saldo >= r.meta;
    $("#c-txt").textContent = pronto ? `${r.saldo} de ${r.meta} pontos` : `${r.saldo} de ${r.meta} pontos — faltam ${r.meta - r.saldo}`;
    const pr = $("#c-premio");
    pr.textContent = `🎁 Seu prêmio está liberado: ${r.premio}! Avise o atendente.`;
    pr.classList.toggle("hidden", !pronto);
    if (ultimoSaldo !== null && r.saldo > ultimoSaldo) toast("Você ganhou um ponto! 🎉");
    ultimoSaldo = r.saldo;
  }

  async function abrir(tel, silencioso = false) {
    telAtual = tel;
    let r;
    try { r = await consultar(tel); }
    catch (e) {
      console.error(e);
      if (!silencioso) $("#tel-msg").textContent = "Não foi possível consultar agora. Tente de novo.";
      return;
    }
    if (r.erro === "loja_nao_encontrada") { mostrarErro("Link inválido: essa loja não foi encontrada. Peça o QR code ao atendente."); return; }
    if (r.erro === "demo_vazio") { mostrarErro("Modo demonstração: abra primeiro o painel do lojista (index.html) neste mesmo navegador."); return; }
    $("#loja-nome").textContent = r.loja;
    $("#regra").textContent = `Junte ${r.meta} pontos e ganhe: ${r.premio}.`;

    if (!r.cadastrado) {
      show("#tel-form", false); show("#cartao", false); show("#novo-form");
      stop();
      return;
    }
    store.set(tel);
    show("#tel-form", false); show("#novo-form", false); show("#cartao");
    pintarCartao(r);
    start();
  }

  function start() { stop(); timer = setInterval(() => abrir(telAtual, true), 5000); }
  function stop() { if (timer) { clearInterval(timer); timer = null; } }

  // ---------- eventos ----------
  $("#tel-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const tel = normTel($("#tel").value);
    if (!telValido(tel)) { $("#tel-msg").textContent = "Telefone inválido. Use DDD + número."; return; }
    $("#tel-msg").textContent = "";
    ultimoSaldo = null;
    abrir(tel);
  });
  $("#novo-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      const r = await cadastrar(telAtual, $("#nome").value.trim());
      if (r.erro) { toast("Não foi possível cadastrar."); return; }
      ultimoSaldo = null;
      await abrir(telAtual);
      toast("Bem-vindo(a) ao programa!");
    } catch (err) { console.error(err); toast("Erro ao cadastrar. Tente de novo."); }
  });
  $("#novo-voltar").addEventListener("click", () => { show("#novo-form", false); show("#tel-form"); });
  $("#c-sair").addEventListener("click", () => {
    stop(); store.del(); ultimoSaldo = null; $("#tel").value = "";
    show("#cartao", false); show("#tel-form");
  });

  // ---------- início ----------
  (async function boot() {
    if (!USE_SB) show("#demo-badge");
    else if (!slug) { mostrarErro("Link incompleto. Peça o QR code ao atendente da loja."); return; }
    const salvo = store.get();
    if (salvo && telValido(salvo)) { $("#tel").value = fmtTel(salvo); abrir(salvo, true); }
    else if (!USE_SB) {
      const d = demoData();
      if (d) $("#loja-nome").textContent = d.loja.nome;
    }
  })();
})();
