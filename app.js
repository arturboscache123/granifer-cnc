// RBI CNC — aplicação principal
(function () {
  const CFG = window.RBI_CONFIG || {};
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const esc = (v) => String(v == null ? "" : v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const num = (v) => { const n = parseFloat(String(v).replace(",", ".")); return isNaN(n) ? 0 : n; };
  const today = () => new Date().toISOString().slice(0, 10);
  const fmtD = (d) => (d ? d.slice(0, 10).split("-").reverse().join("/") : "");
  const fmtDT = (d) => (d ? new Date(d).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : "");
  const addDays = (d, n) => { const x = new Date(d + "T12:00:00"); x.setDate(x.getDate() + n); return x.toISOString().slice(0, 10); };
  const daysBetween = (a, b) => Math.round((new Date(b + "T12:00:00") - new Date(a + "T12:00:00")) / 864e5);

  // ---------------- papéis e permissões ----------------
  const ROLES = {
    admin: { label: "Administrador", perms: ["*"] },
    compras: { label: "Compras / Planejamento", perms: ["maq.criar", "maq.editar", "maq.datas", "maq.estrutura", "maq.eletrica", "maq.instalacao", "compras", "estoque", "estoque.rafael", "baixa", "clientes", "ck.*"] },
    estrutura: { label: "Montagem da estrutura", perms: ["ck.material", "ck.estrutura", "maq.estrutura", "estoque.rafael"] },
    eletrica: { label: "Montagem elétrica", perms: ["ck.material", "ck.eletrica", "ck.testes", "maq.eletrica"] },
    instalador: { label: "Instalação", perms: ["ck.expedicao", "ck.instalacao", "maq.instalacao"] },
    leitura: { label: "Somente consulta", perms: [] },
  };
  function can(p) {
    const u = DB.user; if (!u) return false;
    const perms = (ROLES[u.role] || ROLES.leitura).perms;
    if (perms.includes("*") || perms.includes(p)) return true;
    return perms.some((x) => x.endsWith("*") && p.startsWith(x.slice(0, -1)));
  }
  const isAdmin = () => DB.user && DB.user.role === "admin";

  const STAGES = [
    { key: "material", label: "Check-in de material", who: "Rafael / Victor" },
    { key: "estrutura", label: "Estrutura", who: "Rafael" },
    { key: "eletrica", label: "Elétrica", who: "Elétrica" },
    { key: "testes", label: "Testes finais", who: "Elétrica" },
    { key: "expedicao", label: "Saída / Expedição", who: "Victor" },
    { key: "instalacao", label: "Instalação (check-in no cliente)", who: "Instalador" },
  ];

  // Etapa da máquina calculada pelas datas
  const STEPS = ["Aguardando início", "Montagem estrutura", "Montagem elétrica", "Testes", "Pronta p/ envio", "Em transporte", "Instalação agendada", "Instalada"];
  function stepOf(m) {
    if (m.cancelled) return "Cancelada";
    if (m.installDone) return "Instalada";
    if (m.shipDone) return m.installDate ? "Instalação agendada" : "Em transporte";
    if (m.testDone) return "Pronta p/ envio";
    if (m.elecDone) return "Testes";
    if (m.structDone) return "Montagem elétrica";
    if (m.prodStart && m.prodStart <= today()) return "Montagem estrutura";
    return "Aguardando início";
  }
  function lateFlags(m) {
    const t = today(), f = [];
    if (m.cancelled || m.installDone) return f;
    if (m.structDue && !m.structDone && m.structDue < t) f.push("Estrutura atrasada");
    if (m.elecDue && !m.elecDone && m.elecDue < t) f.push("Elétrica atrasada");
    if (m.shipDue && !m.shipDone && m.shipDue < t) f.push("Envio atrasado");
    if (m.dueDate && !m.shipDone && m.dueDate < t) f.push("Prazo do cliente vencido");
    if (m.installDate && !m.installDone && m.installDate < t) f.push("Instalação pendente");
    return f;
  }
  const modelName = (id) => (DB.get("models", id) || { name: id || "?" }).name;
  const modelColor = (id) => (DB.get("models", id) || {}).color || "#64748b";
  const clientName = (id) => { const c = DB.get("clients", id); return c ? c.name : "—"; };
  const clientCode = (id) => { const c = DB.get("clients", id); return c ? c.code : ""; };
  const itemDesc = (id) => { const i = DB.get("items", id); return i ? i.desc : id; };
  const machines = () => DB.all("machines").sort((a, b) => (a.number || "").localeCompare(b.number || ""));
  const activeModels = () => DB.all("models").filter((m) => m.active !== false).sort((a, b) => a.name.localeCompare(b.name));

  // ---------------- UI helpers ----------------
  function toast(msg) {
    const t = $("#toast"); t.textContent = msg; t.classList.remove("hidden");
    clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.add("hidden"), 2600);
  }
  function modal(html) { $("#modal-body").innerHTML = html; $("#modal").classList.remove("hidden"); const f = $("#modal input,#modal select,#modal textarea"); if (f) f.focus(); }
  function closeModal() { $("#modal").classList.add("hidden"); $("#modal-body").innerHTML = ""; }
  function badge(text, cls) { return `<span class="badge ${cls || ""}">${esc(text)}</span>`; }
  function stepBadge(m) {
    const s = stepOf(m);
    const cls = s === "Instalada" ? "ok" : s === "Cancelada" ? "mute" : lateFlags(m).length ? "bad" : "info";
    return badge(s, cls);
  }
  function modelBadge(id) { return `<span class="badge" style="background:${esc(modelColor(id))};color:#fff">${esc(modelName(id))}</span>`; }
  function opt(value, label, sel) { return `<option value="${esc(value)}" ${String(value) === String(sel) ? "selected" : ""}>${esc(label)}</option>`; }
  function downloadFile(name, text, type) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([text], { type: type || "text/plain" }));
    a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  function csv(rows) {
    return "﻿" + rows.map((r) => r.map((c) => { const s = String(c == null ? "" : c); return /[;"\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }).join(";")).join("\n");
  }
  async function nextCounter(key) {
    const c = DB.get("meta", "counters") || { id: "counters" };
    c[key] = (c[key] || 0) + 1; await DB.put("meta", c); return c[key];
  }

  // ---------------- roteamento ----------------
  const NAV = [
    { h: "painel", label: "Painel", icon: "◧", show: () => true },
    { h: "maquinas", label: "Máquinas", icon: "⚙", show: () => true },
    { h: "agenda", label: "Agenda", icon: "▦", show: () => true },
    { h: "compras", label: "Compras", icon: "🛒", show: () => can("compras") },
    { h: "estoque", label: "Estoque", icon: "▤", show: () => true },
    { h: "clientes", label: "Clientes", icon: "☺", show: () => can("clientes") || can("maq.instalacao") },
    { h: "modelos", label: "Modelos e listas", icon: "◫", show: () => true },
    { h: "usuarios", label: "Usuários", icon: "⚿", show: isAdmin },
    { h: "backup", label: "Backup", icon: "⇩", show: isAdmin },
  ];
  function route() {
    if (!DB.user) return renderLogin();
    const [page, id] = location.hash.replace(/^#\/?/, "").split("?")[0].split("/");
    const p = page || "painel";
    renderShell(p);
    const main = $("#main");
    const views = { painel: vPainel, maquinas: vMaquinas, maquina: vMaquina, agenda: vAgenda, compras: vCompras, estoque: vEstoque, clientes: vClientes, modelos: vModelos, modelo: vModelo, usuarios: vUsuarios, backup: vBackup, etiqueta: vEtiqueta };
    const nav = NAV.find((n) => n.h === p);
    if (nav && !nav.show()) { main.innerHTML = `<div class="card">Sem permissão para esta área.</div>`; return; }
    const y = window.scrollY, key = p + "/" + (id || "");
    (views[p] || vPainel)(main, id ? decodeURIComponent(id) : null);
    window.scrollTo(0, key === route._last ? y : 0);
    route._last = key;
  }
  window.addEventListener("hashchange", route);

  function renderShell(active) {
    const u = DB.user;
    $("#app").innerHTML = `
      <header class="top">
        <button class="menu-btn" onclick="document.body.classList.toggle('nav-open')">☰</button>
        <div class="brand">${esc(CFG.EMPRESA || "RBI CNC")}<small>Produção · Compras · Instalação</small></div>
        <div class="who">
          ${DB.mode === "local" ? `<span class="badge warn" title="Os dados ficam só neste navegador. Configure o Supabase para compartilhar.">modo local</span>` : `<button class="btn ghost sm" onclick="A.refresh()">⟳ Atualizar</button>`}
          <span>${esc(u.name)} · <em>${esc((ROLES[u.role] || {}).label || u.role)}</em></span>
          <button class="btn ghost sm" onclick="A.changePass()">Senha</button>
          <button class="btn ghost sm" onclick="A.logout()">Sair</button>
        </div>
      </header>
      <nav class="side">${NAV.filter((n) => n.show()).map((n) => `<a href="#/${n.h}" class="${active === n.h || (active === "maquina" && n.h === "maquinas") || (active === "modelo" && n.h === "modelos") ? "on" : ""}" onclick="document.body.classList.remove('nav-open')"><span>${n.icon}</span>${n.label}</a>`).join("")}</nav>
      <main id="main"></main>`;
  }

  // ---------------- login ----------------
  function renderLogin() {
    const sb = DB.mode === "supabase";
    $("#app").innerHTML = `
      <div class="login-wrap"><form class="card login" onsubmit="A.doLogin(event)">
        <h1>${esc(CFG.EMPRESA || "RBI CNC")}</h1>
        <p class="muted">Controle de produção, compras e instalação das máquinas</p>
        <label>${sb ? "E-mail" : "Usuário"}<input name="login" autocomplete="username" required></label>
        <label>Senha<input name="pass" type="password" autocomplete="current-password" required></label>
        <label class="row-check"><input type="checkbox" name="keep"> Manter conectado</label>
        <button class="btn primary">Entrar</button>
        <div id="login-err" class="err"></div>
        ${sb ? "" : `<div class="hint"><b>Modo local (teste).</b> Usuários iniciais:<br>admin / admin123 · rafael / rafael123 · victor / victor123<br>Troque as senhas depois do primeiro acesso.</div>`}
      </form></div>`;
  }

  // ======================================================
  // PAINEL
  // ======================================================
  function vPainel(el) {
    const ms = machines().filter((m) => !m.cancelled);
    const open = ms.filter((m) => !m.installDone);
    const late = open.filter((m) => lateFlags(m).length);
    const t = today(), in14 = addDays(t, 14);
    const evs = events().filter((e) => e.date >= t && e.date <= addDays(t, 30) && !e.done).sort((a, b) => a.date.localeCompare(b.date));
    const need = computeNeeds("open").filter((r) => r.buy > 0);
    const pend = DB.all("purchases").filter((p) => p.status === "A pedir" || p.status === "Pedido");
    const installs = open.filter((m) => m.installDate && m.installDate >= t && m.installDate <= in14);
    const role = DB.user.role;

    let mine = "";
    if (role === "estrutura") {
      const list = open.filter((m) => !m.structDone).sort((a, b) => (a.structDue || "9").localeCompare(b.structDue || "9"));
      mine = `<div class="card"><h2>Minhas estruturas para montar</h2>${machineTable(list, ["number", "model", "client", "structDue", "ck_estrutura", "step"])}</div>`;
    } else if (role === "eletrica") {
      const list = open.filter((m) => m.structDone && !m.testDone);
      mine = `<div class="card"><h2>Elétrica / testes pendentes</h2>${machineTable(list, ["number", "model", "client", "elecDue", "ck_eletrica", "step"])}</div>`;
    } else if (role === "instalador") {
      const list = open.filter((m) => m.installDate);
      mine = `<div class="card"><h2>Instalações</h2>${machineTable(list, ["number", "model", "client", "installDate", "ck_instalacao", "step"])}</div>`;
    }

    const byStep = STEPS.map((s) => ({ s, n: ms.filter((m) => stepOf(m) === s).length }));
    el.innerHTML = `
      <div class="page-head"><h1>Olá, ${esc(DB.user.name)}</h1><div class="muted">${new Date().toLocaleDateString("pt-BR", { weekday: "long", day: "2-digit", month: "long", year: "numeric" })}</div></div>
      <div class="kpis">
        <a class="kpi" href="#/maquinas"><b>${open.length}</b><span>máquinas em andamento</span></a>
        <a class="kpi ${late.length ? "bad" : ""}" href="#/maquinas?f=atraso"><b>${late.length}</b><span>com atraso</span></a>
        <a class="kpi" href="#/agenda"><b>${installs.length}</b><span>instalações nos próximos 14 dias</span></a>
        ${can("compras") ? `<a class="kpi ${need.length ? "warn" : ""}" href="#/compras"><b>${need.length}</b><span>itens para comprar</span></a>
        <a class="kpi" href="#/compras"><b>${pend.length}</b><span>pedidos de compra abertos</span></a>` : ""}
      </div>
      ${mine}
      <div class="card"><h2>Andamento por etapa</h2>
        <div class="pipeline">${byStep.map((b) => `<div class="pipe ${b.n ? "has" : ""}"><b>${b.n}</b><span>${b.s}</span></div>`).join("")}</div>
        <div class="muted small">Modelos: ${activeModels().map((md) => `${modelBadge(md.id)} ${ms.filter((m) => m.model === md.id && !m.installDone).length} em andamento`).join(" &nbsp; ")}</div>
      </div>
      <div class="grid2">
        <div class="card"><h2>Atrasos</h2>${late.length ? `<ul class="list">${late.map((m) => `<li><a href="#/maquina/${m.id}"><b>${esc(m.number)}</b> ${modelBadge(m.model)} ${esc(clientName(m.client))}</a><div>${lateFlags(m).map((f) => badge(f, "bad")).join(" ")}</div></li>`).join("")}</ul>` : `<p class="muted">Nenhum atraso. 👍</p>`}</div>
        <div class="card"><h2>Próximos 30 dias</h2>${evs.length ? `<ul class="list">${evs.slice(0, 15).map((e) => `<li><a href="#/maquina/${e.m.id}"><span class="dot" style="background:${e.color}"></span><b>${fmtD(e.date)}</b> — ${esc(e.label)} · ${esc(e.m.number)} (${esc(clientName(e.m.client))})</a></li>`).join("")}</ul>` : `<p class="muted">Nada agendado.</p>`}</div>
      </div>`;
  }

  function ckProgress(m, stage) {
    const arr = checksFor(m, stage); if (!arr.length) return "—";
    const ok = arr.filter((c) => c.ok).length;
    return `<span class="prog"><i style="width:${Math.round((ok / arr.length) * 100)}%"></i></span> ${ok}/${arr.length}`;
  }
  function machineTable(list, cols) {
    if (!list.length) return `<p class="muted">Nenhuma máquina.</p>`;
    const H = { number: "Nº", model: "Modelo", client: "Cliente", serial: "Série", dueDate: "Prazo cliente", prodStart: "Início produção", structDue: "Estrutura prev.", structDone: "Estrutura entregue", elecDue: "Elétrica prev.", elecDone: "Elétrica entregue", shipDue: "Envio prev.", installDate: "Instalação", step: "Etapa", ck_estrutura: "Check estrutura", ck_eletrica: "Check elétrica", ck_instalacao: "Check instalação" };
    const cell = (m, c) => {
      if (c === "number") return `<a href="#/maquina/${m.id}"><b>${esc(m.number)}</b></a>${m.priority === "alta" ? " " + badge("urgente", "bad") : ""}`;
      if (c === "model") return modelBadge(m.model);
      if (c === "client") return `${clientCode(m.client) ? `<span class="muted">${esc(clientCode(m.client))}</span> ` : ""}${esc(clientName(m.client))}`;
      if (c === "step") return stepBadge(m) + (lateFlags(m).length ? " " + badge("atraso", "bad") : "");
      if (c.startsWith("ck_")) return ckProgress(m, c.slice(3));
      if (c === "serial") return esc(m.serial || "");
      if (c === "installDate") return m.installDate ? fmtD(m.installDate) + (m.installTime ? " " + esc(m.installTime) : "") : "";
      return fmtD(m[c]);
    };
    return `<div class="tbl-wrap"><table><thead><tr>${cols.map((c) => `<th>${H[c]}</th>`).join("")}</tr></thead><tbody>${list.map((m) => `<tr onclick="if(event.target.tagName!=='A')location.hash='#/maquina/${m.id}'">${cols.map((c) => `<td>${cell(m, c)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
  }

  // ======================================================
  // MÁQUINAS
  // ======================================================
  let mFilter = { q: "", model: "", step: "", late: false, done: false };
  function vMaquinas(el) {
    if (location.hash.includes("f=atraso")) mFilter.late = true;
    const draw = () => {
      let list = machines();
      const q = mFilter.q.toLowerCase();
      if (q) list = list.filter((m) => [m.number, m.serial, clientName(m.client), clientCode(m.client), m.notes].join(" ").toLowerCase().includes(q));
      if (mFilter.model) list = list.filter((m) => m.model === mFilter.model);
      if (mFilter.step) list = list.filter((m) => stepOf(m) === mFilter.step);
      if (mFilter.late) list = list.filter((m) => lateFlags(m).length);
      if (!mFilter.done) list = list.filter((m) => !m.installDone && !m.cancelled);
      $("#mlist").innerHTML = machineTable(list, ["number", "model", "client", "serial", "dueDate", "structDue", "elecDue", "installDate", "step"]) + `<p class="muted small">${list.length} máquina(s)</p>`;
    };
    el.innerHTML = `
      <div class="page-head"><h1>Máquinas</h1>${can("maq.criar") ? `<button class="btn primary" onclick="A.newMachine()">+ Nova máquina</button>` : ""}</div>
      <div class="card filters">
        <input placeholder="Buscar nº, série, cliente…" value="${esc(mFilter.q)}" oninput="A.mf('q',this.value)">
        <select onchange="A.mf('model',this.value)">${opt("", "Todos os modelos", mFilter.model)}${DB.all("models").map((m) => opt(m.id, m.name, mFilter.model)).join("")}</select>
        <select onchange="A.mf('step',this.value)">${opt("", "Todas as etapas", mFilter.step)}${STEPS.concat("Cancelada").map((s) => opt(s, s, mFilter.step)).join("")}</select>
        <label class="row-check"><input type="checkbox" ${mFilter.late ? "checked" : ""} onchange="A.mf('late',this.checked)"> Só atrasadas</label>
        <label class="row-check"><input type="checkbox" ${mFilter.done ? "checked" : ""} onchange="A.mf('done',this.checked)"> Mostrar instaladas/canceladas</label>
      </div>
      <div class="card" id="mlist"></div>`;
    A._drawM = draw; draw();
  }

  function machineForm(m) {
    const ed = (p) => (can(p) ? "" : "disabled");
    const f = (name, label, type, perm, extra) => `<label>${label}<input type="${type || "text"}" name="${name}" value="${esc(m[name] || "")}" ${ed(perm)} ${extra || ""}></label>`;
    const clients = DB.all("clients").sort((a, b) => a.name.localeCompare(b.name));
    return `
      <form id="mform" onsubmit="A.saveMachine(event,'${m.id || ""}')">
        <fieldset><legend>Identificação</legend><div class="fgrid">
          ${f("number", "Número da máquina", "text", "maq.editar", "required")}
          <label>Modelo<select name="model" ${ed("maq.editar")} required>${DB.all("models").filter((x) => x.active !== false || x.id === m.model).map((x) => opt(x.id, x.name, m.model)).join("")}</select></label>
          ${f("serial", "Nº de série", "text", "maq.editar")}
          <label>Cliente<div class="inline"><select name="client" ${ed("maq.editar")}>${opt("", "— sem cliente (estoque) —", m.client)}${clients.map((c) => opt(c.id, `${c.code} · ${c.name}`, m.client)).join("")}</select>${can("clientes") ? `<button type="button" class="btn sm" onclick="A.editClient('',true)">+ novo</button>` : ""}</div></label>
          <label>Prioridade<select name="priority" ${ed("maq.editar")}>${opt("normal", "Normal", m.priority)}${opt("alta", "Urgente", m.priority)}</select></label>
          ${f("invoice", "Nota fiscal", "text", "maq.editar")}
        </div></fieldset>
        <fieldset><legend>Prazos e agendamento da máquina</legend><div class="fgrid">
          ${f("orderDate", "Data do pedido", "date", "maq.editar")}
          ${f("dueDate", "Prazo de entrega ao cliente", "date", "maq.editar")}
          ${f("prodStart", "Agendamento — início da produção", "date", "maq.datas")}
          ${f("structDue", "Estrutura — prazo (Rafael)", "date", "maq.datas")}
          ${f("structDone", "Estrutura — entregue em", "date", "maq.estrutura")}
          ${f("elecDue", "Elétrica — prazo", "date", "maq.datas")}
          ${f("elecDone", "Elétrica — entregue em", "date", "maq.eletrica")}
          ${f("testDone", "Testes aprovados em", "date", "maq.eletrica")}
          ${f("shipDue", "Envio — previsto", "date", "maq.datas")}
          ${f("shipDone", "Envio — saiu em", "date", "maq.datas")}
        </div></fieldset>
        <fieldset><legend>Instalação no cliente</legend><div class="fgrid">
          ${f("installDate", "Data agendada", "date", "maq.instalacao")}
          ${f("installTime", "Horário", "time", "maq.instalacao")}
          ${f("installer", "Instalador / equipe", "text", "maq.instalacao")}
          ${f("installDone", "Instalada em", "date", "maq.instalacao")}
          ${f("warrantyEnd", "Garantia até", "date", "maq.editar")}
        </div></fieldset>
        <label>Observações<textarea name="notes" rows="3" ${can("maq.editar") || can("maq.estrutura") || can("maq.eletrica") || can("maq.instalacao") ? "" : "disabled"}>${esc(m.notes || "")}</textarea></label>
        <div class="row-actions">
          ${can("maq.editar") ? `<label class="row-check"><input type="checkbox" name="cancelled" ${m.cancelled ? "checked" : ""}> Cancelada</label>` : ""}
          <span class="grow"></span>
          ${m.id && isAdmin() ? `<button type="button" class="btn danger" onclick="A.delMachine('${m.id}')">Excluir</button>` : ""}
          <button class="btn primary">Salvar</button>
        </div>
      </form>`;
  }

  function checksFor(m, stage) {
    if (m.checks && m.checks[stage]) return m.checks[stage];
    const t = DB.get("templates", m.model + "_" + stage);
    return t ? t.items.map((x) => ({ t: x, ok: false })) : [];
  }

  let mTab = "dados";
  function vMaquina(el, id) {
    const m = DB.get("machines", id);
    if (!m) { el.innerHTML = `<div class="card">Máquina não encontrada. <a href="#/maquinas">Voltar</a></div>`; return; }
    const tabs = [["dados", "Dados e prazos"], ["material", "Lista de material"], ["checklists", "Checklists"], ["historico", "Histórico"]];
    const step = stepOf(m), si = STEPS.indexOf(step);
    let body = "";
    if (mTab === "dados") body = machineForm(m);
    if (mTab === "material") body = machineMaterial(m);
    if (mTab === "checklists") body = machineChecklists(m);
    if (mTab === "historico") {
      const logs = DB.all("log").filter((l) => l.ref === m.id).sort((a, b) => b.at.localeCompare(a.at));
      body = logs.length ? `<ul class="list">${logs.map((l) => `<li><b>${fmtDT(l.at)}</b> · ${esc(l.user)} — ${esc(l.text)}</li>`).join("")}</ul>` : `<p class="muted">Sem registros.</p>`;
    }
    el.innerHTML = `
      <div class="page-head"><div><a href="#/maquinas" class="muted">← Máquinas</a><h1>${esc(m.number)} ${modelBadge(m.model)} ${stepBadge(m)}</h1>
        <div class="muted">${clientCode(m.client) ? `<b>${esc(clientCode(m.client))}</b> · ` : ""}${esc(clientName(m.client))}${m.serial ? " · Série " + esc(m.serial) : ""}</div></div>
        <div><a class="btn" href="#/etiqueta/${m.id}">🖨 Etiqueta / romaneio</a></div></div>
      ${lateFlags(m).length ? `<div class="alert">${lateFlags(m).map(esc).join(" · ")}</div>` : ""}
      <div class="steps">${STEPS.map((s, i) => `<div class="${i < si ? "done" : i === si ? "cur" : ""}">${s}</div>`).join("")}</div>
      <div class="tabs">${tabs.map(([k, l]) => `<button class="${mTab === k ? "on" : ""}" onclick="A.mtab('${k}')">${l}</button>`).join("")}</div>
      <div class="card">${body}</div>`;
  }

  function machineMaterial(m) {
    const bom = DB.all("bom").filter((b) => b.model === m.model);
    const rows = bom.map((b) => {
      const it = DB.get("items", b.item) || { desc: b.item, unit: "", stock: 0, rafael: 0 };
      const have = num(it.stock) + num(it.rafael);
      return { b, it, have, ok: have >= num(b.qty) };
    }).sort((a, b) => (a.it.setor || "").localeCompare(b.it.setor || "") || a.it.desc.localeCompare(b.it.desc));
    const miss = rows.filter((r) => !r.ok).length;
    return `
      <div class="row-actions">
        <div>${m.materialOut ? badge("Material baixado do estoque em " + fmtD(m.materialOut), "ok") : miss ? badge(miss + " itens sem estoque suficiente", "bad") : badge("Estoque cobre esta máquina", "ok")}</div>
        <span class="grow"></span>
        ${can("baixa") || can("estoque") ? (m.materialOut ? `<button class="btn" onclick="A.materialOut('${m.id}',false)">Estornar baixa</button>` : `<button class="btn primary" onclick="A.materialOut('${m.id}',true)">Baixar material do estoque</button>`) : ""}
        <button class="btn" onclick="A.exportMachineBom('${m.id}')">Exportar CSV</button>
        <button class="btn" onclick="window.print()">Imprimir</button>
      </div>
      <p class="muted small">Lista do modelo ${esc(modelName(m.model))}. "Baixar material" desconta do estoque (primeiro daqui, depois do que está com o Rafael) e tira a máquina do cálculo de compras.</p>
      <div class="tbl-wrap"><table><thead><tr><th>ID</th><th>Item</th><th>Setor</th><th class="r">Qtd/máq.</th><th>UN</th><th class="r">Tenho (aqui + Rafael)</th><th>Situação</th></tr></thead>
      <tbody>${rows.map((r) => `<tr><td>${esc(r.b.item)}</td><td>${esc(r.it.desc)}</td><td>${esc(r.it.setor || "")}</td><td class="r">${r.b.qty}</td><td>${esc(r.it.unit)}</td><td class="r">${r.have}</td><td>${m.materialOut ? badge("baixado", "mute") : r.ok ? badge("TEM", "ok") : badge("FALTA " + (num(r.b.qty) - r.have), "bad")}</td></tr>`).join("")}</tbody></table></div>`;
  }

  function machineChecklists(m) {
    return STAGES.map((s) => {
      const arr = checksFor(m, s.key), ok = arr.filter((c) => c.ok).length, edit = can("ck." + s.key);
      return `<details class="ck" ${ok < arr.length && edit ? "open" : ""}>
        <summary><b>${s.label}</b> <span class="muted">(${s.who})</span> <span class="grow"></span> <span class="ckp">${ckProgress(m, s.key)}</span></summary>
        <ul>${arr.map((c, i) => `<li class="${c.ok ? "ok" : ""}"><label><input type="checkbox" ${c.ok ? "checked" : ""} ${edit ? "" : "disabled"} onchange="A.check('${m.id}','${s.key}',${i},this.checked,this)"> ${esc(c.t)}</label><small class="muted">${c.ok ? esc(c.by || "") + " " + fmtDT(c.at) : ""}</small></li>`).join("")}</ul>
        <label class="small">Observações da etapa<textarea rows="2" ${edit ? "" : "disabled"} onchange="A.checkNote('${m.id}','${s.key}',this.value)">${esc((m.checkNotes || {})[s.key] || "")}</textarea></label>
      </details>`;
    }).join("");
  }

  // ---------------- etiqueta / romaneio ----------------
  function vEtiqueta(el, id) {
    const m = DB.get("machines", id); if (!m) return vPainel(el);
    const c = DB.get("clients", m.client) || {};
    const exp = checksFor(m, "expedicao");
    el.innerHTML = `
      <div class="noprint row-actions"><a href="#/maquina/${m.id}" class="btn">← Voltar</a><span class="grow"></span><button class="btn primary" onclick="window.print()">Imprimir</button></div>
      <div class="label-print">
        <div class="lbl-head"><div><div class="lbl-co">${esc(CFG.EMPRESA || "RBI CNC")}</div><div>Romaneio de envio</div></div>
          <div class="lbl-big">${esc(c.code || "SEM CLIENTE")}</div></div>
        <table class="lbl">
          <tr><th>Máquina</th><td><b>${esc(m.number)}</b> — ${esc(modelName(m.model))}</td><th>Nº série</th><td>${esc(m.serial || "")}</td></tr>
          <tr><th>Cliente</th><td colspan="3"><b>${esc(c.name || "")}</b> ${c.doc ? "· " + esc(c.doc) : ""}</td></tr>
          <tr><th>Endereço</th><td colspan="3">${esc([c.address, c.city, c.uf, c.cep].filter(Boolean).join(" — "))}</td></tr>
          <tr><th>Contato</th><td>${esc(c.contact || "")} ${esc(c.phone || "")}</td><th>NF</th><td>${esc(m.invoice || "")}</td></tr>
          <tr><th>Envio</th><td>${fmtD(m.shipDone || m.shipDue)}</td><th>Instalação</th><td>${fmtD(m.installDate)} ${esc(m.installTime || "")} ${esc(m.installer || "")}</td></tr>
        </table>
        <h3>Checklist de saída</h3>
        <ul class="lbl-ck">${exp.map((x) => `<li>${x.ok ? "☑" : "☐"} ${esc(x.t)}</li>`).join("")}</ul>
        <div class="sign"><div>Conferido por (saída)</div><div>Recebido por (cliente)</div></div>
      </div>`;
  }

  // ======================================================
  // AGENDA
  // ======================================================
  const EV = {
    prodStart: { label: "Início produção", color: "#0ea5e9" },
    structDue: { label: "Prazo estrutura", color: "#f59e0b", done: "structDone" },
    elecDue: { label: "Prazo elétrica", color: "#eab308", done: "elecDone" },
    shipDue: { label: "Envio previsto", color: "#8b5cf6", done: "shipDone" },
    dueDate: { label: "Prazo cliente", color: "#ef4444", done: "shipDone" },
    installDate: { label: "Instalação", color: "#16a34a", done: "installDone" },
  };
  function events() {
    const out = [];
    machines().filter((m) => !m.cancelled).forEach((m) => Object.entries(EV).forEach(([k, e]) => {
      if (m[k]) out.push({ date: m[k], label: e.label, color: e.color, m, done: e.done ? !!m[e.done] : m[k] < today(), key: k });
    }));
    return out;
  }
  let calMonth = today().slice(0, 7);
  function vAgenda(el) {
    const [y, mo] = calMonth.split("-").map(Number);
    const first = new Date(y, mo - 1, 1), start = new Date(first);
    start.setDate(1 - ((first.getDay() + 6) % 7));
    const evs = events();
    let cells = "";
    for (let i = 0; i < 42; i++) {
      const d = new Date(start); d.setDate(start.getDate() + i);
      const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      const de = evs.filter((e) => e.date === iso);
      cells += `<div class="cal-d ${d.getMonth() !== mo - 1 ? "out" : ""} ${iso === today() ? "today" : ""}"><span class="n">${d.getDate()}</span>${de.map((e) => `<a href="#/maquina/${e.m.id}" class="ev ${e.done ? "done" : ""}" style="border-color:${e.color}" title="${esc(e.label + " · " + e.m.number + " · " + clientName(e.m.client))}">${esc(e.label)} · ${esc(e.m.number)}</a>`).join("")}</div>`;
    }
    const t = today();
    const upcoming = evs.filter((e) => e.date >= t && !e.done).sort((a, b) => a.date.localeCompare(b.date)).slice(0, 40);
    el.innerHTML = `
      <div class="page-head"><h1>Agenda</h1><div class="legend">${Object.values(EV).map((e) => `<span><i style="background:${e.color}"></i>${e.label}</span>`).join("")}</div></div>
      <div class="card">
        <div class="cal-head"><button class="btn" onclick="A.cal(-1)">‹</button><h2>${first.toLocaleDateString("pt-BR", { month: "long", year: "numeric" })}</h2><button class="btn" onclick="A.cal(1)">›</button><button class="btn ghost" onclick="A.cal(0)">Hoje</button></div>
        <div class="cal"><div class="cal-w">Seg</div><div class="cal-w">Ter</div><div class="cal-w">Qua</div><div class="cal-w">Qui</div><div class="cal-w">Sex</div><div class="cal-w">Sáb</div><div class="cal-w">Dom</div>${cells}</div>
        <p class="muted small">As datas vêm de cada máquina (aba Dados e prazos). Riscado = já concluído.</p>
      </div>
      <div class="card"><h2>Próximos compromissos</h2>${upcoming.length ? `<div class="tbl-wrap"><table><thead><tr><th>Data</th><th>O quê</th><th>Máquina</th><th>Cliente</th><th>Faltam</th></tr></thead><tbody>${upcoming.map((e) => `<tr onclick="location.hash='#/maquina/${e.m.id}'"><td>${fmtD(e.date)}</td><td><span class="dot" style="background:${e.color}"></span>${esc(e.label)}</td><td>${esc(e.m.number)} ${modelBadge(e.m.model)}</td><td>${esc(clientName(e.m.client))}</td><td>${daysBetween(t, e.date)} dias</td></tr>`).join("")}</tbody></table></div>` : `<p class="muted">Nada pendente.</p>`}</div>`;
  }

  // ======================================================
  // COMPRAS
  // ======================================================
  let plan = { mode: "open", sim: { slim: 3, master: 3 }, onlyBuy: true, q: "" };
  function computeNeeds(mode, sim) {
    const counts = {};
    if (mode === "sim") Object.assign(counts, sim || plan.sim);
    else machines().filter((m) => !m.cancelled && !m.materialOut && !m.installDone).forEach((m) => (counts[m.model] = (counts[m.model] || 0) + 1));
    const need = {};
    DB.all("bom").forEach((b) => { const c = num(counts[b.model]); if (c) need[b.item] = (need[b.item] || 0) + num(b.qty) * c; });
    const openPO = {};
    DB.all("purchases").filter((p) => p.status === "A pedir" || p.status === "Pedido").forEach((p) => (openPO[p.item] = (openPO[p.item] || 0) + num(p.qty)));
    return DB.all("items").map((it) => {
      const n = need[it.id] || 0, here = num(it.stock), raf = num(it.rafael), arr = num(it.arriving), po = openPO[it.id] || 0;
      const buyNeed = Math.max(0, n - here - raf - arr - po);
      const belowMin = num(it.min) > 0 && here + raf + arr + po - n < num(it.min) ? num(it.min) - (here + raf + arr + po - n) : 0;
      return { it, need: n, here, raf, arr, po, buy: Math.max(buyNeed, belowMin), belowMin: belowMin > buyNeed };
    }).filter((r) => r.need > 0 || r.buy > 0 || r.po > 0).sort((a, b) => b.buy - a.buy || a.it.desc.localeCompare(b.it.desc));
  }
  let poFilter = "abertos";
  function vCompras(el) {
    const counts = {};
    machines().filter((m) => !m.cancelled && !m.materialOut && !m.installDone).forEach((m) => (counts[m.model] = (counts[m.model] || 0) + 1));
    let rows = computeNeeds(plan.mode);
    if (plan.onlyBuy) rows = rows.filter((r) => r.buy > 0);
    if (plan.q) rows = rows.filter((r) => (r.it.desc + " " + r.it.id + " " + (r.it.supplier || "")).toLowerCase().includes(plan.q.toLowerCase()));
    let pos = DB.all("purchases").sort((a, b) => (b.number || "").localeCompare(a.number || ""));
    if (poFilter === "abertos") pos = pos.filter((p) => p.status === "A pedir" || p.status === "Pedido");
    else if (poFilter !== "todos") pos = pos.filter((p) => p.status === poFilter);
    el.innerHTML = `
      <div class="page-head"><h1>Lista de compras</h1><div><button class="btn" onclick="A.exportNeeds()">Exportar CSV</button> <button class="btn primary" onclick="A.newPO()">+ Pedido de compra</button></div></div>
      <div class="card">
        <div class="plan">
          <label class="row-check"><input type="radio" name="pm" ${plan.mode === "open" ? "checked" : ""} onchange="A.plan('mode','open')"> Calcular pelas <b>máquinas cadastradas em aberto</b> (${activeModels().map((md) => `${counts[md.id] || 0} ${esc(md.name)}`).join(" + ") || "0"})</label>
          <label class="row-check"><input type="radio" name="pm" ${plan.mode === "sim" ? "checked" : ""} onchange="A.plan('mode','sim')"> Simular quantidade:</label>
          ${activeModels().map((md) => `<label class="inline-num">${esc(md.name)} <input type="number" min="0" value="${num(plan.sim[md.id])}" onchange="A.planSim('${md.id}',this.value)" ${plan.mode === "sim" ? "" : "disabled"}></label>`).join("")}
        </div>
        <p class="muted small">COMPRAR = necessário − tenho aqui − com o Rafael − a chegar − pedidos já abertos. Itens abaixo do estoque mínimo também aparecem.</p>
        <div class="filters"><input placeholder="Buscar item ou fornecedor…" value="${esc(plan.q)}" oninput="A.plan('q',this.value,true)">
          <label class="row-check"><input type="checkbox" ${plan.onlyBuy ? "checked" : ""} onchange="A.plan('onlyBuy',this.checked)"> Só o que falta comprar</label>
          <span class="grow"></span><button class="btn" onclick="A.genPOs()">Gerar pedidos dos marcados</button></div>
        <div class="tbl-wrap"><table><thead><tr><th><input type="checkbox" onchange="$$('.nsel').forEach(c=>c.checked=this.checked)"></th><th>ID</th><th>Item</th><th>UN</th><th class="r">Necessário</th><th class="r">Aqui</th><th class="r">Rafael</th><th class="r">A chegar</th><th class="r">Pedidos abertos</th><th class="r">COMPRAR</th><th>Fornecedor</th></tr></thead>
        <tbody>${rows.map((r) => `<tr class="${r.buy > 0 ? "buy" : ""}"><td>${r.buy > 0 ? `<input type="checkbox" class="nsel" value="${esc(r.it.id)}" data-q="${r.buy}">` : ""}</td><td>${esc(r.it.id)}</td><td>${esc(r.it.desc)}${r.belowMin ? " " + badge("abaixo do mínimo", "warn") : ""}</td><td>${esc(r.it.unit)}</td><td class="r">${r.need}</td><td class="r">${r.here}</td><td class="r">${r.raf}</td><td class="r">${r.arr}</td><td class="r">${r.po}</td><td class="r"><b>${r.buy}</b></td><td>${esc(r.it.supplier || "")}</td></tr>`).join("") || `<tr><td colspan="11" class="muted">Nada para comprar.</td></tr>`}</tbody></table></div>
      </div>
      <div class="card">
        <div class="page-head"><h2>Pedidos de compra</h2><select onchange="A.poF(this.value)">${[["abertos", "Abertos"], ["A pedir", "A pedir"], ["Pedido", "Pedido / a caminho"], ["Recebido", "Recebidos"], ["Cancelado", "Cancelados"], ["todos", "Todos"]].map(([v, l]) => opt(v, l, poFilter)).join("")}</select></div>
        <div class="tbl-wrap"><table><thead><tr><th>Nº</th><th>Item</th><th class="r">Qtd</th><th>Fornecedor</th><th>Status</th><th>Pedido em</th><th>Previsão</th><th>Recebido</th><th></th></tr></thead>
        <tbody>${pos.map((p) => `<tr class="${p.status !== "Recebido" && p.eta && p.eta < today() && p.status === "Pedido" ? "late" : ""}"><td>${esc(p.number)}</td><td>${esc(itemDesc(p.item))}</td><td class="r">${p.qty}</td><td>${esc(p.supplier || "")}</td><td>${badge(p.status, { "A pedir": "warn", Pedido: "info", Recebido: "ok", Cancelado: "mute" }[p.status])}</td><td>${fmtD(p.orderDate)}</td><td>${fmtD(p.eta)}</td><td>${fmtD(p.receivedDate)}</td>
          <td class="nowrap">${p.status === "A pedir" ? `<button class="btn sm" onclick="A.poStatus('${p.id}','Pedido')">Marcar pedido</button>` : ""}${p.status === "Pedido" ? `<button class="btn sm primary" onclick="A.poReceive('${p.id}')">Receber</button>` : ""} <button class="btn sm ghost" onclick="A.editPO('${p.id}')">Editar</button></td></tr>`).join("") || `<tr><td colspan="9" class="muted">Nenhum pedido.</td></tr>`}</tbody></table></div>
      </div>`;
  }
  function poForm(p) {
    const items = DB.all("items").sort((a, b) => a.desc.localeCompare(b.desc));
    return `<form onsubmit="A.savePO(event,'${p.id || ""}')"><h2>${p.id ? "Pedido " + esc(p.number) : "Novo pedido de compra"}</h2>
      <label>Item<select name="item" required>${items.map((i) => opt(i.id, `${i.id} · ${i.desc}`, p.item)).join("")}</select></label>
      <div class="fgrid"><label>Quantidade<input type="number" step="any" name="qty" value="${esc(p.qty || "")}" required></label>
      <label>Fornecedor<input name="supplier" value="${esc(p.supplier || "")}" list="suppliers"></label>
      <label>Status<select name="status">${["A pedir", "Pedido", "Recebido", "Cancelado"].map((s) => opt(s, s, p.status || "A pedir")).join("")}</select></label>
      <label>Pedido em<input type="date" name="orderDate" value="${esc(p.orderDate || "")}"></label>
      <label>Previsão de chegada<input type="date" name="eta" value="${esc(p.eta || "")}"></label>
      <label>Valor unitário (R$)<input type="number" step="0.01" name="price" value="${esc(p.price || "")}"></label></div>
      <label>Observação<input name="notes" value="${esc(p.notes || "")}"></label>
      <datalist id="suppliers">${[...new Set(DB.all("items").map((i) => i.supplier).concat(DB.all("purchases").map((x) => x.supplier)).filter(Boolean))].map((s) => `<option value="${esc(s)}">`).join("")}</datalist>
      <div class="row-actions">${p.id ? `<button type="button" class="btn danger" onclick="A.delPO('${p.id}')">Excluir</button>` : ""}<span class="grow"></span><button type="button" class="btn" onclick="A.close()">Cancelar</button><button class="btn primary">Salvar</button></div></form>`;
  }

  // ======================================================
  // ESTOQUE
  // ======================================================
  let sq = { q: "", setor: "" };
  function vEstoque(el) {
    const editAll = can("estoque"), editRaf = can("estoque.rafael");
    const draw = () => {
      let items = DB.all("items").sort((a, b) => a.id.localeCompare(b.id));
      const q = sq.q.toLowerCase();
      if (q) items = items.filter((i) => (i.id + " " + i.desc + " " + (i.code || "") + " " + (i.supplier || "")).toLowerCase().includes(q));
      if (sq.setor) items = items.filter((i) => i.setor === sq.setor);
      const ni = (i, f, ok) => ok ? `<input class="num" type="number" step="any" value="${num(i[f])}" onchange="A.stockSet('${esc(i.id)}','${f}',this.value)">` : num(i[f]);
      $("#slist").innerHTML = `<div class="tbl-wrap"><table><thead><tr><th>ID</th><th>Descrição</th><th>Setor</th><th>UN</th><th class="r">Estoque aqui</th><th class="r">Com o Rafael</th><th class="r">Total</th><th class="r">A chegar</th><th class="r">Mínimo</th><th>Fornecedor</th><th></th></tr></thead>
      <tbody>${items.map((i) => `<tr class="${num(i.min) && num(i.stock) + num(i.rafael) < num(i.min) ? "buy" : ""}"><td>${esc(i.id)}</td><td>${esc(i.desc)}${i.code ? `<br><small class="muted">cód. ${esc(i.code)}</small>` : ""}</td><td>${esc(i.setor || "")}</td><td>${esc(i.unit)}</td>
        <td class="r">${ni(i, "stock", editAll)}</td><td class="r">${ni(i, "rafael", editRaf)}</td><td class="r"><b>${num(i.stock) + num(i.rafael)}</b></td><td class="r">${ni(i, "arriving", editAll)}</td><td class="r">${ni(i, "min", editAll)}</td><td>${esc(i.supplier || "")}</td>
        <td class="nowrap">${editAll || editRaf ? `<button class="btn sm" onclick="A.moveItem('${esc(i.id)}')">Movimentar</button>` : ""}${editAll ? ` <button class="btn sm ghost" onclick="A.editItem('${esc(i.id)}')">Editar</button>` : ""}</td></tr>`).join("")}</tbody></table></div><p class="muted small">${items.length} itens</p>`;
    };
    const moves = DB.all("moves").sort((a, b) => b.at.localeCompare(a.at)).slice(0, 30);
    el.innerHTML = `
      <div class="page-head"><h1>Estoque</h1><div>${editAll ? `<button class="btn primary" onclick="A.editItem('')">+ Novo item</button>` : ""}</div></div>
      <div class="card filters"><input placeholder="Buscar item…" value="${esc(sq.q)}" oninput="A.sq('q',this.value)">
        <select onchange="A.sq('setor',this.value)">${opt("", "Todos os setores", sq.setor)}${[...new Set(DB.all("items").map((i) => i.setor).filter(Boolean))].map((s) => opt(s, s, sq.setor)).join("")}</select>
        <span class="muted small">${editRaf && !editAll ? "Você pode atualizar a coluna “Com o Rafael”." : "Alterações nos números ficam registradas nas movimentações."}</span></div>
      <div class="card" id="slist"></div>
      <div class="card"><h2>Últimas movimentações</h2>${moves.length ? `<div class="tbl-wrap"><table><thead><tr><th>Quando</th><th>Quem</th><th>Item</th><th>Onde</th><th class="r">Qtd</th><th>Motivo</th></tr></thead><tbody>${moves.map((mv) => `<tr><td>${fmtDT(mv.at)}</td><td>${esc(mv.user)}</td><td>${esc(itemDesc(mv.item))}</td><td>${mv.where === "rafael" ? "Rafael" : mv.where === "arriving" ? "A chegar" : mv.where === "min" ? "Mínimo" : "Aqui"}</td><td class="r">${mv.qty > 0 ? "+" : ""}${mv.qty}</td><td>${esc(mv.reason)}</td></tr>`).join("")}</tbody></table></div>` : `<p class="muted">Nenhuma ainda.</p>`}</div>`;
    A._drawS = draw; draw();
  }

  // ======================================================
  // CLIENTES
  // ======================================================
  let cq = "";
  function vClientes(el) {
    const draw = () => {
      let list = DB.all("clients").sort((a, b) => (a.code || "").localeCompare(b.code || ""));
      if (cq) list = list.filter((c) => Object.values(c).join(" ").toLowerCase().includes(cq.toLowerCase()));
      $("#clist").innerHTML = `<div class="tbl-wrap"><table><thead><tr><th>Nº cliente</th><th>Nome</th><th>CNPJ/CPF</th><th>Cidade</th><th>Contato</th><th>Máquinas</th></tr></thead><tbody>${list.map((c) => {
        const ms = machines().filter((m) => m.client === c.id);
        return `<tr onclick="A.editClient('${c.id}')"><td><b>${esc(c.code)}</b></td><td>${esc(c.name)}</td><td>${esc(c.doc || "")}</td><td>${esc([c.city, c.uf].filter(Boolean).join("/"))}</td><td>${esc(c.contact || "")} ${esc(c.phone || "")}</td><td>${ms.map((m) => `<a href="#/maquina/${m.id}" onclick="event.stopPropagation()">${esc(m.number)}</a>`).join(", ")}</td></tr>`;
      }).join("") || `<tr><td colspan="6" class="muted">Nenhum cliente cadastrado.</td></tr>`}</tbody></table></div>`;
    };
    el.innerHTML = `<div class="page-head"><h1>Clientes</h1>${can("clientes") ? `<button class="btn primary" onclick="A.editClient('')">+ Novo cliente</button>` : ""}</div>
      <div class="card filters"><input placeholder="Buscar cliente…" value="${esc(cq)}" oninput="A.cq(this.value)"></div><div class="card" id="clist"></div>`;
    A._drawC = draw; draw();
  }

  // ======================================================
  // MODELOS E LISTAS
  // ======================================================
  function vModelos(el) {
    const ms = DB.all("models").sort((a, b) => a.name.localeCompare(b.name));
    el.innerHTML = `<div class="page-head"><h1>Modelos de máquina</h1>${isAdmin() ? `<button class="btn primary" onclick="A.editModel('')">+ Novo modelo</button>` : ""}</div>
      <div class="cards">${ms.map((m) => {
        const bom = DB.all("bom").filter((b) => b.model === m.id);
        const n = machines().filter((x) => x.model === m.id && !x.cancelled).length;
        return `<a class="card model" href="#/modelo/${m.id}" style="border-top:5px solid ${esc(m.color || "#64748b")}"><h2>${esc(m.name)} ${m.active === false ? badge("inativo", "mute") : ""}</h2><p class="muted">${esc(m.desc || "")}</p><p>${bom.length} itens na lista de material · ${n} máquina(s)</p></a>`;
      }).join("")}</div>
      <p class="muted small">Cada modelo tem a própria lista de material (por máquina) e os próprios checklists. Itens “TODAS” da planilha foram colocados nos dois modelos.</p>`;
  }
  let modTab = "bom";
  function vModelo(el, id) {
    const m = DB.get("models", id); if (!m) return vModelos(el);
    const ed = isAdmin();
    let body = "";
    if (modTab === "bom") {
      const bom = DB.all("bom").filter((b) => b.model === id).map((b) => ({ b, it: DB.get("items", b.item) || { desc: b.item, unit: "" } })).sort((a, b) => (a.it.setor || "").localeCompare(b.it.setor || "") || a.it.desc.localeCompare(b.it.desc));
      const inBom = new Set(bom.map((x) => x.b.item));
      body = `${ed ? `<form class="filters" onsubmit="A.addBom(event,'${id}')"><select name="item" required>${DB.all("items").filter((i) => !inBom.has(i.id)).sort((a, b) => a.desc.localeCompare(b.desc)).map((i) => opt(i.id, `${i.id} · ${i.desc}`)).join("")}</select><input type="number" step="any" name="qty" placeholder="Qtd por máquina" required style="width:140px"><button class="btn primary">Adicionar item</button>
        <span class="grow"></span><button type="button" class="btn" onclick="A.copyBom('${id}')">Copiar lista de outro modelo</button></form>` : ""}
        <div class="row-actions"><span class="muted small">${bom.length} itens — quantidade por máquina</span><span class="grow"></span><button class="btn" onclick="A.exportBom('${id}')">Exportar CSV</button><button class="btn" onclick="window.print()">Imprimir</button></div>
        <div class="tbl-wrap"><table><thead><tr><th>ID</th><th>Item</th><th>Setor</th><th>UN</th><th class="r">Qtd/máquina</th>${ed ? "<th></th>" : ""}</tr></thead><tbody>${bom.map(({ b, it }) => `<tr><td>${esc(b.item)}</td><td>${esc(it.desc)}</td><td>${esc(it.setor || "")}</td><td>${esc(it.unit)}</td><td class="r">${ed ? `<input class="num" type="number" step="any" value="${b.qty}" onchange="A.bomQty('${b.id}',this.value)">` : b.qty}</td>${ed ? `<td><button class="btn sm ghost" onclick="A.delBom('${b.id}')">remover</button></td>` : ""}</tr>`).join("")}</tbody></table></div>`;
    } else if (modTab === "check") {
      body = `<p class="muted small">Um item por linha. Alterações valem para máquinas NOVAS deste modelo (as já criadas mantêm o checklist delas).</p>` + STAGES.map((s) => {
        const t = DB.get("templates", id + "_" + s.key) || { items: [] };
        return `<label><b>${s.label}</b> <span class="muted">(${s.who})</span><textarea rows="${Math.max(4, t.items.length + 1)}" ${ed ? "" : "disabled"} onchange="A.saveTpl('${id}','${s.key}',this.value)">${esc(t.items.join("\n"))}</textarea></label>`;
      }).join("");
    } else {
      body = `<form onsubmit="A.saveModel(event,'${id}')">${modelFields(m, ed)}${ed ? `<div class="row-actions"><span class="grow"></span><button class="btn primary">Salvar</button></div>` : ""}</form>`;
    }
    el.innerHTML = `<div class="page-head"><div><a href="#/modelos" class="muted">← Modelos</a><h1>${modelBadge(id)} ${esc(m.desc || "")}</h1></div></div>
      <div class="tabs">${[["bom", "Lista de material"], ["check", "Checklists"], ["dados", "Dados do modelo"]].map(([k, l]) => `<button class="${modTab === k ? "on" : ""}" onclick="A.modtab('${k}')">${l}</button>`).join("")}</div>
      <div class="card">${body}</div>`;
  }
  function modelFields(m, ed) {
    const d = ed ? "" : "disabled";
    return `<div class="fgrid"><label>Nome<input name="name" value="${esc(m.name || "")}" required ${d}></label>
      <label>Descrição<input name="desc" value="${esc(m.desc || "")}" ${d}></label>
      <label>Sigla<input name="prefix" value="${esc(m.prefix || "")}" ${d}></label>
      <label>Cor<input type="color" name="color" value="${esc(m.color || "#2563eb")}" ${d}></label>
      <label>Prazo padrão de produção (dias)<input type="number" name="leadDays" value="${esc(m.leadDays || "")}" ${d}></label>
      <label class="row-check"><input type="checkbox" name="active" ${m.active !== false ? "checked" : ""} ${d}> Ativo</label></div>`;
  }

  // ======================================================
  // USUÁRIOS
  // ======================================================
  function vUsuarios(el) {
    const us = DB.all("users").sort((a, b) => a.name.localeCompare(b.name));
    el.innerHTML = `<div class="page-head"><h1>Usuários e acessos</h1><button class="btn primary" onclick="A.editUser('')">+ Novo usuário</button></div>
      <div class="card"><div class="tbl-wrap"><table><thead><tr><th>Nome</th><th>${DB.mode === "supabase" ? "E-mail" : "Login"}</th><th>Perfil</th><th>Ativo</th></tr></thead><tbody>${us.map((u) => `<tr onclick="A.editUser('${u.id}')"><td>${esc(u.name)}</td><td>${esc(u.login)}</td><td>${esc((ROLES[u.role] || {}).label || u.role)}</td><td>${u.active !== false ? "sim" : "não"}</td></tr>`).join("")}</tbody></table></div></div>
      <div class="card"><h2>O que cada perfil pode fazer</h2><ul class="list">
        <li><b>Administrador</b> — tudo: modelos, listas de material, checklists, usuários, backup.</li>
        <li><b>Compras / Planejamento</b> (Victor) — lista de compras e pedidos, estoque, clientes, cadastro de máquinas, agendamento da máquina, prazos, entrega da estrutura, entrega da elétrica, envio e instalação; marca todos os checklists.</li>
        <li><b>Montagem da estrutura</b> (Rafael) — vê máquinas, listas e agenda; marca checklist de material e de estrutura; informa data de entrega da estrutura; atualiza o estoque “com o Rafael”.</li>
        <li><b>Montagem elétrica</b> — checklists de elétrica e testes; datas de elétrica/testes.</li>
        <li><b>Instalação</b> — checklists de saída e instalação; agenda e conclusão da instalação.</li>
        <li><b>Somente consulta</b> — vê tudo, não altera.</li></ul>
        ${DB.mode === "supabase" ? `<p class="hint">Modo compartilhado: além de cadastrar aqui, crie o mesmo e-mail em Supabase → Authentication → Users → “Add user” (com a senha inicial).</p>` : ""}</div>`;
  }

  // ======================================================
  // BACKUP
  // ======================================================
  function vBackup(el) {
    el.innerHTML = `<div class="page-head"><h1>Backup e exportação</h1></div>
      <div class="card"><h2>Cópia de segurança</h2><p>Baixe um arquivo com todos os dados. Faça isso toda semana se estiver no modo local.</p>
        <button class="btn primary" onclick="A.exportAll()">Baixar backup (.json)</button>
        <label class="btn">Restaurar backup<input type="file" accept=".json" hidden onchange="A.importAll(this.files[0])"></label></div>
      <div class="card"><h2>Exportar para Excel (CSV)</h2>
        <button class="btn" onclick="A.exportCSV('items')">Estoque</button> <button class="btn" onclick="A.exportCSV('machines')">Máquinas</button> <button class="btn" onclick="A.exportCSV('clients')">Clientes</button> <button class="btn" onclick="A.exportCSV('purchases')">Pedidos de compra</button> <button class="btn" onclick="A.exportCSV('bom')">Listas de material</button></div>
      <div class="card"><h2>Modo de armazenamento</h2>
        <p>Atual: <b>${DB.mode === "supabase" ? "Compartilhado (Supabase) — todos veem os mesmos dados" : "Local — os dados ficam só neste navegador"}</b></p>
        ${DB.mode === "local" ? `<p class="muted">Para Rafael e Victor usarem do celular deles com os mesmos dados, configure o Supabase (passo a passo no README.md) e importe este backup lá.</p><button class="btn danger" onclick="A.resetLocal()">Apagar tudo e recarregar da planilha</button>` : ""}</div>`;
  }

  // ======================================================
  // AÇÕES
  // ======================================================
  const A = (window.A = {
    close: closeModal,
    async doLogin(e) {
      e.preventDefault(); const f = e.target;
      try {
        const u = await DB.login(f.login.value, f.pass.value);
        if (f.keep.checked && DB.mode === "local") localStorage.setItem("rbi_uid", u.id);
        location.hash = "#/painel"; route();
      } catch (err) { $("#login-err").textContent = err.message; }
    },
    async logout() { await DB.logout(); location.hash = ""; route(); },
    async refresh() { await DB.reload(); route(); toast("Dados atualizados"); },
    changePass() {
      modal(`<form onsubmit="A.savePass(event)"><h2>Trocar minha senha</h2><label>Nova senha<input type="password" name="p1" minlength="6" required></label><label>Repita<input type="password" name="p2" minlength="6" required></label>
        <div class="row-actions"><span class="grow"></span><button type="button" class="btn" onclick="A.close()">Cancelar</button><button class="btn primary">Salvar</button></div></form>`);
    },
    async savePass(e) {
      e.preventDefault(); const f = e.target;
      if (f.p1.value !== f.p2.value) return alert("As senhas não conferem");
      await DB.setPassword(DB.user, f.p1.value); closeModal(); toast("Senha alterada");
    },

    // máquinas
    mf(k, v) { mFilter[k] = v; if (k === "late" && !v) history.replaceState(null, "", "#/maquinas"); A._drawM(); },
    mtab(k) { mTab = k; route(); },
    async newMachine() {
      const y = new Date().getFullYear();
      const seq = (DB.get("meta", "counters") || {}).machine || 0;
      const m = { number: `RBI-${y}-${String(seq + 1).padStart(3, "0")}`, model: (activeModels()[0] || {}).id, orderDate: today(), priority: "normal" };
      modal(`<h2>Nova máquina</h2>${machineForm(m)}`);
      $("#modal .row-actions").insertAdjacentHTML("beforeend", `<button type="button" class="btn" onclick="A.close()">Cancelar</button>`);
    },
    async saveMachine(e, id) {
      e.preventDefault();
      const f = e.target, isNew = !id;
      const m = isNew ? { id: DB.uid(), checks: {}, checkNotes: {} } : { ...DB.get("machines", id) };
      const before = { ...m };
      const perms = { number: "maq.editar", model: "maq.editar", serial: "maq.editar", client: "maq.editar", priority: "maq.editar", invoice: "maq.editar", orderDate: "maq.editar", dueDate: "maq.editar", prodStart: "maq.datas", structDue: "maq.datas", structDone: "maq.estrutura", elecDue: "maq.datas", elecDone: "maq.eletrica", testDone: "maq.eletrica", shipDue: "maq.datas", shipDone: "maq.datas", installDate: "maq.instalacao", installTime: "maq.instalacao", installer: "maq.instalacao", installDone: "maq.instalacao", warrantyEnd: "maq.editar" };
      Object.entries(perms).forEach(([k, p]) => { if (can(p) && f[k]) m[k] = f[k].value.trim(); });
      if (!f.notes.disabled) m.notes = f.notes.value;
      if (f.cancelled) m.cancelled = f.cancelled.checked;
      if (machines().some((x) => x.number === m.number && x.id !== m.id)) return alert("Já existe uma máquina com esse número.");
      if (isNew) {
        const md = DB.get("models", m.model);
        if (md && md.leadDays && !m.dueDate) m.dueDate = addDays(m.orderDate || today(), num(md.leadDays));
        STAGES.forEach((s) => { const t = DB.get("templates", m.model + "_" + s.key); m.checks[s.key] = t ? t.items.map((x) => ({ t: x, ok: false })) : []; });
        await nextCounter("machine");
      } else if (before.model !== m.model && !Object.values(m.checks || {}).some((a) => a.some((c) => c.ok))) {
        m.checks = {}; STAGES.forEach((s) => { const t = DB.get("templates", m.model + "_" + s.key); m.checks[s.key] = t ? t.items.map((x) => ({ t: x, ok: false })) : []; });
      }
      await DB.put("machines", m);
      const L = { structDone: "Estrutura entregue", elecDone: "Elétrica entregue", testDone: "Testes aprovados", shipDone: "Máquina enviada", installDate: "Instalação agendada", installDone: "Máquina instalada", prodStart: "Produção agendada", dueDate: "Prazo cliente", structDue: "Prazo estrutura", elecDue: "Prazo elétrica", shipDue: "Envio previsto" };
      const changes = Object.keys(L).filter((k) => (before[k] || "") !== (m[k] || "")).map((k) => `${L[k]}: ${fmtD(m[k]) || "(apagado)"}`);
      await DB.log(isNew ? `Máquina criada (${modelName(m.model)})` : changes.length ? changes.join("; ") : "Dados atualizados", m.id);
      closeModal(); toast("Salvo");
      if (isNew) location.hash = "#/maquina/" + m.id; else route();
    },
    async delMachine(id) {
      if (!confirm("Excluir esta máquina definitivamente? (Se quiser só parar, marque como Cancelada)")) return;
      await DB.del("machines", id); location.hash = "#/maquinas";
    },
    async check(id, stage, i, ok, box) {
      const m = DB.get("machines", id);
      m.checks = m.checks || {};
      if (!m.checks[stage]) m.checks[stage] = checksFor(m, stage).map((c) => ({ ...c }));
      const c = m.checks[stage][i];
      c.ok = ok; c.by = ok ? DB.user.name : ""; c.at = ok ? new Date().toISOString() : "";
      await DB.put("machines", m);
      await DB.log(`Checklist ${stage}: ${ok ? "✔" : "desmarcado"} ${c.t}`, id);
      const all = m.checks[stage].every((x) => x.ok);
      const doneField = { estrutura: ["structDone", "maq.estrutura", "Estrutura"], eletrica: ["elecDone", "maq.eletrica", "Elétrica"], testes: ["testDone", "maq.eletrica", "Testes"], expedicao: ["shipDone", "maq.datas", "Envio"], instalacao: ["installDone", "maq.instalacao", "Instalação"] }[stage];
      if (all && doneField && !m[doneField[0]] && can(doneField[1]) && confirm(`Checklist completo! Marcar "${doneField[2]}" como concluído hoje (${fmtD(today())})?`)) {
        m[doneField[0]] = today(); await DB.put("machines", m); await DB.log(`${doneField[2]} concluído em ${fmtD(today())}`, id);
        return route();
      }
      if (box) {
        const li = box.closest("li"); li.classList.toggle("ok", ok);
        li.querySelector("small").textContent = ok ? c.by + " " + fmtDT(c.at) : "";
        box.closest("details").querySelector(".ckp").innerHTML = ckProgress(m, stage);
      } else route();
    },
    async checkNote(id, stage, v) {
      const m = DB.get("machines", id); m.checkNotes = m.checkNotes || {}; m.checkNotes[stage] = v;
      await DB.put("machines", m); toast("Observação salva");
    },
    async materialOut(id, out) {
      const m = DB.get("machines", id);
      if (!confirm(out ? "Descontar do estoque toda a lista de material desta máquina?" : "Devolver ao estoque o material desta máquina?")) return;
      const bom = DB.all("bom").filter((b) => b.model === m.model);
      const items = [], moves = [];
      for (const b of bom) {
        const it = DB.get("items", b.item); if (!it) continue;
        let q = num(b.qty);
        if (out) {
          const fromHere = Math.min(q, Math.max(0, num(it.stock)));
          const fromRaf = Math.min(q - fromHere, Math.max(0, num(it.rafael)));
          const rest = q - fromHere - fromRaf;
          it.stock = num(it.stock) - fromHere - rest; it.rafael = num(it.rafael) - fromRaf;
          if (fromHere + rest) moves.push({ id: DB.uid(), at: new Date().toISOString(), user: DB.user.name, item: it.id, where: "aqui", qty: -(fromHere + rest), reason: "Baixa máquina " + m.number });
          if (fromRaf) moves.push({ id: DB.uid(), at: new Date().toISOString(), user: DB.user.name, item: it.id, where: "rafael", qty: -fromRaf, reason: "Baixa máquina " + m.number });
        } else {
          it.stock = num(it.stock) + q;
          moves.push({ id: DB.uid(), at: new Date().toISOString(), user: DB.user.name, item: it.id, where: "aqui", qty: q, reason: "Estorno máquina " + m.number });
        }
        items.push(it);
      }
      await DB.putMany("items", items); await DB.putMany("moves", moves);
      m.materialOut = out ? today() : ""; await DB.put("machines", m);
      await DB.log(out ? "Material baixado do estoque" : "Baixa de material estornada", id);
      toast("Estoque atualizado"); route();
    },
    exportMachineBom(id) {
      const m = DB.get("machines", id);
      const rows = [["ID", "Item", "Setor", "Qtd", "UN"]].concat(DB.all("bom").filter((b) => b.model === m.model).map((b) => { const it = DB.get("items", b.item) || {}; return [b.item, it.desc, it.setor, b.qty, it.unit]; }));
      downloadFile(`material_${m.number}.csv`, csv(rows), "text/csv");
    },

    // clientes
    cq(v) { cq = v; A._drawC(); },
    editClient(id, fromMachine) {
      const c = id ? DB.get("clients", id) : {};
      const ed = can("clientes") ? "" : "disabled";
      const seq = (DB.get("meta", "counters") || {}).client || 0;
      const code = c.code || `C-${String(seq + 1).padStart(3, "0")}`;
      const fld = (n, l, t) => `<label>${l}<input name="${n}" type="${t || "text"}" value="${esc(c[n] || "")}" ${ed}></label>`;
      const html = `<form onsubmit="A.saveClient(event,'${id || ""}',${!!fromMachine})"><h2>${id ? "Cliente " + esc(c.code) : "Novo cliente"}</h2>
        <div class="fgrid"><label>Nº do cliente<input name="code" value="${esc(code)}" required ${ed}></label>${fld("name", "Nome / Razão social")}${fld("doc", "CNPJ / CPF")}${fld("contact", "Pessoa de contato")}${fld("phone", "Telefone / WhatsApp", "tel")}${fld("email", "E-mail", "email")}
        ${fld("address", "Endereço de instalação")}${fld("city", "Cidade")}${fld("uf", "UF")}${fld("cep", "CEP")}${fld("voltage", "Tensão da rede (ex.: 220V trifásico)")}${fld("seller", "Vendedor")}</div>
        <label>Observações<textarea name="notes" rows="2" ${ed}>${esc(c.notes || "")}</textarea></label>
        <div class="row-actions">${id && isAdmin() ? `<button type="button" class="btn danger" onclick="A.delClient('${id}')">Excluir</button>` : ""}<span class="grow"></span><button type="button" class="btn" onclick="A.close()">Fechar</button>${ed ? "" : `<button class="btn primary">Salvar</button>`}</div></form>`;
      if (fromMachine) {
        // abre por cima do formulário de máquina guardando os valores digitados
        A._pendingMachine = $("#modal").classList.contains("hidden") ? null : $("#modal-body").innerHTML;
        A._pendingVals = $$("#mform [name]").map((x) => [x.name, x.type === "checkbox" ? x.checked : x.value]);
      }
      modal(html);
    },
    async saveClient(e, id, fromMachine) {
      e.preventDefault(); const f = e.target;
      const c = id ? { ...DB.get("clients", id) } : { id: DB.uid() };
      ["code", "name", "doc", "contact", "phone", "email", "address", "city", "uf", "cep", "voltage", "seller", "notes"].forEach((k) => (c[k] = f[k].value.trim()));
      if (DB.all("clients").some((x) => x.code === c.code && x.id !== c.id)) return alert("Já existe cliente com esse número.");
      if (!id) await nextCounter("client");
      await DB.put("clients", c); toast("Cliente salvo");
      if (fromMachine) {
        if (A._pendingMachine) {
          modal(A._pendingMachine);
          (A._pendingVals || []).forEach(([n, v]) => { const x = $(`#mform [name="${n}"]`); if (x) { if (x.type === "checkbox") x.checked = v; else x.value = v; } });
          const sel = $('#mform [name="client"]');
          sel.insertAdjacentHTML("beforeend", opt(c.id, `${c.code} · ${c.name}`)); sel.value = c.id;
        } else {
          closeModal();
          const sel = $('#mform [name="client"]');
          if (sel) { sel.insertAdjacentHTML("beforeend", opt(c.id, `${c.code} · ${c.name}`)); sel.value = c.id; toast("Cliente criado — clique em Salvar na máquina"); } else route();
        }
        return;
      }
      closeModal(); route();
    },
    async delClient(id) {
      if (machines().some((m) => m.client === id)) return alert("Este cliente tem máquinas. Remova o vínculo primeiro.");
      if (!confirm("Excluir cliente?")) return;
      await DB.del("clients", id); closeModal(); route();
    },

    // agenda
    cal(d) {
      if (d === 0) calMonth = today().slice(0, 7);
      else { const [y, m] = calMonth.split("-").map(Number); const x = new Date(y, m - 1 + d, 1); calMonth = `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}`; }
      route();
    },

    // compras
    plan(k, v, soft) {
      plan[k] = v;
      if (soft) { clearTimeout(A._pt); A._pt = setTimeout(() => { route(); const i = $(".filters input"); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }, 350); } else route();
    },
    planSim(model, v) { plan.sim[model] = num(v); route(); },
    poF(v) { poFilter = v; route(); },
    exportNeeds() {
      const rows = [["ID", "Item", "UN", "Necessário", "Aqui", "Rafael", "A chegar", "Pedidos abertos", "Comprar", "Fornecedor"]].concat(computeNeeds(plan.mode).map((r) => [r.it.id, r.it.desc, r.it.unit, r.need, r.here, r.raf, r.arr, r.po, r.buy, r.it.supplier || ""]));
      downloadFile(`lista_compras_${today()}.csv`, csv(rows), "text/csv");
    },
    newPO(item, qty) { modal(poForm({ item, qty, status: "A pedir" })); },
    editPO(id) { modal(poForm(DB.get("purchases", id))); },
    async savePO(e, id) {
      e.preventDefault(); const f = e.target;
      const p = id ? { ...DB.get("purchases", id) } : { id: DB.uid(), number: "PC-" + String(await nextCounter("purchase")).padStart(4, "0") };
      const wasRecv = p.status === "Recebido";
      ["item", "supplier", "status", "orderDate", "eta", "notes"].forEach((k) => (p[k] = f[k].value.trim()));
      p.qty = num(f.qty.value); p.price = f.price.value;
      if (p.status === "Pedido" && !p.orderDate) p.orderDate = today();
      if (p.status === "Recebido" && !wasRecv) { await A._receive(p); }
      await DB.put("purchases", p);
      const it = DB.get("items", p.item); if (it && p.supplier && !it.supplier) { it.supplier = p.supplier; await DB.put("items", it); }
      closeModal(); toast("Pedido salvo"); route();
    },
    async delPO(id) { if (!confirm("Excluir pedido?")) return; await DB.del("purchases", id); closeModal(); route(); },
    async poStatus(id, st) {
      const p = DB.get("purchases", id); p.status = st; if (st === "Pedido" && !p.orderDate) p.orderDate = today();
      await DB.put("purchases", p); route();
    },
    async _receive(p) {
      const it = DB.get("items", p.item); if (!it) return;
      it.stock = num(it.stock) + num(p.qty); p.receivedDate = p.receivedDate || today();
      await DB.put("items", it);
      await DB.put("moves", { id: DB.uid(), at: new Date().toISOString(), user: DB.user.name, item: it.id, where: "aqui", qty: num(p.qty), reason: "Recebimento " + p.number });
    },
    async poReceive(id) {
      const p = DB.get("purchases", id);
      const q = prompt(`Quantidade recebida de "${itemDesc(p.item)}":`, p.qty); if (q === null) return;
      const got = num(q);
      if (got < num(p.qty)) {
        // recebimento parcial: separa o saldo em outro pedido
        const rest = { ...p, id: DB.uid(), number: p.number + "-saldo", qty: num(p.qty) - got };
        await DB.put("purchases", rest);
      }
      p.qty = got; p.status = "Recebido"; await A._receive(p); await DB.put("purchases", p);
      toast("Recebido e somado ao estoque"); route();
    },
    async genPOs() {
      const sel = $$(".nsel:checked"); if (!sel.length) return alert("Marque os itens na lista.");
      const sup = prompt("Fornecedor (opcional — em branco usa o fornecedor do cadastro do item):", "");
      if (sup === null) return;
      const arr = [];
      for (const c of sel) {
        const it = DB.get("items", c.value);
        arr.push({ id: DB.uid(), number: "PC-" + String(await nextCounter("purchase")).padStart(4, "0"), item: c.value, qty: num(c.dataset.q), supplier: sup || it.supplier || "", status: "A pedir" });
      }
      await DB.putMany("purchases", arr); toast(arr.length + " pedido(s) criado(s)"); route();
    },

    // estoque
    sq(k, v) { sq[k] = v; A._drawS(); },
    async stockSet(id, field, v) {
      const it = DB.get("items", id), old = num(it[field]), nv = num(v);
      if (old === nv) return;
      it[field] = nv; await DB.put("items", it);
      await DB.put("moves", { id: DB.uid(), at: new Date().toISOString(), user: DB.user.name, item: id, where: field === "stock" ? "aqui" : field, qty: nv - old, reason: "Ajuste manual" });
      toast("Salvo"); A._drawS();
    },
    moveItem(id) {
      const it = DB.get("items", id), all = can("estoque");
      modal(`<form onsubmit="A.saveMove(event,'${esc(id)}')"><h2>Movimentar</h2><p><b>${esc(it.desc)}</b><br>Aqui: ${num(it.stock)} · Com o Rafael: ${num(it.rafael)}</p>
        <label>Tipo<select name="type">${all ? opt("in", "Entrada no estoque (aqui)") + opt("out", "Saída do estoque (aqui)") : ""}${opt("toraf", "Transferir daqui → Rafael")}${opt("fromraf", "Devolver do Rafael → aqui")}${opt("rafuse", "Rafael usou / consumiu")}</select></label>
        <label>Quantidade<input type="number" step="any" name="qty" required></label><label>Motivo / máquina<input name="reason"></label>
        <div class="row-actions"><span class="grow"></span><button type="button" class="btn" onclick="A.close()">Cancelar</button><button class="btn primary">Confirmar</button></div></form>`);
    },
    async saveMove(e, id) {
      e.preventDefault(); const f = e.target, it = DB.get("items", id), q = num(f.qty.value), t = f.type.value, r = f.reason.value;
      const mv = [];
      const add = (where, qty, why) => mv.push({ id: DB.uid(), at: new Date().toISOString(), user: DB.user.name, item: id, where, qty, reason: why });
      if (t === "in") { it.stock = num(it.stock) + q; add("aqui", q, r || "Entrada"); }
      if (t === "out") { it.stock = num(it.stock) - q; add("aqui", -q, r || "Saída"); }
      if (t === "toraf") { it.stock = num(it.stock) - q; it.rafael = num(it.rafael) + q; add("aqui", -q, r || "Transferido p/ Rafael"); add("rafael", q, r || "Recebido do estoque"); }
      if (t === "fromraf") { it.stock = num(it.stock) + q; it.rafael = num(it.rafael) - q; add("rafael", -q, r || "Devolvido ao estoque"); add("aqui", q, r || "Devolução do Rafael"); }
      if (t === "rafuse") { it.rafael = num(it.rafael) - q; add("rafael", -q, r || "Consumido pelo Rafael"); }
      await DB.put("items", it); await DB.putMany("moves", mv); closeModal(); toast("Movimentação registrada"); route();
    },
    editItem(id) {
      const it = id ? DB.get("items", id) : { id: "", unit: "UN", setor: "ELÉTRICA" };
      modal(`<form onsubmit="A.saveItem(event,'${esc(id)}')"><h2>${id ? "Editar item" : "Novo item"}</h2><div class="fgrid">
        <label>ID<input name="id" value="${esc(it.id)}" ${id ? "disabled" : "required"} placeholder="ex.: E100 ou M010"></label>
        <label>Código fabricante<input name="code" value="${esc(it.code || "")}"></label>
        <label>Unidade<input name="unit" value="${esc(it.unit || "UN")}"></label>
        <label>Setor<input name="setor" value="${esc(it.setor || "")}" list="setores"></label>
        <label>Fornecedor<input name="supplier" value="${esc(it.supplier || "")}"></label>
        <label>Estoque mínimo<input type="number" step="any" name="min" value="${esc(it.min || 0)}"></label></div>
        <label>Descrição<input name="desc" value="${esc(it.desc || "")}" required></label>
        <datalist id="setores"><option value="ELÉTRICA"><option value="MECÂNICA"><option value="ESTRUTURA"><option value="PNEUMÁTICA"></datalist>
        <div class="row-actions">${id && isAdmin() ? `<button type="button" class="btn danger" onclick="A.delItem('${esc(id)}')">Excluir</button>` : ""}<span class="grow"></span><button type="button" class="btn" onclick="A.close()">Cancelar</button><button class="btn primary">Salvar</button></div></form>`);
    },
    async saveItem(e, id) {
      e.preventDefault(); const f = e.target;
      const it = id ? { ...DB.get("items", id) } : { id: f.id.value.trim().toUpperCase(), stock: 0, rafael: 0, arriving: 0 };
      if (!id && DB.get("items", it.id)) return alert("Já existe item com esse ID.");
      ["code", "unit", "setor", "supplier", "desc"].forEach((k) => (it[k] = f[k].value.trim()));
      it.min = num(f.min.value);
      await DB.put("items", it); closeModal(); route();
    },
    async delItem(id) {
      if (DB.all("bom").some((b) => b.item === id)) return alert("Item está em lista de material de algum modelo. Remova de lá primeiro.");
      if (!confirm("Excluir item?")) return;
      await DB.del("items", id); closeModal(); route();
    },

    // modelos
    modtab(k) { modTab = k; route(); },
    editModel() {
      modal(`<form onsubmit="A.saveModel(event,'')"><h2>Novo modelo</h2>${modelFields({ color: "#0d9488", active: true }, true)}
        <label>Copiar lista de material e checklists de<select name="copyFrom">${opt("", "— começar vazio —")}${DB.all("models").map((m) => opt(m.id, m.name)).join("")}</select></label>
        <div class="row-actions"><span class="grow"></span><button type="button" class="btn" onclick="A.close()">Cancelar</button><button class="btn primary">Criar</button></div></form>`);
    },
    async saveModel(e, id) {
      e.preventDefault(); const f = e.target;
      const m = id ? { ...DB.get("models", id) } : { id: f.name.value.trim().toLowerCase().normalize("NFD").replace(/[^a-z0-9]+/g, "") || DB.uid() };
      if (!id && DB.get("models", m.id)) return alert("Já existe modelo com esse nome.");
      ["name", "desc", "prefix", "color", "leadDays"].forEach((k) => (m[k] = f[k].value.trim()));
      m.active = f.active.checked;
      await DB.put("models", m);
      if (!id) {
        const src = f.copyFrom.value;
        await DB.putMany("templates", STAGES.map((s) => { const t = src && DB.get("templates", src + "_" + s.key); return { id: m.id + "_" + s.key, model: m.id, stage: s.key, items: t ? t.items.slice() : (DB.DEFAULT_CHECKLISTS[s.key] || []).slice() }; }));
        if (src) await DB.putMany("bom", DB.all("bom").filter((b) => b.model === src).map((b) => ({ id: m.id + "_" + b.item, model: m.id, item: b.item, qty: b.qty })));
        closeModal(); location.hash = "#/modelo/" + m.id; return;
      }
      toast("Modelo salvo"); route();
    },
    async addBom(e, model) {
      e.preventDefault(); const f = e.target;
      await DB.put("bom", { id: model + "_" + f.item.value, model, item: f.item.value, qty: num(f.qty.value) }); route();
    },
    async bomQty(id, v) { const b = DB.get("bom", id); b.qty = num(v); await DB.put("bom", b); toast("Quantidade salva"); },
    async delBom(id) { if (!confirm("Remover item da lista deste modelo?")) return; await DB.del("bom", id); route(); },
    async copyBom(model) {
      const others = DB.all("models").filter((m) => m.id !== model);
      const name = prompt("Copiar de qual modelo? Digite o nome: " + others.map((m) => m.name).join(", "));
      const src = others.find((m) => m.name.toLowerCase() === (name || "").trim().toLowerCase()); if (!src) return;
      await DB.putMany("bom", DB.all("bom").filter((b) => b.model === src.id).map((b) => ({ id: model + "_" + b.item, model, item: b.item, qty: b.qty })));
      toast("Lista copiada"); route();
    },
    exportBom(model) {
      const rows = [["ID", "Item", "Setor", "Qtd por máquina", "UN"]].concat(DB.all("bom").filter((b) => b.model === model).map((b) => { const it = DB.get("items", b.item) || {}; return [b.item, it.desc, it.setor, b.qty, it.unit]; }));
      downloadFile(`lista_material_${modelName(model)}.csv`, csv(rows), "text/csv");
    },
    async saveTpl(model, stage, v) {
      await DB.put("templates", { id: model + "_" + stage, model, stage, items: v.split("\n").map((x) => x.trim()).filter(Boolean) });
      toast("Checklist salvo");
    },

    // usuários
    editUser(id) {
      const u = id ? DB.get("users", id) : { role: "estrutura", active: true };
      const sb = DB.mode === "supabase";
      modal(`<form onsubmit="A.saveUser(event,'${id}')"><h2>${id ? "Editar usuário" : "Novo usuário"}</h2>
        <label>Nome<input name="name" value="${esc(u.name || "")}" required></label>
        <label>${sb ? "E-mail (o mesmo cadastrado no Supabase)" : "Login"}<input name="login" value="${esc(u.login || "")}" required ${sb ? 'type="email"' : ""}></label>
        <label>Perfil<select name="role">${Object.entries(ROLES).map(([k, r]) => opt(k, r.label, u.role)).join("")}</select></label>
        ${sb ? "" : `<label>${id ? "Nova senha (deixe em branco para manter)" : "Senha"}<input name="pass" type="text" ${id ? "" : "required"} minlength="4"></label>`}
        <label class="row-check"><input type="checkbox" name="active" ${u.active !== false ? "checked" : ""}> Ativo</label>
        <div class="row-actions">${id && id !== DB.user.id ? `<button type="button" class="btn danger" onclick="A.delUser('${id}')">Excluir</button>` : ""}<span class="grow"></span><button type="button" class="btn" onclick="A.close()">Cancelar</button><button class="btn primary">Salvar</button></div></form>`);
    },
    async saveUser(e, id) {
      e.preventDefault(); const f = e.target;
      const u = id ? { ...DB.get("users", id) } : { id: DB.uid() };
      u.name = f.name.value.trim(); u.login = f.login.value.trim(); u.role = f.role.value; u.active = f.active.checked;
      if (DB.all("users").some((x) => x.login.toLowerCase() === u.login.toLowerCase() && x.id !== u.id)) return alert("Login já usado.");
      if (id === DB.user.id && u.role !== "admin") return alert("Você não pode tirar o seu próprio acesso de administrador.");
      if (f.pass && f.pass.value) await DB.setPassword(u, f.pass.value); else await DB.put("users", u);
      if (id === DB.user.id) DB.user = u;
      closeModal(); toast("Usuário salvo"); route();
    },
    async delUser(id) { if (!confirm("Excluir usuário?")) return; await DB.del("users", id); closeModal(); route(); },

    // backup
    exportAll() { downloadFile(`backup_rbi_${today()}.json`, DB.exportJSON(), "application/json"); },
    async importAll(file) {
      if (!file) return;
      if (!confirm("Restaurar este backup? Os registros com o mesmo ID serão substituídos.")) return;
      try { await DB.importJSON(await file.text()); toast("Backup restaurado"); route(); } catch (err) { alert("Erro: " + err.message); }
    },
    exportCSV(coll) {
      let rows;
      if (coll === "machines") rows = [["Número", "Modelo", "Série", "Nº cliente", "Cliente", "Etapa", "Pedido", "Prazo cliente", "Início produção", "Estrutura prazo", "Estrutura entregue", "Elétrica prazo", "Elétrica entregue", "Testes", "Envio previsto", "Envio", "Instalação", "Instalada", "NF", "Obs"]].concat(machines().map((m) => [m.number, modelName(m.model), m.serial, clientCode(m.client), clientName(m.client), stepOf(m), fmtD(m.orderDate), fmtD(m.dueDate), fmtD(m.prodStart), fmtD(m.structDue), fmtD(m.structDone), fmtD(m.elecDue), fmtD(m.elecDone), fmtD(m.testDone), fmtD(m.shipDue), fmtD(m.shipDone), fmtD(m.installDate), fmtD(m.installDone), m.invoice, m.notes]));
      else if (coll === "items") rows = [["ID", "Descrição", "Setor", "UN", "Aqui", "Com Rafael", "Total", "A chegar", "Mínimo", "Fornecedor", "Código"]].concat(DB.all("items").map((i) => [i.id, i.desc, i.setor, i.unit, i.stock, i.rafael, num(i.stock) + num(i.rafael), i.arriving, i.min, i.supplier, i.code]));
      else if (coll === "bom") rows = [["Modelo", "ID", "Item", "Qtd por máquina"]].concat(DB.all("bom").map((b) => [modelName(b.model), b.item, itemDesc(b.item), b.qty]));
      else if (coll === "purchases") rows = [["Nº", "Item", "Qtd", "Fornecedor", "Status", "Pedido em", "Previsão", "Recebido", "Valor unit."]].concat(DB.all("purchases").map((p) => [p.number, itemDesc(p.item), p.qty, p.supplier, p.status, fmtD(p.orderDate), fmtD(p.eta), fmtD(p.receivedDate), p.price]));
      else { const all = DB.all(coll); const keys = [...new Set(all.flatMap((o) => Object.keys(o)))].filter((k) => !k.startsWith("_")); rows = [keys].concat(all.map((o) => keys.map((k) => o[k]))); }
      downloadFile(`${coll}_${today()}.csv`, csv(rows), "text/csv");
    },
    resetLocal() { if (confirm("Apagar TODOS os dados deste navegador e recarregar da planilha original?")) DB.resetLocal(); },
  });
  window.$$ = $$;

  $("#modal").addEventListener("click", (e) => { if (e.target.id === "modal") closeModal(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeModal(); });
  // atualização automática no modo compartilhado
  setInterval(async () => { if (DB.mode === "supabase" && DB.user && $("#modal").classList.contains("hidden") && !document.activeElement.matches("input,textarea,select")) { await DB.reload(); route(); } }, 60000);

  DB.init().then(route).catch((e) => { $("#app").innerHTML = `<div class="card err">Erro ao iniciar: ${esc(e.message)}</div>`; });
})();
