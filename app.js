/* Fidelidade — painel do lojista
 * Dois "backends" com a mesma interface:
 *   Local  -> localStorage (modo demonstração, sem configurar nada)
 *   Remote -> Supabase (quando config.js tem URL e chave)
 * Todo o resto do app só conversa com `B` (o backend ativo).
 */
(() => {
  const cfg = window.FIDELIDADE_CONFIG || {};
  const USE_SB = !!(cfg.SUPABASE_URL && cfg.SUPABASE_ANON_KEY && window.supabase);
  const DAY = 86400000;

  const $ = (s) => document.querySelector(s);
  const uid = () =>
    (window.crypto && crypto.randomUUID) ? crypto.randomUUID()
      : Date.now().toString(36) + Math.random().toString(16).slice(2);

  // cria elementos sem innerHTML (evita injeção de HTML vindo de nomes de clientes)
  function h(tag, props = {}, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === "class") el.className = v;
      else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
      else if (v !== false && v != null) el.setAttribute(k, v);
    }
    for (const kid of kids.flat()) {
      if (kid == null || kid === false) continue;
      el.append(kid);
    }
    return el;
  }

  // ---------- telefone ----------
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

  // ---------- backend LOCAL (demo) ----------
  const KEY = "fidelidade_demo_v1";
  function seed() {
    const now = Date.now();
    const loja = { id: "demo", nome: "Café do Bairro", meta_pontos: 10, premio: "Café grátis" };
    // [telefone, nome, pontos, dias desde o último ponto]
    const gente = [
      ["11987654321", "Ana Souza", 7, 1],
      ["11976543210", "Bruno Lima", 10, 2],
      ["11965432109", "Carla Dias", 3, 40],
      ["11954321098", "Diego Alves", 5, 35],
      ["11943210987", "Elisa Rocha", 2, 0],
    ];
    const clientes = [], movs = [];
    for (const [telefone, nome, pontos, ultimo] of gente) {
      const c = { id: uid(), loja_id: "demo", telefone, nome, created_at: new Date(now - (ultimo + pontos * 3) * DAY).toISOString() };
      clientes.push(c);
      for (let k = 0; k < pontos; k++) {
        movs.push({ id: uid(), cliente_id: c.id, tipo: "ponto", created_at: new Date(now - (ultimo + k * 3) * DAY).toISOString() });
      }
    }
    return { loja, clientes, movs };
  }
  const Local = {
    async init() { if (!localStorage.getItem(KEY)) this.reset(); },
    reset() { localStorage.setItem(KEY, JSON.stringify(seed())); },
    read() { return JSON.parse(localStorage.getItem(KEY)); },
    write(d) { localStorage.setItem(KEY, JSON.stringify(d)); },
    async load() { return this.read(); },
    async saveLoja(p) { const d = this.read(); Object.assign(d.loja, p); this.write(d); },
    async createCliente(telefone, nome) {
      const d = this.read();
      const c = { id: uid(), loja_id: d.loja.id, telefone, nome: nome || null, created_at: new Date().toISOString() };
      d.clientes.push(c); this.write(d); return c;
    },
    async addMov(cliente_id, tipo) {
      const d = this.read();
      d.movs.push({ id: uid(), cliente_id, tipo, created_at: new Date().toISOString() });
      this.write(d);
    },
  };

  // ---------- backend REMOTO (Supabase) ----------
  const sb = USE_SB ? window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY) : null;
  async function fetchAll(table, build) {
    // o Supabase devolve no máximo 1000 linhas por consulta; pagina de 1000 em 1000
    let all = [], from = 0;
    for (;;) {
      const { data, error } = await build(sb.from(table).select("*")).range(from, from + 999);
      if (error) throw error;
      all = all.concat(data);
      if (data.length < 1000) return all;
      from += 1000;
    }
  }
  const Remote = {
    async load() {
      const { data: lojas, error } = await sb.from("lojas").select("*").limit(1);
      if (error) throw error;
      let loja = lojas[0];
      if (!loja) {
        const r = await sb.from("lojas").insert({}).select().single();
        if (r.error) throw r.error;
        loja = r.data;
      }
      const clientes = await fetchAll("clientes", (q) => q.eq("loja_id", loja.id).order("created_at"));
      const movs = await fetchAll("movimentacoes", (q) => q.order("created_at")); // RLS já filtra pela loja
      return { loja, clientes, movs };
    },
    async saveLoja(p) {
      const { error } = await sb.from("lojas").update(p).eq("id", S.loja.id);
      if (error) throw error;
    },
    async createCliente(telefone, nome) {
      const { data, error } = await sb.from("clientes")
        .insert({ loja_id: S.loja.id, telefone, nome: nome || null }).select().single();
      if (error) throw error;
      return data;
    },
    async addMov(cliente_id, tipo) {
      const { error } = await sb.from("movimentacoes").insert({ cliente_id, tipo });
      if (error) throw error;
    },
  };

  let B = null;                       // backend ativo
  let S = { loja: null, clientes: [], movs: [] };
  let atual = null;                   // id do cliente exibido no Atendimento

  // ---------- cálculos (tudo derivado das movimentações) ----------
  function resumo() {
    const m = new Map();
    for (const c of S.clientes) m.set(c.id, { pontos: 0, resgates: 0, ultima: 0, dias: new Set() });
    for (const mv of S.movs) {
      const r = m.get(mv.cliente_id);
      if (!r) continue;
      const t = new Date(mv.created_at).getTime();
      if (mv.tipo === "ponto") { r.pontos++; r.dias.add(new Date(t).toDateString()); }
      else r.resgates++;
      if (t > r.ultima) r.ultima = t;
    }
    const meta = S.loja.meta_pontos;
    for (const r of m.values()) r.saldo = Math.max(0, r.pontos - r.resgates * meta);
    return m;
  }

  // ---------- UI helpers ----------
  let toastTimer;
  function toast(msg, erro = false) {
    const t = $("#toast");
    t.textContent = msg;
    t.style.background = erro ? "var(--danger)" : "";
    t.classList.remove("hidden");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.add("hidden"), 2500);
  }
  async function run(btn, fn, okMsg) {
    btn.disabled = true;
    try { await fn(); await refresh(); toast(okMsg); }
    catch (e) { console.error(e); toast("Erro: " + (e.message || e), true); btn.disabled = false; }
  }
  const waLink = (tel, txt) => `https://wa.me/55${tel}?text=${encodeURIComponent(txt)}`;

  // ---------- telas ----------
  function renderBusca(tel) {
    const box = $("#resultado");
    box.replaceChildren();
    const c = S.clientes.find((x) => x.telefone === tel);
    if (!c) {
      atual = null;
      const nome = h("input", { placeholder: "Nome (opcional)", maxlength: "60" });
      const btn = h("button", { class: "btn primary big", type: "button" }, "Cadastrar e dar 1º ponto");
      btn.addEventListener("click", () => run(btn, async () => {
        const novo = await B.createCliente(tel, nome.value.trim());
        await B.addMov(novo.id, "ponto");
        atual = novo.id;
      }, "Cliente cadastrado, +1 ponto!"));
      box.append(h("div", { class: "card" },
        h("p", {}, `${fmtTel(tel)} ainda não está cadastrado.`),
        h("label", {}, "Nome", nome), btn));
      return;
    }
    atual = c.id;
    renderCliente();
  }

  function renderCliente() {
    const box = $("#resultado");
    box.replaceChildren();
    const c = S.clientes.find((x) => x.id === atual);
    if (!c) return;
    const r = resumo().get(c.id);
    const meta = S.loja.meta_pontos;
    const pronto = r.saldo >= meta;

    const stamps = h("div", { class: "stamps" });
    for (let i = 1; i <= meta; i++) stamps.append(h("div", { class: "stamp" + (i <= r.saldo ? " on" : "") }, i <= r.saldo ? "✓" : i));

    const card = h("div", { class: "card" },
      h("div", { class: "cliente-head" },
        h("span", { class: "cliente-nome" }, c.nome || "Cliente sem nome"),
        h("span", { class: "muted" }, fmtTel(c.telefone))),
      stamps,
      h("p", { class: "pontos-txt" }, pronto
        ? `${r.saldo} de ${meta} pontos`
        : `${r.saldo} de ${meta} pontos — faltam ${meta - r.saldo}`));

    const actions = h("div", { class: "actions" });
    if (pronto) {
      card.append(h("div", { class: "premio-box" }, `🎁 Prêmio liberado: ${S.loja.premio}`));
      const bR = h("button", { class: "btn primary big", type: "button" }, "Resgatar prêmio");
      bR.addEventListener("click", () => run(bR, () => B.addMov(c.id, "resgate"), "Prêmio resgatado!"));
      actions.append(bR);
    } else {
      const bP = h("button", { class: "btn primary big", type: "button" }, "+1 ponto");
      bP.addEventListener("click", () => run(bP, () => B.addMov(c.id, "ponto"), "+1 ponto registrado"));
      actions.append(bP);
    }
    const bN = h("button", { class: "btn ghost", type: "button" }, "Novo atendimento");
    bN.addEventListener("click", () => {
      atual = null; $("#resultado").replaceChildren();
      $("#busca-tel").value = ""; $("#busca-tel").focus();
    });
    actions.append(bN);
    card.append(actions);
    box.append(card);
  }

  function renderClientes() {
    const q = $("#filtro").value.trim().toLowerCase();
    const qd = q.replace(/\D/g, "");
    const res = resumo();
    const lista = $("#lista-clientes");
    lista.replaceChildren();
    const itens = S.clientes
      .filter((c) => !q || (c.nome || "").toLowerCase().includes(q) || (qd && c.telefone.includes(qd)))
      .sort((a, b) => res.get(b.id).ultima - res.get(a.id).ultima);
    if (!itens.length) { lista.append(h("p", { class: "muted" }, "Nenhum cliente encontrado.")); return; }
    for (const c of itens) {
      const r = res.get(c.id);
      lista.append(h("div", { class: "row" },
        h("div", { class: "info" },
          h("strong", {}, c.nome || "Sem nome"),
          h("span", { class: "muted" }, fmtTel(c.telefone))),
        h("span", {}, `${r.saldo}/${S.loja.meta_pontos}`)));
    }
  }

  function renderPainel() {
    const res = resumo();
    const ini = new Date(); ini.setDate(1); ini.setHours(0, 0, 0, 0);
    const doMes = S.movs.filter((m) => new Date(m.created_at) >= ini);
    const voltaram = [...res.values()].filter((r) => r.dias.size >= 2).length;
    const dados = [
      [S.clientes.length, "clientes cadastrados"],
      [doMes.filter((m) => m.tipo === "ponto").length, "pontos no mês"],
      [doMes.filter((m) => m.tipo === "resgate").length, "prêmios resgatados no mês"],
      [voltaram, "clientes que voltaram"],
    ];
    const g = $("#stats");
    g.replaceChildren(...dados.map(([n, t]) => h("div", { class: "stat" }, h("b", {}, n), h("span", {}, t))));

    const corte = Date.now() - 30 * DAY;
    const sumidos = S.clientes
      .filter((c) => { const r = res.get(c.id); return r.pontos > 0 && r.ultima < corte; })
      .sort((a, b) => res.get(a.id).ultima - res.get(b.id).ultima);
    const box = $("#sumidos");
    box.replaceChildren();
    if (!sumidos.length) { box.append(h("p", { class: "muted" }, "Ninguém sumido por enquanto. 🎉")); return; }
    for (const c of sumidos) {
      const r = res.get(c.id);
      const dias = Math.floor((Date.now() - r.ultima) / DAY);
      const msg = `Oi${c.nome ? ", " + c.nome.split(" ")[0] : ""}! Sentimos sua falta na ${S.loja.nome}. Você já tem ${r.saldo} pontos no cartão fidelidade, venha aproveitar!`;
      box.append(h("div", { class: "row" },
        h("div", { class: "info" },
          h("strong", {}, c.nome || fmtTel(c.telefone)),
          h("span", { class: "muted" }, `${dias} dias sem vir · ${r.saldo} pontos`)),
        h("a", { class: "btn small primary", href: waLink(c.telefone, msg), target: "_blank", rel: "noopener" }, "Chamar")));
    }
  }

  function renderConfig() {
    $("#cfg-nome").value = S.loja.nome;
    $("#cfg-meta").value = S.loja.meta_pontos;
    $("#cfg-premio").value = S.loja.premio;
    renderLinkCliente();
  }

  // link + QR code da página do cliente
  function renderLinkCliente() {
    const u = new URL("cliente.html", location.href);
    if (USE_SB && S.loja.slug) u.searchParams.set("loja", S.loja.slug);
    const link = u.toString();
    $("#link-cliente").value = link;
    $("#btn-abrir-cliente").href = link;
    const cz = new URL("cartaz.html", location.href);
    if (USE_SB && S.loja.slug) cz.searchParams.set("loja", S.loja.slug);
    cz.searchParams.set("nome", S.loja.nome);
    cz.searchParams.set("meta", S.loja.meta_pontos);
    cz.searchParams.set("premio", S.loja.premio);
    $("#btn-cartaz").href = cz.toString();
    const cv = $("#qr");
    const ctx = cv.getContext("2d");
    ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, cv.width, cv.height);
    if (!window.qrcode) return; // biblioteca não carregou (sem internet): o link continua disponível
    const qr = window.qrcode(0, "M");
    qr.addData(link); qr.make();
    const n = qr.getModuleCount(), cell = Math.floor(cv.width / (n + 2));
    const off = Math.floor((cv.width - cell * n) / 2);
    ctx.fillStyle = "#000";
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) ctx.fillRect(off + c * cell, off + r * cell, cell, cell);
  }
  $("#btn-copiar").addEventListener("click", async () => {
    try { await navigator.clipboard.writeText($("#link-cliente").value); toast("Link copiado"); }
    catch { $("#link-cliente").select(); toast("Selecione e copie o link"); }
  });

  function renderAll() {
    $("#loja-nome").textContent = S.loja.nome;
    if (atual) renderCliente();
    renderClientes();
    renderPainel();
  }
  async function refresh() { S = await B.load(); renderAll(); }

  // ---------- eventos ----------
  document.querySelectorAll(".tab").forEach((b) => b.addEventListener("click", () => {
    document.querySelectorAll(".tab").forEach((x) => x.classList.toggle("active", x === b));
    document.querySelectorAll(".panel").forEach((p) => p.classList.toggle("hidden", p.id !== "tab-" + b.dataset.tab));
    // ao abrir Clientes ou Painel, traz os dados mais recentes do banco
    if (b.dataset.tab === "clientes" || b.dataset.tab === "painel") refresh().catch((err) => console.error(err));
  }));

  $("#busca-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const tel = normTel($("#busca-tel").value);
    if (!telValido(tel)) { toast("Telefone inválido. Use DDD + número.", true); return; }
    // recarrega do banco antes de buscar: o cliente pode ter se cadastrado pela página dele
    try { await refresh(); } catch (err) { console.error(err); }
    renderBusca(tel);
  });
  $("#filtro").addEventListener("input", renderClientes);

  $("#config-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const meta = parseInt($("#cfg-meta").value, 10);
    if (!(meta >= 2 && meta <= 50)) { $("#cfg-msg").textContent = "A meta deve ficar entre 2 e 50."; return; }
    try {
      await B.saveLoja({ nome: $("#cfg-nome").value.trim(), meta_pontos: meta, premio: $("#cfg-premio").value.trim() });
      await refresh(); $("#cfg-msg").textContent = ""; toast("Configurações salvas");
    } catch (err) { console.error(err); $("#cfg-msg").textContent = "Erro ao salvar: " + (err.message || err); }
  });

  $("#btn-reset").addEventListener("click", async () => {
    if (!confirm("Apagar os dados e voltar aos exemplos?")) return;
    Local.reset(); atual = null; $("#resultado").replaceChildren(); await refresh(); renderConfig(); toast("Dados de exemplo restaurados");
  });

  // ---------- login (só com Supabase) ----------
  function showLogin() {
    $("#app").classList.add("hidden");
    $("#login").classList.remove("hidden");
  }
  async function start() {
    $("#login").classList.add("hidden");
    $("#app").classList.remove("hidden");
    try { await refresh(); renderConfig(); }
    catch (e) { console.error(e); toast("Não foi possível carregar os dados: " + (e.message || e), true); }
  }
  if (USE_SB) {
    const msg = (t, err) => { const m = $("#login-msg"); m.textContent = t; m.classList.toggle("err", !!err); };
    $("#login-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const { error } = await sb.auth.signInWithPassword({ email: $("#login-email").value, password: $("#login-senha").value });
      if (error) msg("Não deu para entrar: " + error.message, true); else { msg(""); start(); }
    });
    $("#btn-signup").addEventListener("click", async () => {
      const email = $("#login-email").value, password = $("#login-senha").value;
      if (!email || password.length < 6) { msg("Informe e-mail e uma senha de pelo menos 6 caracteres.", true); return; }
      const { data, error } = await sb.auth.signUp({ email, password });
      if (error) msg("Erro ao criar conta: " + error.message, true);
      else if (data.session) start();
      else msg("Conta criada! Confirme pelo e-mail e depois entre.");
    });
    $("#btn-sair").classList.remove("hidden");
    $("#btn-sair").addEventListener("click", async () => { await sb.auth.signOut(); S = { loja: null, clientes: [], movs: [] }; showLogin(); });
  }

  // ---------- início ----------
  (async function boot() {
    if (!USE_SB) {
      B = Local; await Local.init();
      $("#demo-badge").classList.remove("hidden");
      $("#demo-reset").classList.remove("hidden");
      start();
      return;
    }
    B = Remote;
    const { data } = await sb.auth.getSession();
    if (data.session) start(); else showLogin();
  })();
})();
