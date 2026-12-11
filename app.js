// Granifer Cnc — aplicação principal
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
    compras: { label: "Gerente / Diretor (compras e planejamento)", perms: ["maq.*", "compras", "estoque", "estoque.rafael", "baixa", "clientes", "ck.*", "bom.estrutura", "foto", "docs", "manut", "agenda"] },
    estrutura: { label: "Estrutura e mecânica", perms: ["ck.material", "ck.estrutura", "maq.estrutura", "estoque.rafael", "bom.estrutura", "foto", "docs"] },
    eletrica: { label: "Montagem elétrica", perms: ["ck.material", "ck.eletrica", "ck.testes", "maq.eletrica", "foto", "manut"] },
    instalador: { label: "Instalação", perms: ["ck.expedicao", "ck.instalacao", "maq.instalacao", "foto", "manut"] },
    leitura: { label: "Somente consulta", perms: [] },
    pendente: { label: "Aguardando aprovação", perms: [] },
  };
  function can(p) {
    const u = DB.user; if (!u) return false;
    const perms = (ROLES[u.role] || ROLES.leitura).perms.concat(u.role === "pendente" ? [] : u.extra || []);
    if (perms.includes("*") || perms.includes(p)) return true;
    return perms.some((x) => x.endsWith("*") && p.startsWith(x.slice(0, -1)));
  }
  const EXTRA_PERMS = [["estoque", "Mexer no estoque todo (Granifer Cnc e Promaquins, cadastrar itens, unidade, mínimo)"], ["compras", "Ver e mexer em Compras (lista de compras, pedidos e planilhas — elétrica, estrutura e tudo)"], ["baixa", "Dar baixa do material das máquinas no estoque"], ["agenda", "Marcar compromissos na agenda"], ["clientes", "Cadastrar clientes"]];
  const isAdmin = () => DB.user && DB.user.role === "admin";

  const STAGES = [
    { key: "material", label: "Check-in de material", who: "Rafael / Victor" },
    { key: "estrutura", label: "Estrutura", who: "Rafael · Promaquins" },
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
  // Fases do processo: quem faz, quando começa, prazo, quando termina, checklist
  const PHASES = [
    { step: "Aguardando início", ck: "material", who: "Victor", start: "orderDate", due: "prodStart", done: "prodStart", perm: "maq.datas", next: "Iniciar produção" },
    { step: "Montagem estrutura", ck: "estrutura", who: "Rafael · Promaquins", start: "prodStart", due: "structDue", done: "structDone", perm: "maq.estrutura", next: "Estrutura entregue" },
    { step: "Montagem elétrica", ck: "eletrica", who: "Elétrica", start: "structDone", due: "elecDue", done: "elecDone", perm: "maq.eletrica", next: "Elétrica entregue" },
    { step: "Testes", ck: "testes", who: "Elétrica", start: "elecDone", due: "", done: "testDone", perm: "maq.eletrica", next: "Testes aprovados" },
    { step: "Pronta p/ envio", ck: "expedicao", who: "Victor", start: "testDone", due: "shipDue", done: "shipDone", perm: "maq.datas", next: "Máquina enviada" },
    { step: "Em transporte", ck: "", who: "Victor", start: "shipDone", due: "", done: "installDate", perm: "maq.instalacao", next: "Agendar instalação" },
    { step: "Instalação agendada", ck: "instalacao", who: "Instalador", start: "shipDone", due: "installDate", done: "installDone", perm: "maq.instalacao", next: "Máquina instalada" },
    { step: "Instalada", ck: "", who: "", start: "installDone", due: "", done: "", perm: "", next: "" },
  ];
  function phaseInfo(m) {
    const step = stepOf(m), si = STEPS.indexOf(step), ph = PHASES[si] || PHASES[0];
    const arr = ph.ck ? checksFor(m, ph.ck) : [];
    const ok = arr.filter((c) => c.ok).length;
    const frac = arr.length ? ok / arr.length : 0;
    const nextItem = (arr.find((c) => !c.ok) || {}).t || "";
    const startD = m[ph.start] || m.orderDate || "";
    const days = startD && startD <= today() ? daysBetween(startD, today()) : 0;
    const dueD = ph.due ? m[ph.due] : "";
    const left = dueD ? daysBetween(today(), dueD) : null;
    const pct = step === "Instalada" ? 100 : Math.round(((si + frac) / (STEPS.length - 1)) * 100);
    return { step, si, ph, arr, ok, frac, nextItem, startD, days, dueD, left, pct };
  }
  function dueText(pi) {
    if (pi.left == null) return "";
    if (pi.left < 0) return badge(`${-pi.left} dia(s) de atraso`, "bad");
    if (pi.left === 0) return badge("vence hoje", "warn");
    return badge(`faltam ${pi.left} dia(s)`, pi.left <= 3 ? "warn" : "info");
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
  function toast(msg, ms) {
    const t = $("#toast"); t.textContent = msg; t.classList.remove("hidden");
    clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.add("hidden"), ms || 2600);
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
    { h: "processo", label: "Processo / Status", icon: "➜", show: () => true },
    { h: "fila", label: "Fila de produção", icon: "⏱", show: () => true },
    { h: "saida", label: "Fila de saída", icon: "🚚", show: () => true },
    { h: "maquinas", label: "Máquinas", icon: "⚙", show: () => true },
    { h: "agenda", label: "Agenda", icon: "▦", show: () => true },
    { h: "compras", label: "Compras", icon: "🛒", show: () => can("compras"), count: () => materialAlerts().filter((a) => a.falta.length).length },
    { h: "estoque", label: "Estoque", icon: "▤", show: () => true },
    { h: "fornecedores", label: "Fornecedores", icon: "🏪", show: () => true },
    { h: "clientes", label: "Clientes", icon: "☺", show: () => true },
    { h: "documentos", label: "Documentos e projetos", icon: "🗂", show: () => true },
    { h: "manutencoes", label: "Manutenções", icon: "🔧", show: () => true },
    { h: "modelos", label: "Modelos e listas", icon: "◫", show: () => true },
    { h: "usuarios", label: "Usuários", icon: "⚿", show: isAdmin, count: () => DB.all("users").filter((u) => u.role === "pendente").length },
    { h: "config", label: "Configuração", icon: "⚒", show: () => isAdmin() || can("maq.datas") },
    { h: "backup", label: "Backup", icon: "⇩", show: isAdmin },
  ];
  function route() {
    if (!DB.user) return renderLogin();
    const [page, id] = location.hash.replace(/^#\/?/, "").split("?")[0].split("/");
    const p = page || "painel";
    renderShell(p);
    const main = $("#main");
    const views = { processo: vProcesso, painel: vPainel, maquinas: vMaquinas, maquina: vMaquina, agenda: vAgenda, compras: vCompras, estoque: vEstoque, fornecedores: vFornecedores, clientes: vClientes, cliente: vCliente, documentos: vDocumentos, manutencoes: vManutencoes, modelos: vModelos, modelo: vModelo, usuarios: vUsuarios, backup: vBackup, etiqueta: vEtiqueta, listacompra: vListaCompra, relatorio: vRelatorio, fila: vFila, config: vConfig, saida: vSaida, relcompras: vRelCompras };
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
        <div class="brand">${esc(CFG.EMPRESA || "Granifer Cnc")}<small>Produção · Compras · Instalação</small></div>
        <div class="who">
          ${DB.mode === "local" ? `<span class="badge warn" title="Os dados ficam só neste navegador. Configure o Supabase para compartilhar.">modo local</span>` : `<button class="btn ghost sm" onclick="A.refresh()">⟳ Atualizar</button>`}
          <span>${esc(u.name)} · <em>${esc((ROLES[u.role] || {}).label || u.role)}</em></span>
          <button class="btn ghost sm" onclick="A.changePass()">Senha</button>
          <button class="btn ghost sm" onclick="A.logout()">Sair</button>
        </div>
      </header>
      <nav class="side">${NAV.filter((n) => n.show()).map((n) => `<a href="#/${n.h}" class="${active === n.h || (active === "maquina" && n.h === "maquinas") || (active === "modelo" && n.h === "modelos") || (active === "cliente" && n.h === "clientes") ? "on" : ""}" onclick="document.body.classList.remove('nav-open')"><span>${n.icon}</span>${n.label}${n.count && n.count() ? ` <b class="navcount">${n.count()}</b>` : ""}</a>`).join("")}</nav>
      <main id="main"></main>`;
  }

  // ---------------- login ----------------
  function renderLogin() {
    const sb = DB.mode === "supabase";
    $("#app").innerHTML = `
      <div class="login-wrap"><form class="card login" onsubmit="A.doLogin(event)">
        <h1>${esc(CFG.EMPRESA || "Granifer Cnc")}</h1>
        <p class="muted">Controle de produção, compras e instalação das máquinas</p>
        <label>${sb ? "E-mail" : "Usuário"}<input name="login" autocomplete="username" required></label>
        <label>Senha<input name="pass" type="password" autocomplete="current-password" required></label>
        <label class="row-check"><input type="checkbox" name="keep"> Manter conectado</label>
        <button class="btn primary">Entrar</button>
        <div id="login-err" class="err"></div>
        ${sb ? `<button type="button" class="btn ghost" onclick="A.showSignup()">Não tem acesso? <b>Criar conta</b></button>` : ""}
        ${sb ? "" : `<div class="hint"><b>Modo local (teste).</b> Usuários iniciais:<br>admin / admin123 · rafael / rafael123 · victor / victor123<br>Troque as senhas depois do primeiro acesso.</div>`}
      </form></div>`;
  }

  // ======================================================
  // PAINEL
  // ======================================================
  function myAgenda() {
    const u = DB.user; if (!u || !u.tech) return "";
    const t = today(), seen = new Set();
    const list = personEvents(u).filter((e) => !e.done && e.date >= t && e.date <= addDays(t, 30)).sort((a, b) => a.date.localeCompare(b.date)).filter((e) => !e.appt || (!seen.has(e.appt.id) && seen.add(e.appt.id)));
    return `<div class="card"><div class="page-head"><h2>📅 Minha agenda (próximos 30 dias)</h2><button class="btn sm" onclick="A.openMyAgenda()">Abrir agenda</button></div>
      ${list.length ? `<div class="tbl-wrap"><table><thead><tr><th>Data</th><th>O quê</th><th>Equipamento</th><th>Cliente</th><th>Local</th></tr></thead><tbody>${list.map((e) => `<tr onclick="location.href='${evHref(e)}'"><td>${fmtD(e.date)}${e.appt && e.appt.time ? " " + esc(e.appt.time) : ""}${e.appt && e.appt.endDate > e.appt.date ? " → " + fmtD(e.appt.endDate) : ""}</td><td><span class="dot" style="background:${e.color}"></span>${esc(e.label)}</td><td>${esc(evWhat(e))}</td><td>${esc(evCli(e))}</td><td>${esc(e.appt ? e.appt.place || "" : "")}</td></tr>`).join("")}</tbody></table></div>` : `<p class="muted">Nenhum compromisso marcado. Quem marca é o Victor${isAdmin() ? " (ou um administrador)" : ""}.</p>`}</div>`;
  }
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
        <a class="kpi" href="#/processo"><b>${open.length}</b><span>máquinas em andamento — ver processo</span></a>
        <a class="kpi ${late.length ? "bad" : ""}" href="#/maquinas?f=atraso"><b>${late.length}</b><span>com atraso</span></a>
        <a class="kpi" href="#/agenda"><b>${installs.length}</b><span>instalações nos próximos 14 dias</span></a>
        ${can("compras") ? `<a class="kpi ${need.length ? "warn" : ""}" href="#/compras"><b>${need.length}</b><span>itens para comprar</span></a>
        <a class="kpi" href="#/compras"><b>${pend.length}</b><span>pedidos de compra abertos</span></a>` : ""}
      </div>
      ${alertBox(false)}
      ${(() => { const ns = open.concat(ms.filter((m) => m.installDone)).filter((m, i, a) => a.indexOf(m) === i && needSerial(m)); return ns.length ? `<div class="card alert-mat"><h2>🏷 ${ns.length} máquina(s) prontas/enviadas sem nº de série</h2><ul class="list">${ns.map((m) => `<li><a href="#/maquina/${m.id}"><b>${esc(m.number)}</b> ${modelBadge(m.model)} ${esc(clientName(m.client))}</a> — ${esc(stepOf(m))} ${can("maq.editar") ? `<button class="btn sm primary" onclick="A.askSerial('${m.id}')">Informar</button>` : ""}</li>`).join("")}</ul></div>` : ""; })()}
      ${mine}${myAgenda()}
      <div class="card"><h2><a href="#/processo">Andamento por etapa ➜</a></h2>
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
  let mFilter = { q: "", model: "", step: "", late: false, done: true, view: "pastas", pasta: "" };
  const pastaOf = (modelId) => { const md = DB.get("models", modelId); return (md && (md.category || md.name)) || "Sem modelo"; };
  function machineTiles(list) {
    if (!list.length) return `<p class="muted">Nenhuma máquina aqui.</p>`;
    return `<div class="mtiles">${list.map((m) => { const md = DB.get("models", m.model) || {};
      return `<a class="mtile" href="#/maquina/${m.id}" style="border-top-color:${esc(md.color || "#64748b")}">
        <div class="mt-n">${esc(m.number)}</div>
        <div class="mt-s">${m.serial ? "Série <b>" + esc(m.serial) + "</b>" : '<span class="muted">sem nº de série</span>'}</div>
        <div class="mt-m">${esc(md.name || "")}</div>
        <div class="mt-c">${esc(clientName(m.client) || "— estoque —")}</div>
        <div>${m.cancelled ? badge("Cancelada", "mute") : stepBadge(m)}</div></a>`; }).join("")}</div>`;
  }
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
      if (mFilter.view === "lista") { $("#mlist").innerHTML = machineTable(list, ["number", "model", "client", "serial", "dueDate", "structDue", "elecDue", "installDate", "step"]) + `<p class="muted small">${list.length} máquina(s)</p>`; return; }
      const groups = {}; list.forEach((m) => (groups[pastaOf(m.model)] = groups[pastaOf(m.model)] || []).push(m));
      DB.all("models").filter((x) => x.active !== false).forEach((x) => (groups[pastaOf(x.id)] = groups[pastaOf(x.id)] || []));
      const names = Object.keys(groups).sort((a, b) => a.localeCompare(b));
      if (mFilter.pasta && groups[mFilter.pasta]) {
        const l = groups[mFilter.pasta].sort((a, b) => a.number.localeCompare(b.number));
        $("#mlist").innerHTML = `<div class="row-actions"><button class="btn sm" onclick="A.mf('pasta','')">← Todas as pastas</button> <b>📁 ${esc(mFilter.pasta)}</b> <span class="muted small">${l.length} máquina(s) · clique no quadrado para abrir tudo da máquina</span></div>` + machineTiles(l);
        return;
      }
      $("#mlist").innerHTML = `<div class="mfolders">${names.map((n) => `<button class="mfolder" onclick="A.mf('pasta',${esc(JSON.stringify(n))})"><span class="mf-i">📁</span><b>${esc(n)}</b><span class="muted small">${groups[n].length} máquina(s)</span></button>`).join("")}</div>`;
    };
    el.innerHTML = `
      <div class="page-head"><h1>Máquinas</h1>${can("maq.criar") ? `<button class="btn primary" onclick="A.newMachine()">+ Nova máquina</button>` : ""}</div>
      <div class="card filters">
        <input placeholder="Buscar nº, série, cliente…" value="${esc(mFilter.q)}" oninput="A.mf('q',this.value)">
        <select onchange="A.mf('model',this.value)">${opt("", "Todos os modelos", mFilter.model)}${DB.all("models").map((m) => opt(m.id, m.name, mFilter.model)).join("")}</select>
        <select onchange="A.mf('step',this.value)">${opt("", "Todas as etapas", mFilter.step)}${STEPS.concat("Cancelada").map((s) => opt(s, s, mFilter.step)).join("")}</select>
        <label class="row-check"><input type="checkbox" ${mFilter.late ? "checked" : ""} onchange="A.mf('late',this.checked)"> Só atrasadas</label>
        <label class="row-check"><input type="checkbox" ${mFilter.done ? "checked" : ""} onchange="A.mf('done',this.checked)"> Mostrar instaladas/canceladas</label>
        <span class="seg"><button class="btn sm ${mFilter.view !== "lista" ? "primary" : ""}" onclick="A.mv('pastas')">📁 Pastas</button><button class="btn sm ${mFilter.view === "lista" ? "primary" : ""}" onclick="A.mv('lista')">☰ Lista</button></span>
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
          ${f("structDue", "Estrutura — prazo (Promaquins)", "date", "maq.datas")}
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
    const nPh = DB.all("photos").filter((x) => x.machine === m.id).length;
    const tabs = [["dados", "Dados e prazos"], ["material", "Lista de material"], ["checklists", "Checklists"], ["fotos", `Fotos (${nPh})`], ["docs", `Documentos (${docsForMachine(m).length})`], ["manut", `Manutenções (${DB.all("maint").filter((x) => x.machine === m.id).length})`], ["historico", "Histórico"]];
    const step = stepOf(m), si = STEPS.indexOf(step);
    let body = "";
    if (mTab === "dados") body = machineForm(m);
    if (mTab === "material") body = machineMaterial(m);
    if (mTab === "checklists") body = machineChecklists(m);
    if (mTab === "fotos") body = machinePhotos(m);
    if (mTab === "docs") body = `<div class="row-actions"><span class="muted small">Documentos desta máquina, do cliente ${esc(clientName(m.client))} e os padrão do modelo ${esc(modelName(m.model))}.</span><span class="grow"></span>
        ${can("docs") ? `<button class="btn" onclick="A.linkDoc('machine','${m.id}')">Vincular documento existente</button><button class="btn primary" onclick="A.editDoc('',{machines:['${m.id}'],clients:${m.client ? `['${m.client}']` : "[]"},model:'${m.model}'})">+ Enviar documento</button>` : ""}</div>` + dlBar("machine", m.id, docsForMachine(m)) + docTable(docsForMachine(m), { machine: m.id });
    if (mTab === "manut") body = `<div class="row-actions"><span class="grow"></span>${can("manut") ? `<button class="btn primary" onclick="A.editMaint('','${m.id}')">+ Nova manutenção</button>` : ""}</div>` + maintTable(DB.all("maint").filter((x) => x.machine === m.id), false);
    if (mTab === "historico") {
      const logs = DB.all("log").filter((l) => l.ref === m.id).sort((a, b) => b.at.localeCompare(a.at));
      body = logs.length ? `<ul class="list">${logs.map((l) => `<li><b>${fmtDT(l.at)}</b> · ${esc(l.user)} — ${esc(l.text)}</li>`).join("")}</ul>` : `<p class="muted">Sem registros.</p>`;
    }
    el.innerHTML = `
      <div class="page-head"><div><a href="#/maquinas" class="muted">← Máquinas</a><h1>${esc(m.number)} ${modelBadge(m.model)} ${stepBadge(m)}</h1>
        <div class="muted">${clientCode(m.client) ? `<b>${esc(clientCode(m.client))}</b> · ` : ""}${esc(clientName(m.client))}${m.serial ? " · Série " + esc(m.serial) : ""}</div></div>
        <div><a class="btn" href="#/relatorio/${m.id}">📄 Relatório da máquina</a> <button class="btn" onclick="A.zipDocs('machine','${m.id}','all')">⬇ Baixar tudo (ZIP)</button> <a class="btn" href="#/etiqueta/${m.id}">🖨 Etiqueta / romaneio</a></div></div>
      ${needSerial(m) ? `<div class="alert">⚠️ Falta o <b>número de série</b> desta máquina. ${can("maq.editar") ? `<button class="btn sm primary" onclick="A.askSerial('${m.id}')">Informar nº de série</button>` : "Avise o Victor."}</div>` : ""}
      ${lateFlags(m).length ? `<div class="alert">${lateFlags(m).map(esc).join(" · ")}</div>` : ""}
      ${processBox(m)}
      <div class="tabs">${tabs.map(([k, l]) => `<button class="${mTab === k ? "on" : ""}" onclick="A.mtab('${k}')">${l}</button>`).join("")}</div>
      <div class="card">${body}</div>`;
    hydratePhotos();
  }

  // Caixa "onde está a máquina" + linha do tempo das fases
  function processBox(m) {
    const pi = phaseInfo(m);
    if (m.cancelled) return `<div class="alert">Máquina cancelada</div>`;
    const canAdv = pi.ph.perm && can(pi.ph.perm) && pi.step !== "Instalada";
    const tl = PHASES.map((ph, i) => {
      const cls = i < pi.si ? "done" : i === pi.si ? "cur" : "";
      const arr = ph.ck ? checksFor(m, ph.ck) : [], ok = arr.filter((c) => c.ok).length;
      let sub = "";
      if (i < pi.si) sub = ph.done && m[ph.done] ? "✔ " + fmtD(m[ph.done]) : "✔";
      else if (i === pi.si) sub = arr.length ? `${ok}/${arr.length} itens` : "agora";
      else sub = ph.due && m[ph.due] ? "prev. " + fmtD(m[ph.due]) : "";
      return `<div class="${cls}" title="${esc(ph.who ? "Responsável: " + ph.who : "")}"><b>${ph.step}</b><small>${sub}</small>${i === pi.si && arr.length ? `<span class="bar"><i style="width:${Math.round(pi.frac * 100)}%"></i></span>` : ""}</div>`;
    }).join("");
    return `<div class="card proc">
      <div class="proc-now">
        <div><div class="muted small">FASE ATUAL</div><div class="proc-step">${esc(pi.step)}</div>
          ${pi.ph.who ? `<div class="small">Responsável: <b>${esc(pi.ph.who)}</b>${pi.startD && pi.step !== "Aguardando início" ? ` · nesta fase há <b>${pi.days}</b> dia(s)` : ""}</div>` : ""}</div>
        <div>${pi.arr.length ? `<div class="muted small">CHECKLIST DA FASE</div><div><span class="prog big"><i style="width:${Math.round(pi.frac * 100)}%"></i></span> <b>${pi.ok}/${pi.arr.length}</b></div>${pi.nextItem ? `<div class="small">Próximo: <b>${esc(pi.nextItem)}</b></div>` : `<div class="small ok-t">Checklist completo</div>`}` : ""}</div>
        <div>${pi.dueD ? `<div class="muted small">PRAZO DA FASE</div><div><b>${fmtD(pi.dueD)}</b> ${dueText(pi)}</div>` : ""}${m.dueDate && pi.step !== "Instalada" ? `<div class="small">Prazo do cliente: <b>${fmtD(m.dueDate)}</b></div>` : ""}</div>
        <div class="proc-pct"><div class="muted small">ANDAMENTO GERAL</div><div class="pct">${pi.pct}%</div>
          ${canAdv ? `<button class="btn primary sm" onclick="A.advance('${m.id}')">${esc(pi.ph.next)} ➜</button>` : ""}</div>
      </div>
      <div class="timeline">${tl}</div>
    </div>`;
  }

  function machineMaterial(m) {
    const bom = DB.all("bom").filter((b) => b.model === m.model).filter((b) => !setorF || ((DB.get("items", b.item) || {}).setor || "") === setorF);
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
        <button class="btn" onclick="A.exportMachineBom('${m.id}')">📊 Gerar planilha</button>
        <button class="btn" onclick="window.print()">Imprimir</button>
      </div>
      ${setorChips()}
      <p class="muted small">Lista do modelo ${esc(modelName(m.model))}. "Baixar material" desconta do estoque (primeiro do Granifer Cnc, depois da Promaquins) e tira a máquina do cálculo de compras.</p>
      <div class="tbl-wrap"><table><thead><tr><th>ID</th><th>Item</th><th>Setor</th><th class="r">Qtd/máq.</th><th>UN</th><th class="r">Tenho (Granifer + Promaquins)</th><th>Situação</th></tr></thead>
      <tbody>${rows.map((r) => `<tr><td>${esc(r.b.item)}</td><td>${esc(r.it.desc)}</td><td>${esc(r.it.setor || "")}</td><td class="r">${r.b.qty}</td><td>${esc(r.it.unit)}</td><td class="r">${r.have}</td><td>${m.materialOut ? badge("baixado", "mute") : r.ok ? badge("TEM", "ok") : badge("FALTA " + (num(r.b.qty) - r.have), "bad")}</td></tr>`).join("")}</tbody></table></div>`;
  }

  function kitList(m) {
    return DB.all("bom").filter((b) => b.model === m.model && num(b.qty)).map((b) => ({ b, it: DB.get("items", b.item) })).filter((x) => x.it && KITSET.includes(x.it.setor)).sort((a, b) => a.it.setor.localeCompare(b.it.setor) || a.it.desc.localeCompare(b.it.desc));
  }
  function kitCard(m) {
    const ks = kitList(m), kit = m.kit || {}, edit = can("ck.expedicao") || can("ck.estrutura");
    const ok = ks.filter((x) => (kit[x.it.id] || {}).ok).length;
    const grp = (set, title) => { const l = ks.filter((x) => x.it.setor === set); return l.length ? `<h3>${title}</h3><ul>${l.map(({ b, it }) => { const k = kit[it.id] || {}; return `<li class="${k.ok ? "ok" : ""}"><label><input type="checkbox" ${k.ok ? "checked" : ""} ${edit ? "" : "disabled"} onchange="A.kitCheck('${m.id}','${esc(it.id)}',this.checked)"> <b>${b.qty} ${esc(it.unit || "UN")}</b> — ${esc(it.desc)}</label><small class="muted">${k.ok ? esc(k.by || "") + " " + fmtDT(k.at) : ""}</small></li>`; }).join("")}</ul>` : ""; };
    return `<details class="ck" ${ok < ks.length && edit ? "open" : ""}>
      <summary><b>Peças a mais e insumos que vão com a máquina</b> <span class="muted">(Rafael · Promaquins)</span> <span class="grow"></span> <span class="ckp">${ks.length ? `${ok}/${ks.length}` : ""}</span></summary>
      ${ks.length ? grp("PEÇAS A MAIS", "🔧 Peças a mais (chaves, suportes…)") + grp("INSUMOS", "🧴 Insumos") : `<p class="muted small">Nada cadastrado ainda. Em <a href="#/modelo/${m.model}">Modelos → ${esc(modelName(m.model))}</a>, clique em “Peças a mais” ou “Insumos” e adicione os itens.</p>`}
    </details>`;
  }
  function machineChecklists(m) {
    return kitCard(m) + STAGES.map((s) => {
      const arr = checksFor(m, s.key), ok = arr.filter((c) => c.ok).length, edit = can("ck." + s.key);
      return `<details class="ck" ${ok < arr.length && edit ? "open" : ""}>
        <summary><b>${s.label}</b> <span class="muted">(${s.who})</span> <span class="grow"></span> <span class="ckp">${ckProgress(m, s.key)}</span></summary>
        <ul>${arr.map((c, i) => `<li class="${c.ok ? "ok" : ""}"><label><input type="checkbox" ${c.ok ? "checked" : ""} ${edit ? "" : "disabled"} onchange="A.check('${m.id}','${s.key}',${i},this.checked,this)"> ${esc(c.t)}</label><small class="muted">${c.ok ? esc(c.by || "") + " " + fmtDT(c.at) : ""}</small></li>`).join("")}</ul>
        <label class="small">Observações da etapa<textarea rows="2" ${edit ? "" : "disabled"} onchange="A.checkNote('${m.id}','${s.key}',this.value)">${esc((m.checkNotes || {})[s.key] || "")}</textarea></label>
        ${photoStrip(m, s.key, edit && can("foto"))}
      </details>`;
    }).join("");
  }

  // ======================================================
  // ALERTA DE MATERIAL: máquinas da fila que não têm material
  // reparte o estoque (Granifer + Promaquins) pela ordem da fila;
  // o que faltar vê se já está a caminho (a chegar + pedidos abertos); o resto precisa comprar
  // ======================================================
  function materialAlerts() {
    const pool = {}, way = {};
    DB.all("items").forEach((i) => { pool[i.id] = Math.max(0, num(i.stock)) + Math.max(0, num(i.rafael)); way[i.id] = Math.max(0, num(i.arriving)); });
    DB.all("purchases").filter((p) => p.status === "A pedir" || p.status === "Pedido").forEach((p) => (way[p.item] = (way[p.item] || 0) + num(p.qty)));
    const out = [];
    schedule().filter((r) => !r.m.materialOut && !r.m.installDone).forEach((r) => {
      const falta = [], caminho = [];
      DB.all("bom").filter((b) => b.model === r.m.model && num(b.qty) > 0).forEach((b) => {
        let need = num(b.qty);
        const a = Math.min(need, pool[b.item] || 0); pool[b.item] = (pool[b.item] || 0) - a; need -= a;
        if (need > 0) { const w = Math.min(need, way[b.item] || 0); way[b.item] = (way[b.item] || 0) - w; need -= w; if (w > 0) caminho.push({ item: b.item, qty: w }); }
        if (need > 0) falta.push({ item: b.item, qty: need });
      });
      if (falta.length || caminho.length) out.push({ m: r.m, start: r.sStart, falta, caminho, urgent: r.sStart && daysBetween(today(), r.sStart) <= 7 });
    });
    return out;
  }
  function alertBox(full) {
    if (!can("compras")) return "";
    const al = materialAlerts().filter((a) => a.falta.length);
    if (!al.length) return "";
    const tot = {}; al.forEach((a) => a.falta.forEach((f) => (tot[f.item] = (tot[f.item] || 0) + f.qty)));
    return `<div class="card alert-mat"><div class="page-head"><h2>⚠️ ${al.length} máquina(s) para produzir sem material — comprar ${Object.keys(tot).length} item(ns)</h2>
      <div><button class="btn" onclick="location.hash='#/listacompra'">📋 Lista do que comprar</button> <button class="btn primary" onclick="A.buyMissing()">Gerar pedidos do que falta</button></div></div>
      <ul class="list">${al.map((a) => `<li><a href="#/maquina/${a.m.id}"><b>${esc(a.m.number)}</b> ${modelBadge(a.m.model)} ${esc(clientName(a.m.client))}</a>
        — começa ${a.start ? fmtD(a.start) : "—"} ${a.urgent ? badge("começa em até 7 dias", "bad") : ""} · ${badge(`faltam ${a.falta.length} itens`, "bad")}${a.caminho.length ? " " + badge(`${a.caminho.length} a caminho`, "info") : ""}
        ${full ? `<details class="small"><summary class="muted">ver os ${a.falta.length} itens que faltam</summary>${a.falta.map((f) => `${esc(itemDesc(f.item))} (<b>${f.qty}</b>)`).join(" · ")}</details>` : ""}</li>`).join("")}</ul>
      ${full ? "" : `<a href="#/compras" class="small">Ver detalhes em Compras ➜</a>`}</div>`;
  }

  // ======================================================
  // CONFIGURAÇÃO (dias por etapa) e FILA DE PRODUÇÃO
  // ======================================================
  const DUR_STEPS = [["estrutura", "Estrutura e mecânica (Promaquins)"], ["eletrica", "Montagem elétrica"], ["testes", "Testes"], ["envio", "Preparar envio (embalar, carregar)"]];
  const DUR_DEF = { estrutura: 10, eletrica: 7, testes: 2, envio: 2 };
  function cfg() { const c = DB.get("meta", "config") || {}; return { workdays: c.workdays !== false, days: c.days || {} }; }
  function durOf(model, k) { const d = (cfg().days[model] || {})[k]; return d === undefined || d === "" ? DUR_DEF[k] : num(d); }
  function addWork(d, n) {
    if (!cfg().workdays) return addDays(d, n);
    let x = d; let left = n;
    while (left > 0) { x = addDays(x, 1); const wd = new Date(x + "T12:00:00").getDay(); if (wd !== 0 && wd !== 6) left--; }
    return x;
  }
  const maxD = (...a) => a.filter(Boolean).sort().pop();
  function filaOrder() {
    return machines().filter((m) => !m.cancelled && !m.shipDone).sort((a, b) =>
      (a.fila ?? 1e9) - (b.fila ?? 1e9) || (a.priority === "alta" ? 0 : 1) - (b.priority === "alta" ? 0 : 1) || (a.dueDate || "9999").localeCompare(b.dueDate || "9999") || (a.orderDate || "").localeCompare(b.orderDate || ""));
  }
  function schedule() {
    const t = today(); let estC = t, eleC = t;
    return filaOrder().map((m, idx) => {
      const r = { m, pos: idx + 1 };
      if (m.structDone) { r.sEnd = m.structDone; r.sStart = m.prodStart || ""; r.sDone = true; }
      else {
        r.sStart = m.prodStart && m.prodStart <= t ? m.prodStart : maxD(estC, m.prodStart || t);
        r.sEnd = maxD(addWork(r.sStart, durOf(m.model, "estrutura")), t); estC = r.sEnd;
      }
      if (m.elecDone) { r.eEnd = m.elecDone; r.eDone = true; }
      else { r.eStart = maxD(eleC, r.sEnd); r.eEnd = addWork(r.eStart, durOf(m.model, "eletrica")); eleC = r.eEnd; }
      r.tEnd = m.testDone || addWork(r.eEnd, durOf(m.model, "testes"));
      r.ready = addWork(r.tEnd, durOf(m.model, "envio"));
      r.slack = m.dueDate ? daysBetween(r.ready, m.dueDate) : null;
      return r;
    });
  }
  const slackBadge = (sl) => sl == null ? badge("sem prazo", "mute") : sl < 0 ? badge(`atrasa ${-sl} dia(s)`, "bad") : sl <= 3 ? badge(`folga ${sl} dia(s)`, "warn") : badge(`folga ${sl} dias`, "ok");
  function vFila(el) {
    const sc = schedule(), ed = can("maq.datas");
    const raf = sc.filter((r) => !r.sDone), ele = sc.filter((r) => !r.eDone).sort((a, b) => a.eStart.localeCompare(b.eStart));
    const mv = (r) => ed ? `<button class="btn sm ghost" title="Subir" onclick="event.stopPropagation();A.filaMove('${r.m.id}',-1)">▲</button><button class="btn sm ghost" title="Descer" onclick="event.stopPropagation();A.filaMove('${r.m.id}',1)">▼</button>` : "";
    const semMat = new Set(materialAlerts().filter((a) => a.falta.length).map((a) => a.m.id));
    const mq = (m) => `<a href="#/maquina/${m.id}" onclick="event.stopPropagation()"><b>${esc(m.number)}</b></a> ${modelBadge(m.model)}${m.priority === "alta" ? " " + badge("urgente", "bad") : ""}${semMat.has(m.id) ? " " + badge("falta material", "bad") : ""}<div class="small muted">${esc(clientCode(m.client))} ${esc(clientName(m.client))}</div>`;
    el.innerHTML = `<div class="page-head"><div><h1>Fila de produção</h1><div class="muted small">Quem faz o quê e até quando. Calculado com os dias de cada etapa (<a href="#/config">Configuração</a>)${cfg().workdays ? ", contando só dias úteis" : ""}. A ordem segue: posição na fila → urgente → prazo do cliente.</div></div>
        ${ed && sc.length ? `<button class="btn primary" onclick="A.filaApply()">Gravar prazos previstos nas máquinas</button>` : ""}</div>
      ${!sc.length ? `<div class="card muted">Nenhuma máquina em produção. Cadastre em Máquinas ou no cadastro do cliente.</div>` : `
      <div class="card"><h2>🔩 Fila da Promaquins (Rafael) — estrutura e mecânica (${raf.length})</h2>
        ${raf.length ? `<div class="tbl-wrap"><table><thead><tr><th>#</th><th>Máquina</th><th>Começa</th><th>Termina (previsto)</th><th>Prazo estrutura gravado</th><th>Checklist</th><th></th></tr></thead><tbody>${raf.map((r, i) => `<tr onclick="location.hash='#/maquina/${r.m.id}'"><td><b>${i + 1}º</b></td><td>${mq(r.m)}</td><td>${fmtD(r.sStart)}${r.m.prodStart && r.m.prodStart <= today() ? " " + badge("fazendo", "info") : ""}</td><td><b>${fmtD(r.sEnd)}</b></td><td>${r.m.structDue ? fmtD(r.m.structDue) + (r.m.structDue < r.sEnd ? " " + badge("não dá tempo", "bad") : "") : `<span class="muted">—</span>`}</td><td>${ckProgress(r.m, "estrutura")}</td><td class="nowrap">${mv(r)}</td></tr>`).join("")}</tbody></table></div>` : `<p class="muted">Nada na fila do Rafael.</p>`}</div>
      <div class="card"><h2>⚡ Fila da elétrica (${ele.length})</h2>
        ${ele.length ? `<div class="tbl-wrap"><table><thead><tr><th>#</th><th>Máquina</th><th>Estrutura pronta</th><th>Começa</th><th>Termina (previsto)</th></tr></thead><tbody>${ele.map((r, i) => `<tr onclick="location.hash='#/maquina/${r.m.id}'"><td><b>${i + 1}º</b></td><td>${mq(r.m)}</td><td>${fmtD(r.sEnd)}${r.sDone ? " " + badge("pronta", "ok") : ""}</td><td>${fmtD(r.eStart)}</td><td><b>${fmtD(r.eEnd)}</b></td></tr>`).join("")}</tbody></table></div>` : `<p class="muted">Nada na fila da elétrica.</p>`}</div>
      <div class="card"><h2>📦 Previsão de entrega × prazo do cliente</h2>
        <div class="tbl-wrap"><table><thead><tr><th>#</th><th>Máquina</th><th>Estrutura</th><th>Elétrica</th><th>Testes</th><th>Pronta p/ envio</th><th>Prazo cliente</th><th>Situação</th></tr></thead><tbody>${sc.map((r) => `<tr class="${r.slack != null && r.slack < 0 ? "late" : ""}" onclick="location.hash='#/maquina/${r.m.id}'"><td>${r.pos}º</td><td>${mq(r.m)}</td><td>${fmtD(r.sEnd)}${r.sDone ? " ✔" : ""}</td><td>${fmtD(r.eEnd)}${r.eDone ? " ✔" : ""}</td><td>${fmtD(r.tEnd)}${r.m.testDone ? " ✔" : ""}</td><td><b>${fmtD(r.ready)}</b></td><td>${fmtD(r.m.dueDate) || "—"}</td><td>${slackBadge(r.slack)}</td></tr>`).join("")}</tbody></table></div></div>`}`;
  }
  // ---------------- fila de saída ----------------
  function vSaida(el) {
    const sc = schedule(), ed = can("maq.datas"), t = today();
    const semMat = new Set(materialAlerts().filter((a) => a.falta.length).map((a) => a.m.id));
    const out = machines().filter((m) => m.shipDone && !m.cancelled).sort((a, b) => b.shipDone.localeCompare(a.shipDone)).slice(0, 15);
    const late = sc.filter((r) => { const d = r.m.shipDue || r.ready; return (r.m.dueDate && d > r.m.dueDate) || (r.m.shipDue && r.m.shipDue < t); }).length;
    const row = (r, i) => {
      const m = r.m, c = DB.get("clients", m.client) || {}, saida = m.shipDue || r.ready;
      const dl = daysBetween(t, saida), atras = m.dueDate && saida > m.dueDate;
      return `<div class="sd ${atras || (m.shipDue && m.shipDue < t) ? "late" : ""}">
        <div class="sd-n">${i + 1}º${ed ? `<div class="noprint"><button class="btn sm ghost" title="Subir" onclick="A.filaMove('${m.id}',-1)">▲</button><button class="btn sm ghost" title="Descer" onclick="A.filaMove('${m.id}',1)">▼</button></div>` : ""}</div>
        <div class="sd-c"><a href="#/cliente/${esc(m.client || "")}"><b>${esc(c.code || "")} ${esc(c.name || "Sem cliente")}</b></a><div class="small muted">${esc([c.city, c.uf].filter(Boolean).join(" / "))}</div>
          <div><a href="#/maquina/${m.id}">${esc(m.number)}</a> ${modelBadge(m.model)}${m.priority === "alta" ? " " + badge("urgente", "bad") : ""}${semMat.has(m.id) ? " " + badge("falta material", "bad") : ""} <span class="small muted">· ${esc(stepOf(m))}</span></div></div>
        <div class="sd-d"><span class="small muted">Sai dia</span>${ed ? `<input type="date" value="${esc(saida)}" onchange="A.setMDate('${m.id}','shipDue',this.value)">` : `<b>${fmtD(saida)}</b>`}
          <span class="small ${m.shipDue ? "muted" : "warn-t"}">${m.shipDue ? (dl < 0 ? `passou ${-dl} dia(s)` : dl === 0 ? "hoje" : `em ${dl} dia(s)`) : "previsão da fila"}</span></div>
        <div class="sd-d"><span class="small muted">Prazo do cliente</span>${ed ? `<input type="date" value="${esc(m.dueDate || "")}" onchange="A.setMDate('${m.id}','dueDate',this.value)">` : `<b>${fmtD(m.dueDate) || "—"}</b>`}
          ${m.dueDate ? (atras ? badge(`atrasa ${daysBetween(m.dueDate, saida)} dia(s)`, "bad") : badge("no prazo", "ok")) : badge("sem prazo", "mute")}</div>
      </div>`;
    };
    A._xl = () => xlsxDownload(`fila_de_saida_${today()}`, [{ name: "Fila de saída", title: `${CFG.EMPRESA || "Granifer Cnc"} — Fila de saída · ${fmtD(t)}`,
      header: ["Ordem", "Cliente", "Nome", "Cidade/UF", "Máquina", "Modelo", "Fase", "Sai dia", "Data gravada?", "Prazo do cliente", "Situação", "Urgente", "Falta material"],
      rows: sc.map((r, i) => { const m = r.m, c = DB.get("clients", m.client) || {}, sd = m.shipDue || r.ready; return [i + 1, c.code || "", c.name || "", [c.city, c.uf].filter(Boolean).join("/"), m.number, modelName(m.model), stepOf(m), fmtD(sd), m.shipDue ? "sim" : "previsão", fmtD(m.dueDate), m.dueDate ? (sd > m.dueDate ? `atrasa ${daysBetween(m.dueDate, sd)} dia(s)` : "no prazo") : "sem prazo", m.priority === "alta" ? "sim" : "", semMat.has(m.id) ? "sim" : ""]; }) },
      { name: "Já saíram", header: ["Saiu em", "Cliente", "Nome", "Máquina", "Modelo", "Nº de série", "Prazo era"], rows: out.map((m) => [fmtD(m.shipDone), clientCode(m.client), clientName(m.client), m.number, modelName(m.model), m.serial || "", fmtD(m.dueDate)]) }]);
    el.innerHTML = `<div class="page-head"><div><h1>🚚 Fila de saída</h1><div class="muted small">Ordem em que as máquinas vão sair: de qual cliente e em que dia. ${ed ? "Use ▲▼ para mudar a ordem e ajuste as datas direto na lista." : ""}</div></div>
        <div class="noprint">${XL_BTN("A._xl()")} <button class="btn" onclick="window.print()">🖨 Imprimir</button></div></div>
      <div class="kpis small4"><div class="kpi"><b>${sc.length}</b><span>para sair</span></div><div class="kpi ${late ? "bad" : ""}"><b>${late}</b><span>atrasadas</span></div>
        <div class="kpi"><b>${sc.filter((r) => daysBetween(t, r.m.shipDue || r.ready) <= 7).length}</b><span>saem em até 7 dias</span></div><div class="kpi"><b>${machines().filter((m) => m.shipDone && m.shipDone.slice(0, 7) === t.slice(0, 7)).length}</b><span>saíram este mês</span></div></div>
      <div class="card printable"><div class="print-only"><h2>${esc(CFG.EMPRESA || "Granifer Cnc")} — Fila de saída · ${fmtD(t)}</h2></div>
        ${sc.length ? sc.map(row).join("") : `<p class="muted">Nenhuma máquina na fila. Cadastre o pedido no cliente (Clientes → + Novo cliente) ou em Máquinas.</p>`}
        <p class="small muted noprint">“Sai dia” sem data gravada mostra a previsão calculada pela <a href="#/fila">Fila de produção</a>. Mudar a ordem aqui muda também a fila de produção.</p></div>
      ${out.length ? `<div class="card"><h2>✅ Já saíram</h2><div class="tbl-wrap"><table><thead><tr><th>Saiu em</th><th>Cliente</th><th>Máquina</th><th>Nº de série</th><th>Prazo era</th></tr></thead><tbody>${out.map((m) => `<tr onclick="location.hash='#/maquina/${m.id}'"><td>${fmtD(m.shipDone)}</td><td>${esc(clientCode(m.client))} ${esc(clientName(m.client))}</td><td>${esc(m.number)} ${modelBadge(m.model)}</td><td>${esc(m.serial || "—")}</td><td>${fmtD(m.dueDate)}${m.dueDate && m.shipDone > m.dueDate ? " " + badge("saiu atrasada", "bad") : ""}</td></tr>`).join("")}</tbody></table></div></div>` : ""}`;
  }

  // ---------------- relatório da lista de compras ----------------
  function needsXlsx(rows, label) {
    const counts = {};
    if (plan.mode === "sim") Object.assign(counts, plan.sim); else machines().filter((m) => !m.cancelled && !m.materialOut && !m.installDone).forEach((m) => (counts[m.model] = (counts[m.model] || 0) + 1));
    const basis = activeModels().map((md) => `${num(counts[md.id])} ${md.name}`).join(" + ");
    xlsxDownload(`${label.toLowerCase().replace(/\s+/g, "_")}_${today()}`, { name: label, title: `${CFG.EMPRESA || "Granifer Cnc"} — ${label} · ${fmtD(today())} · ${plan.mode === "sim" ? "simulação" : "máquinas em aberto"}: ${basis}`,
      header: ["ID", "Item", "Setor", "UN", "Necessário", "Granifer Cnc", "Promaquins", "A chegar", "Pedidos abertos", "COMPRAR", "Fornecedor"],
      rows: rows.map((r) => [r.it.id, r.it.desc, r.it.setor || "", r.it.unit || "", r.need, r.here, r.raf, r.arr, r.po, r.buy, r.it.supplier || ""]),
      foot: ["", "Total a comprar", "", "", "", "", "", "", "", rows.reduce((a, r) => a + r.buy, 0), ""] });
  }
  function vRelCompras(el) {
    const sel = A._relSel, base = computeNeeds(plan.mode);
    let rows = sel && sel.length ? base.filter((r) => sel.includes(r.it.id)) : (A._relRows ? base.filter((r) => A._relRows.includes(r.it.id)) : base.filter((r) => r.buy > 0));
    const counts = {};
    if (plan.mode === "sim") Object.assign(counts, plan.sim); else machines().filter((m) => !m.cancelled && !m.materialOut && !m.installDone).forEach((m) => (counts[m.model] = (counts[m.model] || 0) + 1));
    const basis = activeModels().map((md) => `${num(counts[md.id])} ${md.name}`).join(" + ");
    const sumBuy = rows.reduce((a, r) => a + r.buy, 0);
    A._xl = () => needsXlsx(rows, "Relatorio lista de compras");
    el.innerHTML = `<div class="noprint row-actions"><a href="#/compras" class="btn">← Compras</a><span class="grow"></span>${XL_BTN("A._xl()")} <button class="btn primary" onclick="window.print()">🖨 Imprimir</button></div>
      <div class="card printable rep"><div class="rep-head"><div><h1>Relatório da lista de compras</h1>
        <div class="muted small">${esc(CFG.EMPRESA || "Granifer Cnc")} · ${fmtD(today())} · por ${esc(DB.user.name)}</div>
        <div class="small">Calculado ${plan.mode === "sim" ? "pela <b>simulação</b>" : "pelas <b>máquinas em aberto</b>"}: ${esc(basis)} · ${rows.length} item(ns)${sel && sel.length ? " marcados" : ""}${setorF ? " · setor " + esc(setorF) : ""}</div></div></div>
        <div class="tbl-wrap"><table class="rep-t"><thead><tr><th>ID</th><th>Item</th><th>Setor</th><th>UN</th><th class="r">Necessário</th><th class="r">Granifer Cnc</th><th class="r">Promaquins</th><th class="r">A chegar</th><th class="r">Pedidos abertos</th><th class="r">COMPRAR</th><th>Fornecedor</th></tr></thead>
        <tbody>${rows.map((r) => `<tr><td>${esc(r.it.id)}</td><td>${esc(r.it.desc)}</td><td>${esc(r.it.setor || "")}</td><td>${esc(r.it.unit || "")}</td><td class="r">${r.need}</td><td class="r">${r.here}</td><td class="r">${r.raf}</td><td class="r">${r.arr}</td><td class="r">${r.po}</td><td class="r"><b>${r.buy}</b></td><td>${esc(r.it.supplier || "")}</td></tr>`).join("") || `<tr><td colspan="11" class="muted">Nenhum item.</td></tr>`}</tbody>
        <tfoot><tr><td colspan="9"><b>Total a comprar (soma das quantidades)</b></td><td class="r"><b>${sumBuy}</b></td><td></td></tr></tfoot></table></div>
        <p class="small muted">COMPRAR = necessário − estoque Granifer Cnc − estoque Promaquins − a chegar − pedidos já abertos.</p>
        <div class="sign"><div>Conferido por</div><div>Aprovado por</div></div></div>`;
  }

  function vConfig(el) {
    const c = cfg(), ms = DB.all("models").filter((m) => m.active !== false);
    el.innerHTML = `<div class="page-head"><div><h1>Configuração</h1><div class="muted small">Quantos dias leva cada etapa em cada modelo. A Fila de produção usa esses números para calcular as datas.</div></div></div>
      <form class="card" onsubmit="A.saveConfig(event)"><h2>Dias por etapa</h2>
        <div class="tbl-wrap"><table><thead><tr><th>Etapa</th>${ms.map((m) => `<th class="r">${esc(m.name)}</th>`).join("")}</tr></thead><tbody>
        ${DUR_STEPS.map(([k, l]) => `<tr><td>${l}</td>${ms.map((m) => `<td class="r"><input class="num" type="number" min="0" step="1" name="d_${m.id}_${k}" value="${durOf(m.id, k)}"> dias</td>`).join("")}</tr>`).join("")}
        <tr><td><b>Total até ficar pronta</b></td>${ms.map((m) => `<td class="r"><b>${DUR_STEPS.reduce((a, [k]) => a + durOf(m.id, k), 0)} dias</b></td>`).join("")}</tr></tbody></table></div>
        <label class="row-check"><input type="checkbox" name="workdays" ${c.workdays ? "checked" : ""}> Contar só dias úteis (segunda a sexta)</label>
        <div class="row-actions"><span class="grow"></span><button class="btn primary">Salvar</button></div></form>`;
  }

  async function createMachine(o) {
    const y = new Date().getFullYear();
    const seq = await nextCounter("machine");
    const m = { id: DB.uid(), number: `GC-${y}-${String(seq).padStart(3, "0")}`, orderDate: today(), priority: "normal", checks: {}, checkNotes: {}, ...o };
    if (!m.dueDate) { const md = DB.get("models", m.model); if (md && md.leadDays) m.dueDate = addDays(m.orderDate, num(md.leadDays)); }
    STAGES.forEach((s) => { const t = DB.get("templates", m.model + "_" + s.key); m.checks[s.key] = t ? t.items.map((x) => ({ t: x, ok: false })) : []; });
    await DB.put("machines", m); await DB.log(`Máquina criada (${modelName(m.model)}) no cadastro do cliente`, m.id);
    return m;
  }
  // ---------------- número de série ----------------
  const needSerial = (m) => !m.cancelled && !m.serial && !!(m.testDone || m.shipDone || m.installDone);

  // ---------------- baixar documentos (ZIP) ----------------
  const DL_GROUPS = [["all", "Tudo"], ["manual", "Manuais"], ["projeto", "Projetos e desenhos"], ["outro", "Outros documentos"]];
  function docGroup(d) { const t = (d.type || "").toLowerCase(); return t.startsWith("manual") ? "manual" : /projeto|desenho|programa/.test(t) ? "projeto" : "outro"; }
  function dlBar(scope, id, docs) {
    const nf = (g) => docs.filter((d) => g === "all" || docGroup(d) === g).reduce((a, d) => a + (d.files || []).length, 0);
    const btns = DL_GROUPS.filter(([g]) => nf(g) > 0).map(([g, l]) => `<button class="btn sm ${g === "all" ? "primary" : ""}" onclick="A.zipDocs('${scope}','${id}','${g}')">⬇ ${l} (${nf(g)})</button>`).join(" ");
    return btns ? `<div class="row-actions dlbar"><b class="small">Baixar:</b> ${btns} <span class="muted small">Para um só, use o ⬇ na linha do documento.</span></div>` : "";
  }
  const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  function crc32(u8) { let c = 0xffffffff; for (let i = 0; i < u8.length; i++) c = CRC[(c ^ u8[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
  // ZIP simples (sem compressão) — funciona em qualquer navegador, sem biblioteca externa
  function makeZip(files) {
    const enc = new TextEncoder(), parts = [], central = []; let off = 0;
    const d = new Date(), dt = ((d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1)) & 0xffff, dd = (((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()) & 0xffff;
    const used = new Set();
    for (const f of files) {
      let name = f.name; for (let k = 2; used.has(name); k++) name = f.name.replace(/(\.[^./]+)?$/, `_${k}$1`); used.add(name);
      const nb = enc.encode(name), data = f.data, crc = crc32(data);
      const h = new DataView(new ArrayBuffer(30));
      h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, 0, true); h.setUint16(10, dt, true); h.setUint16(12, dd, true);
      h.setUint32(14, crc, true); h.setUint32(18, data.length, true); h.setUint32(22, data.length, true); h.setUint16(26, nb.length, true); h.setUint16(28, 0, true);
      parts.push(h, nb, data);
      const c = new DataView(new ArrayBuffer(46));
      c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(10, 0, true); c.setUint16(12, dt, true); c.setUint16(14, dd, true);
      c.setUint32(16, crc, true); c.setUint32(20, data.length, true); c.setUint32(24, data.length, true); c.setUint16(28, nb.length, true); c.setUint32(42, off, true);
      central.push(c, nb); off += 30 + nb.length + data.length;
    }
    const csize = central.reduce((a, x) => a + x.byteLength, 0);
    const e = new DataView(new ArrayBuffer(22));
    e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, csize, true); e.setUint32(16, off, true);
    return new Blob([...parts, ...central, e], { type: "application/zip" });
  }
  const safeName = (t) => String(t || "").replace(/[\\/:*?"<>|]+/g, "_").replace(/\s+/g, " ").trim().slice(0, 80) || "sem_nome";
  async function buildZip(docs, extra, zipName) {
    const files = []; let fail = 0, n = 0;
    const total = docs.reduce((a, d) => a + (d.files || []).length, 0) + extra.reduce((a, x) => a + (x.files || []).length, 0);
    const fetchOne = async (path) => { const b = await DB.getPhotoBlob(path); if (!b) throw new Error("x"); return new Uint8Array(await b.arrayBuffer()); };
    for (const d of docs) for (const f of d.files || []) { toast(`Juntando arquivos… ${++n}/${total}`, 60000); try { files.push({ name: `${safeName(d.type || "Documentos")}/${safeName(d.title)}${d.version ? " - " + safeName(d.version) : ""}/${safeName(f.name)}`, data: await fetchOne(f.path) }); } catch (e) { fail++; } }
    for (const x of extra) for (const f of x.files || []) { toast(`Juntando arquivos… ${++n}/${total}`, 60000); try { files.push({ name: `${x.folder}/${safeName(f.name)}`, data: await fetchOne(f.path) }); } catch (e) { fail++; } }
    if (!files.length && !extra.some((x) => x.text)) { toast(""); return alert("Nenhum arquivo para baixar."); }
    extra.filter((x) => x.text).forEach((x) => files.push({ name: x.textName, data: new TextEncoder().encode(x.text) }));
    downloadBlob(makeZip(files), zipName);
    toast(`ZIP pronto: ${files.length} arquivo(s)${fail ? ` — ${fail} não encontrado(s)` : ""}`, 5000);
  }
  function downloadBlob(blob, name) { const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000); }
  // planilha Excel (.xlsx) feita no próprio navegador
  function makeXlsx(sheets) {
    const X = (v) => String(v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    const col = (n) => { let r = ""; n++; while (n) { const m = (n - 1) % 26; r = String.fromCharCode(65 + m) + r; n = Math.floor((n - 1) / 26); } return r; };
    const enc = new TextEncoder(), files = [];
    const sheetXml = (sh) => {
      const rows = [], start = sh.title ? 2 : 0;
      if (sh.title) rows.push([{ v: sh.title, s: 3 }], []);
      rows.push(sh.header.map((h) => ({ v: h, s: 1 })));
      sh.rows.forEach((r) => rows.push(r.map((v) => ({ v }))));
      if (sh.foot) rows.push(sh.foot.map((v) => ({ v, s: 2 })));
      const widths = sh.header.map((h, c) => Math.min(60, Math.max(8, String(h).length + 2, ...sh.rows.slice(0, 300).map((r) => String(r[c] ?? "").length + 2))));
      return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="${start + 1}" topLeftCell="A${start + 2}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${widths.map((w, c) => `<col min="${c + 1}" max="${c + 1}" width="${w}" customWidth="1"/>`).join("")}</cols><sheetData>${rows.map((r, ri) => `<row r="${ri + 1}">${r.map((cell, ci) => {
        const ref = col(ci) + (ri + 1), v = cell.v, st = cell.s ? ` s="${cell.s}"` : "";
        if (v === null || v === undefined || v === "") return cell.s ? `<c r="${ref}"${st}/>` : "";
        if (typeof v === "number" && isFinite(v)) return `<c r="${ref}"${st}><v>${v}</v></c>`;
        return `<c r="${ref}"${st} t="inlineStr"><is><t xml:space="preserve">${X(v)}</t></is></c>`;
      }).join("")}</row>`).join("")}</sheetData>${sh.header.length ? `<autoFilter ref="A${start + 1}:${col(sh.header.length - 1)}${start + 1 + sh.rows.length}"/>` : ""}<pageSetup orientation="landscape" fitToWidth="1" fitToHeight="0"/></worksheet>`;
    };
    const names = sheets.map((sh, i) => (sh.name || "Planilha" + (i + 1)).replace(/[\\/?*\[\]:]/g, " ").slice(0, 31));
    files.push({ name: "[Content_Types].xml", t: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}</Types>` });
    files.push({ name: "_rels/.rels", t: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>` });
    files.push({ name: "xl/workbook.xml", t: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${names.map((n, i) => `<sheet name="${X(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>` });
    files.push({ name: "xl/_rels/workbook.xml.rels", t: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>` });
    files.push({ name: "xl/styles.xml", t: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font><font><b/><sz val="14"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF1D4ED8"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>` });
    sheets.forEach((sh, i) => files.push({ name: `xl/worksheets/sheet${i + 1}.xml`, t: sheetXml(sh) }));
    return new Blob([makeZip(files.map((f) => ({ name: f.name, data: enc.encode(f.t) })))], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  }
  function xlsxDownload(fileName, sheets) {
    downloadBlob(makeXlsx(Array.isArray(sheets) ? sheets : [sheets]), safeName(fileName).replace(/\.xlsx$/i, "") + ".xlsx");
    toast("Planilha gerada — veja nos downloads");
  }
  const XL_BTN = (fn) => `<button class="btn" onclick="${fn}">📊 Gerar planilha</button>`;

  // ---------------- relatório da máquina (atendimentos, documentos, histórico) ----------------
  function reportHTML(m) {
    const c = DB.get("clients", m.client) || {};
    const mts = DB.all("maint").filter((x) => x.machine === m.id).sort((a, b) => (a.date || "").localeCompare(b.date || ""));
    const docs = docsForMachine(m);
    const logs = DB.all("log").filter((l) => l.ref === m.id).sort((a, b) => a.at.localeCompare(b.at));
    const kit = kitList(m);
    const money = (v) => v ? "R$ " + num(v).toLocaleString("pt-BR", { minimumFractionDigits: 2 }) : "";
    const tot = { h: mts.reduce((a, x) => a + num(x.hours), 0), c: mts.reduce((a, x) => a + num(x.cost), 0) };
    const row = (l, v) => v ? `<tr><th>${l}</th><td>${v}</td></tr>` : "";
    return `<div class="rep">
      <div class="rep-head"><div><div class="lbl-co">${esc(CFG.EMPRESA || "Granifer Cnc")}</div><h1>Relatório da máquina ${esc(m.number)}</h1><div>Emitido em ${fmtD(today())} por ${esc(DB.user ? DB.user.name : "")}</div></div>
        <div class="rep-serial">Nº de série<br><b>${esc(m.serial || "—")}</b></div></div>
      <h2>Máquina e cliente</h2>
      <table class="rep-t">${row("Máquina", `<b>${esc(m.number)}</b> — ${esc(modelName(m.model))}`)}${row("Nº de série", esc(m.serial || "não informado"))}${row("Cliente", `${esc(c.code || "")} ${esc(c.name || "")}${c.doc ? " · " + esc(c.doc) : ""}`)}${row("Endereço", esc([c.address, c.city, c.uf, c.cep].filter(Boolean).join(" — ")))}${row("Contato", esc([c.contact, c.phone, c.email].filter(Boolean).join(" · ")))}${row("Nota fiscal", esc(m.invoice || ""))}${row("Etapa atual", esc(stepOf(m)))}</table>
      <h2>Datas</h2>
      <table class="rep-t">${[["orderDate", "Pedido"], ["dueDate", "Prazo de entrega ao cliente"], ["prodStart", "Início da produção"], ["structDone", "Estrutura entregue"], ["elecDone", "Elétrica entregue"], ["testDone", "Testes aprovados"], ["shipDone", "Enviada"], ["installDate", "Instalação agendada"], ["installDone", "Instalada"], ["warrantyEnd", "Fim da garantia"]].map(([k, l]) => row(l, fmtD(m[k]))).join("")}</table>
      ${kit.length ? `<h2>Peças a mais e insumos enviados</h2><ul>${kit.map(({ b, it }) => `<li>${((m.kit || {})[it.id] || {}).ok ? "☑" : "☐"} ${b.qty} ${esc(it.unit || "UN")} — ${esc(it.desc)}</li>`).join("")}</ul>` : ""}
      <h2>Atendimentos / manutenções (${mts.length})</h2>
      ${mts.length ? mts.map((x) => `<div class="rep-at"><div class="rep-at-h"><b>${esc(x.number || "")}</b> · ${fmtD(x.date)} · ${esc(x.type || "")} · ${esc(x.status || "")}${x.warranty ? " · garantia" : ""}</div>
        <table class="rep-t">${row("Técnico", esc(x.tech || ""))}${row("Pedido por", esc(x.requester || ""))}${row("Problema relatado", esc(x.problem || "").replace(/\n/g, "<br>"))}${row("Serviço realizado", esc(x.service || "").replace(/\n/g, "<br>"))}${row("Peças", esc(x.parts || "").replace(/\n/g, "<br>"))}${row("Horas", x.hours ? esc(String(x.hours)) + " h" : "")}${row("Custo", money(x.cost))}${row("Horímetro", esc(x.meter || ""))}${row("Próxima preventiva", fmtD(x.nextDate))}${row("Observações", esc(x.notes || "").replace(/\n/g, "<br>"))}${row("Anexos", (x.files || []).map((f) => esc(f.name)).join(", "))}</table></div>`).join("") + `<p><b>Total:</b> ${mts.length} atendimento(s) · ${tot.h} h · ${money(tot.c) || "R$ 0,00"}</p>` : `<p>Nenhum atendimento registrado.</p>`}
      <h2>Documentos guardados (${docs.length})</h2>
      ${docs.length ? `<table class="rep-t"><tr><th>Tipo</th><th>Documento</th><th>Versão</th><th>Arquivos</th></tr>${docs.map((d) => `<tr><td>${esc(d.type || "")}</td><td>${esc(d.title)}</td><td>${esc(d.version || "")}</td><td>${(d.files || []).map((f) => esc(f.name)).join(", ")}</td></tr>`).join("")}</table>` : `<p>Nenhum documento.</p>`}
      <h2>Histórico</h2>
      ${logs.length ? `<ul class="rep-log">${logs.map((l) => `<li>${fmtDT(l.at)} · ${esc(l.user)} — ${esc(l.text)}</li>`).join("")}</ul>` : `<p>Sem registros.</p>`}
    </div>`;
  }
  function vRelatorio(el, id) {
    const m = DB.get("machines", id); if (!m) return vPainel(el);
    el.innerHTML = `<div class="noprint row-actions"><a href="#/maquina/${m.id}" class="btn">← Voltar</a><span class="grow"></span><button class="btn" onclick="A.zipDocs('machine','${m.id}','all')">⬇ Baixar tudo (ZIP)</button> <button class="btn primary" onclick="window.print()">Imprimir / salvar PDF</button></div>
      <div class="card">${reportHTML(m)}</div>`;
  }

  // ---------------- lista do que comprar (separada por fornecedor) ----------------
  function shoppingList() {
    const q = {};
    computeNeeds("open").filter((r) => r.buy > 0).forEach((r) => (q[r.it.id] = { qty: r.buy, po: [] }));
    DB.all("purchases").filter((p) => p.status === "A pedir").forEach((p) => { const x = (q[p.item] = q[p.item] || { qty: 0, po: [] }); x.qty += num(p.qty); x.po.push(p.number); x.sup = x.sup || p.supplier; });
    const groups = {};
    Object.entries(q).forEach(([id, x]) => { const it = DB.get("items", id) || { id, desc: id }; const sup = x.sup || it.supplier || ""; (groups[sup] = groups[sup] || []).push({ it, qty: x.qty, po: x.po }); });
    return Object.entries(groups).sort((a, b) => (a[0] ? 0 : 1) - (b[0] ? 0 : 1) || a[0].localeCompare(b[0])).map(([sup, l]) => ({ sup, list: l.sort((a, b) => a.it.desc.localeCompare(b.it.desc)) }));
  }
  function listText(g) {
    return `*${CFG.EMPRESA || "Granifer Cnc"} — lista de compra${g.sup ? " · " + g.sup : ""}* (${fmtD(today())})\n` + g.list.map((x) => `• ${x.qty} ${x.it.unit || "UN"} — ${x.it.desc}${x.it.code ? " (cód. " + x.it.code + ")" : ""}`).join("\n");
  }
  function vListaCompra(el) {
    const gs = shoppingList(), n = gs.reduce((a, g) => a + g.list.length, 0);
    el.innerHTML = `<div class="noprint row-actions"><a href="#/compras" class="btn">← Compras</a><span class="grow"></span>${n ? `<button class="btn" onclick="A.copyList(-1)">Copiar tudo</button> ${XL_BTN("A._xl()")} <button class="btn primary" onclick="window.print()">Imprimir</button>` : ""}</div>
      <div class="card printable"><div class="page-head"><div><h1>📋 Lista do que comprar</h1><div class="muted small">${esc(CFG.EMPRESA || "Granifer Cnc")} · ${fmtD(today())} · ${n} item(ns) · separada por fornecedor</div></div></div>
      ${!n ? `<p class="muted">Nada para comprar agora. 👍</p>` : gs.map((g, gi) => { const sp = supByName(g.sup); return `<div class="shop-g"><div class="shop-h"><h2>${g.sup ? "🏪 " + esc(g.sup) : "⚠️ Sem fornecedor definido"}</h2><span class="noprint">${supLinks(sp)}</span><span class="grow"></span>
          <span class="noprint"><button class="btn sm" onclick="A.copyList(${gi})">Copiar</button>${sp && (sp.whatsapp || sp.phone) ? ` <a class="btn sm primary" target="_blank" rel="noopener" href="https://wa.me/${brPhone(sp.whatsapp || sp.phone)}?text=${encodeURIComponent(listText(g))}">Enviar no WhatsApp</a>` : ` <a class="btn sm" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(listText(g))}">Enviar no WhatsApp</a>`}</span></div>
          <table><thead><tr><th style="width:28px">✓</th><th>Item</th><th class="r">Qtd</th><th>UN</th><th class="noprint">Obs.</th></tr></thead><tbody>${g.list.map((x) => `<tr><td>☐</td><td><span class="iid">${esc(x.it.id)}</span> ${esc(x.it.desc)}${x.it.code ? `<div class="small muted">cód. ${esc(x.it.code)}</div>` : ""}</td><td class="r"><b>${x.qty}</b></td><td>${esc(x.it.unit || "UN")}</td><td class="noprint small">${x.po.length ? badge("pedido " + x.po.join(", ") + " a fazer", "warn") : ""}${x.it.link ? ` <a href="${esc(safeUrl(x.it.link))}" target="_blank" rel="noopener">🔗 produto</a>` : ""}</td></tr>`).join("")}</tbody></table></div>`; }).join("")}
      <p class="muted small noprint">A lista junta o que falta para as máquinas em aberto (estoque Granifer Cnc + Promaquins + a chegar já descontados) e os pedidos de compra que estão “A pedir”.</p></div>`;
    A._shop = gs;
    A._xl = () => xlsxDownload(`lista_do_que_comprar_${today()}`, { name: "Lista do que comprar", title: `${CFG.EMPRESA || "Granifer Cnc"} — Lista do que comprar · ${fmtD(today())}`, header: ["Fornecedor", "ID", "Item", "Qtd", "UN", "Pedidos"],
      rows: gs.flatMap((g) => g.list.map((x) => [g.sup || "Sem fornecedor definido", x.it.id, x.it.desc, num(x.qty), x.it.unit || "UN", (x.po || []).join(", ")])) });
  }

  // ---------------- etiqueta / romaneio ----------------
  function vEtiqueta(el, id) {
    const m = DB.get("machines", id); if (!m) return vPainel(el);
    const c = DB.get("clients", m.client) || {};
    const exp = checksFor(m, "expedicao");
    el.innerHTML = `
      <div class="noprint row-actions"><a href="#/maquina/${m.id}" class="btn">← Voltar</a><span class="grow"></span><button class="btn primary" onclick="window.print()">Imprimir</button></div>
      <div class="label-print">
        <div class="lbl-head"><div><div class="lbl-co">${esc(CFG.EMPRESA || "Granifer Cnc")}</div><div>Romaneio de envio</div></div>
          <div class="lbl-big">${esc(c.code || "SEM CLIENTE")}</div></div>
        <table class="lbl">
          <tr><th>Máquina</th><td><b>${esc(m.number)}</b> — ${esc(modelName(m.model))}</td><th>Nº série</th><td>${esc(m.serial || "")}</td></tr>
          <tr><th>Cliente</th><td colspan="3"><b>${esc(c.name || "")}</b> ${c.doc ? "· " + esc(c.doc) : ""}</td></tr>
          <tr><th>Endereço</th><td colspan="3">${esc([c.address, c.city, c.uf, c.cep].filter(Boolean).join(" — "))}</td></tr>
          <tr><th>Contato</th><td>${esc(c.contact || "")} ${esc(c.phone || "")}</td><th>NF</th><td>${esc(m.invoice || "")}</td></tr>
          <tr><th>Envio</th><td>${fmtD(m.shipDone || m.shipDue)}</td><th>Instalação</th><td>${fmtD(m.installDate)} ${esc(m.installTime || "")} ${esc(m.installer || "")}</td></tr>
        </table>
        ${kitList(m).length ? `<h3>Peças a mais e insumos</h3><ul class="lbl-ck">${kitList(m).map(({ b, it }) => `<li>${((m.kit || {})[it.id] || {}).ok ? "☑" : "☐"} ${b.qty} ${esc(it.unit || "UN")} — ${esc(it.desc)}</li>`).join("")}</ul>` : ""}
        <h3>Checklist de saída</h3>
        <ul class="lbl-ck">${exp.map((x) => `<li>${x.ok ? "☑" : "☐"} ${esc(x.t)}</li>`).join("")}</ul>
        <div class="sign"><div>Conferido por (saída)</div><div>Recebido por (cliente)</div></div>
      </div>`;
  }

  // ======================================================
  // AGENDA
  // ======================================================
  const EV = {
    prodStart: { label: "Início produção", color: "#0ea5e9", setor: "estrutura" },
    structDue: { label: "Prazo estrutura", color: "#f59e0b", done: "structDone", setor: "estrutura" },
    elecDue: { label: "Prazo elétrica", color: "#eab308", done: "elecDone", setor: "eletrica" },
    shipDue: { label: "Envio previsto", color: "#8b5cf6", done: "shipDone", setor: "envio" },
    dueDate: { label: "Prazo cliente", color: "#ef4444", done: "shipDone", setor: "envio" },
    installDate: { label: "Instalação", color: "#16a34a", done: "installDone", setor: "instalacao" },
  };
  // setores da agenda
  const AG_SET = [
    ["", "Todos"],
    ["estrutura", "🔩 Estrutura e mecânica (Promaquins)"],
    ["eletrica", "⚡ Elétrica e testes"],
    ["envio", "📦 Envio e prazos (Victor)"],
    ["instalacao", "🛠 Instalação"],
    ["manut", "🔧 Manutenção"],
  ];
  let agSet = null, agPessoa = null;
  const AP_TYPES = ["Instalação", "Visita técnica", "Manutenção", "Assistência técnica", "Treinamento", "Reunião", "Outro"];
  const AP_COLOR = { "Instalação": "#16a34a", "Visita técnica": "#0891b2", "Manutenção": "#db2777", "Assistência técnica": "#ea580c", "Treinamento": "#7c3aed", "Reunião": "#64748b", "Outro": "#475569" };
  const AP_EQUIP = ["Serra-ponte", "CNC Router Slim", "CNC Router Master", "Polidora", "Fresadora", "Ponte rolante", "Compressor", "Outro equipamento"];
  const AP_STATUS = ["Agendado", "Concluído", "Cancelado"];
  const techs = () => DB.all("users").filter((u) => u.active !== false && (u.tech || u.role === "instalador")).sort((a, b) => (a.name || "").localeCompare(b.name || ""));
  const firstName = (n) => (n || "").trim().split(/\s+/)[0].toLowerCase();
  const nameIn = (txt, u) => { const f = firstName(u.name); return !!f && f.length > 2 && (txt || "").toLowerCase().split(/[^a-zà-ú]+/).includes(f); };
  function apptEvents() {
    const out = [];
    DB.all("appts").forEach((a) => {
      if (!a.date) return;
      const end = a.endDate && a.endDate > a.date ? a.endDate : a.date; let d = a.date;
      for (let i = 0; i < 60 && d <= end; i++) {
        out.push({ date: d, label: a.type || "Compromisso", color: AP_COLOR[a.type] || "#475569", appt: a, done: a.status === "Concluído" || a.status === "Cancelado", cancel: a.status === "Cancelado", key: "appt", setor: "pessoas", person: a.person });
        d = addDays(d, 1);
      }
    });
    return out;
  }
  function personEvents(u) {
    const ev = apptEvents().filter((e) => e.person === u.id);
    events().forEach((e) => {
      if (e.key === "installDate" && nameIn(e.m.installer, u)) ev.push(e);
      else if (e.key === "maint") { const x = DB.all("maint").find((y) => y.machine === e.m.id && y.date === e.date); if (x && nameIn(x.tech, u)) ev.push(e); }
    });
    return ev;
  }
  const evHref = (e) => e.appt ? `javascript:A.editAppt('${e.appt.id}')` : `#/maquina/${e.m.id}`;
  const evWhat = (e) => e.appt ? [e.appt.equip, e.appt.machine ? (DB.get("machines", e.appt.machine) || {}).number : ""].filter(Boolean).join(" · ") : e.m.number;
  const evCli = (e) => e.appt ? (e.appt.client ? clientName(e.appt.client) : e.appt.clientName || "") : clientName(e.m.client);
  const evWho = (e) => e.appt ? ((DB.get("users", e.appt.person) || {}).name || "") : "";
  function agDefault() { const r = (DB.user || {}).role; return r === "estrutura" ? "estrutura" : r === "eletrica" ? "eletrica" : r === "instalador" ? "instalacao" : ""; }
  function events() {
    const out = [];
    machines().filter((m) => !m.cancelled).forEach((m) => Object.entries(EV).forEach(([k, e]) => {
      if (m[k]) out.push({ date: m[k], label: e.label, color: e.color, m, done: e.done ? !!m[e.done] : m[k] < today(), key: k, setor: e.setor });
    }));
    machines().filter((m) => !m.cancelled && m.testDone).forEach((m) => out.push({ date: m.testDone, label: "Testes aprovados", color: "#ca8a04", m, done: true, key: "testDone", setor: "eletrica" }));
    DB.all("maint").forEach((x) => {
      const m = DB.get("machines", x.machine); if (!m) return;
      if (x.date) out.push({ date: x.date, label: "Manutenção " + (x.type || ""), color: "#db2777", m, done: x.status === "Concluída" || x.status === "Cancelada", key: "maint", setor: "manut" });
      if (x.nextDate) out.push({ date: x.nextDate, label: "Próxima preventiva", color: "#f472b6", m, done: DB.all("maint").some((y) => y.machine === x.machine && y.date >= x.nextDate && y.id !== x.id), key: "maintNext", setor: "manut" });
    });
    return out;
  }
  let calMonth = today().slice(0, 7);
  // dias de trabalho previstos (fila de produção) de cada máquina
  function workPeriods(set) {
    const out = [], t = today();
    schedule().forEach((r) => {
      const add = (a, b, label, color) => { if (!a || !b) return; let d = a; for (let i = 0; i < 120 && d < b; i++) { const wd = new Date(d + "T12:00:00").getDay(); if (!cfg().workdays || (wd !== 0 && wd !== 6)) out.push({ date: d, label, color, m: r.m, done: d < t, key: "work", setor: set, period: true }); d = addDays(d, 1); } };
      if (set === "estrutura" && !r.sDone) add(r.sStart, r.sEnd, "Montando estrutura", "#f59e0b");
      if (set === "eletrica" && !r.eDone) add(r.eStart, r.eEnd, "Montando elétrica", "#eab308");
    });
    return out;
  }
  function vAgenda(el) {
    if (agSet === null) agSet = agDefault();
    const [y, mo] = calMonth.split("-").map(Number);
    const first = new Date(y, mo - 1, 1), start = new Date(first);
    start.setDate(1 - ((first.getDay() + 6) % 7));
    const all = events().concat(apptEvents());
    const pu = agPessoa ? DB.get("users", agPessoa) : null; if (agPessoa && !pu) agPessoa = null;
    const evs = pu ? personEvents(pu) : agSet ? all.filter((e) => e.setor === agSet || (e.appt && ({ "Instalação": "instalacao", "Manutenção": "manut", "Assistência técnica": "manut" })[e.appt.type] === agSet)).concat(workPeriods(agSet)) : all;
    const tl = techs(), canAp = can("agenda");
    const pcnt = (u) => new Set(personEvents(u).filter((e) => !e.done && e.date >= today()).map((e) => e.appt ? e.appt.id : e.key + e.m.id + e.date)).size;
    const cnt = (k) => all.filter((e) => e.setor === k && !e.done && e.date >= today()).length;
    let cells = "";
    for (let i = 0; i < 42; i++) {
      const d = new Date(start); d.setDate(start.getDate() + i);
      const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      const de = evs.filter((e) => e.date === iso);
      cells += `<div class="cal-d ${d.getMonth() !== mo - 1 ? "out" : ""} ${iso === today() ? "today" : ""}"><span class="n">${d.getDate()}</span>${de.map((e) => e.appt ? `<a href="${evHref(e)}" class="ev ${e.done ? "done" : ""}" style="border-color:${e.color}" title="${esc(e.label + " · " + evWhat(e) + " · " + evCli(e) + (evWho(e) ? " · " + evWho(e) : "") + (e.appt.time ? " · " + e.appt.time : ""))}">${e.appt.time && e.date === e.appt.date ? esc(e.appt.time) + " " : ""}${pu ? "" : esc(firstName(evWho(e)).replace(/^./, (c) => c.toUpperCase())) + " · "}${esc(e.appt.equip || e.label)}${evCli(e) ? " · " + esc(evCli(e)) : ""}</a>` : `<a href="#/maquina/${e.m.id}" class="ev ${e.done ? "done" : ""} ${e.period ? "per" : ""}" style="border-color:${e.color}${e.period ? ";background:" + e.color + "22" : ""}" title="${esc(e.label + " · " + e.m.number + " · " + clientName(e.m.client))}">${e.period ? esc(e.m.number + " · " + (clientName(e.m.client) || modelName(e.m.model))) : esc(e.label) + " · " + esc(e.m.number)}</a>`).join("")}</div>`;
    }
    const t = today();
    A._xl = () => { const seen = new Set(); const list = evs.filter((e) => !e.period && e.date >= addDays(t, -60)).sort((a, b) => a.date.localeCompare(b.date)).filter((e) => !e.appt || (!seen.has(e.appt.id) && seen.add(e.appt.id)));
      xlsxDownload(`agenda_${pu ? firstName(pu.name) : agSet || "todos"}_${today()}`, { name: "Agenda", title: `${CFG.EMPRESA || "Granifer Cnc"} — Agenda${pu ? " de " + pu.name : agSet ? " — " + AG_SET.find((x) => x[0] === agSet)[1].replace(/^\S+\s/, "") : ""} · gerada em ${fmtD(t)}`,
        header: ["Data", "Hora", "Até", "O quê", "Equipamento / máquina", "Cliente", "Responsável", "Local", "Status", "Observações"],
        rows: list.map((e) => e.appt ? [fmtD(e.appt.date), e.appt.time || "", fmtD(e.appt.endDate), e.label, evWhat(e), evCli(e), evWho(e), e.appt.place || "", e.appt.status || "", e.appt.notes || ""] : [fmtD(e.date), "", "", e.label, e.m.number + " · " + modelName(e.m.model), clientName(e.m.client), e.m.installer || "", (DB.get("clients", e.m.client) || {}).city || "", e.done ? "Concluído" : "Previsto", ""]) }); };
    const seenAp = new Set();
    const upcoming = evs.filter((e) => e.date >= t && !e.done && !e.period).sort((a, b) => a.date.localeCompare(b.date)).filter((e) => !e.appt || (!seenAp.has(e.appt.id) && seenAp.add(e.appt.id))).slice(0, 40);
    el.innerHTML = `
      <div class="page-head"><h1>Agenda${pu ? " — " + esc(pu.name) : agSet ? " — " + esc(AG_SET.find((x) => x[0] === agSet)[1].replace(/^\S+\s/, "")) : ""}</h1><div class="legend">${Object.values(EV).filter((e) => !agSet || e.setor === agSet).concat(!agSet || agSet === "manut" ? [{ label: "Manutenção", color: "#db2777" }, { label: "Próxima preventiva", color: "#f472b6" }] : []).concat(agSet === "estrutura" || agSet === "eletrica" ? [{ label: "Dias de montagem (previsto pela fila)", color: "#f59e0b55" }] : []).map((e) => `<span><i style="background:${e.color}"></i>${e.label}</span>`).join("")}</div></div>
      <div class="seg chips agtabs">${AG_SET.map(([k, l]) => `<button class="${!pu && agSet === k ? "on" : ""}" onclick="A.agSet('${k}')">${l}${k && cnt(k) ? ` <span class="navcount">${cnt(k)}</span>` : ""}</button>`).join("")}</div>
      <div class="agp"><span class="agp-l">👷 Engenheiros e técnicos:</span>${tl.map((u) => `<button class="btn ${agPessoa === u.id ? "primary" : ""}" onclick="A.agPessoa('${u.id}')">${esc(u.name)}${pcnt(u) ? ` <span class="navcount">${pcnt(u)}</span>` : ""}</button>`).join(" ") || `<span class="muted small">ninguém marcado ainda${isAdmin() ? ` — em <a href="#/usuarios">Usuários</a>, marque “Engenheiro / técnico”` : ""}</span>`}
        <span class="grow"></span>${canAp ? `<button class="btn primary" onclick="A.editAppt('','${pu ? pu.id : ""}')">+ Novo compromisso</button>` : ""}${XL_BTN("A._xl()")}${pu ? ` <button class="btn noprint" onclick="window.print()">🖨 Imprimir</button>` : ""}</div>
      <div class="card">
        <div class="cal-head"><button class="btn" onclick="A.cal(-1)">‹</button><h2>${first.toLocaleDateString("pt-BR", { month: "long", year: "numeric" })}</h2><button class="btn" onclick="A.cal(1)">›</button><button class="btn ghost" onclick="A.cal(0)">Hoje</button></div>
        <div class="cal"><div class="cal-w">Seg</div><div class="cal-w">Ter</div><div class="cal-w">Qua</div><div class="cal-w">Qui</div><div class="cal-w">Sex</div><div class="cal-w">Sáb</div><div class="cal-w">Dom</div>${cells}</div>
        <p class="muted small">${pu ? "Compromissos de " + esc(pu.name) + " (instalações, visitas, assistências) e as instalações/manutenções de máquinas em que o nome dele aparece como instalador ou técnico. Toque num compromisso para abrir. " : "As datas vêm de cada máquina (aba Dados e prazos) e dos compromissos dos engenheiros e técnicos. "}Riscado = já concluído.${agSet === "estrutura" || agSet === "eletrica" ? " As faixas claras são os dias de montagem previstos na <a href=\"#/fila\">Fila de produção</a>." : ""}</p>
      </div>
      <div class="card printable"><h2>Próximos compromissos${pu ? " de " + esc(pu.name) : ""}</h2>${upcoming.length ? `<div class="tbl-wrap"><table><thead><tr><th>Data</th><th>O quê</th><th>Equipamento / máquina</th><th>Cliente</th>${pu ? "<th>Local</th>" : "<th>Quem</th>"}<th>Faltam</th></tr></thead><tbody>${upcoming.map((e) => `<tr onclick="location.href='${evHref(e)}'"><td>${fmtD(e.date)}${e.appt && e.appt.time ? " " + esc(e.appt.time) : ""}${e.appt && e.appt.endDate > e.appt.date ? ` → ${fmtD(e.appt.endDate)}` : ""}</td><td><span class="dot" style="background:${e.color}"></span>${esc(e.label)}</td><td>${e.appt ? esc(evWhat(e)) : `${esc(e.m.number)} ${modelBadge(e.m.model)}`}</td><td>${esc(evCli(e))}</td><td>${pu ? esc(e.appt ? e.appt.place || "" : [ (DB.get("clients", e.m.client) || {}).city ].filter(Boolean).join("")) : esc(evWho(e) || (e.m && e.m.installer) || "")}</td><td>${daysBetween(t, e.date)} dias</td></tr>`).join("")}</tbody></table></div>` : `<p class="muted">Nada pendente.</p>`}</div>`;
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
    A._cmpRows = null;
    if (plan.onlyBuy) rows = rows.filter((r) => r.buy > 0);
    if (setorF) rows = rows.filter((r) => (r.it.setor || "") === setorF);
    if (plan.q) rows = rows.filter((r) => (r.it.desc + " " + r.it.id + " " + (r.it.supplier || "")).toLowerCase().includes(plan.q.toLowerCase()));
    A._cmpRows = rows.map((r) => r.it.id);
    let pos = DB.all("purchases").sort((a, b) => (b.number || "").localeCompare(a.number || ""));
    if (poFilter === "abertos") pos = pos.filter((p) => p.status === "A pedir" || p.status === "Pedido");
    else if (poFilter !== "todos") pos = pos.filter((p) => p.status === poFilter);
    const allNeeds = computeNeeds(plan.mode).filter((r) => r.buy > 0), allPO = DB.all("purchases");
    const nOpen = Object.values(counts).reduce((a, b) => a + b, 0);
    const kp = { comprar: allNeeds.length, apedir: allPO.filter((p) => p.status === "A pedir").length, caminho: allPO.filter((p) => p.status === "Pedido").length, atras: allPO.filter((p) => p.status === "Pedido" && p.eta && p.eta < today()).length };
    el.innerHTML = `
      <div class="page-head"><h1>Lista de compras</h1><div><button class="btn primary" onclick="location.hash='#/listacompra'">📋 Lista do que comprar</button> <button class="btn" onclick="A.exportNeeds()">📊 Gerar planilha</button> <button class="btn" onclick="A.newPO()">+ Pedido de compra</button></div></div>
      <div class="kpis">
        <div class="kpi ${kp.comprar ? "warn" : ""}"><b>${kp.comprar}</b><span>itens para comprar</span></div>
        <a class="kpi ${kp.apedir ? "warn" : ""}" href="javascript:A.poF('A pedir')"><b>${kp.apedir}</b><span>pedidos a fazer</span></a>
        <a class="kpi" href="javascript:A.poF('Pedido')"><b>${kp.caminho}</b><span>pedidos a caminho</span></a>
        <a class="kpi ${kp.atras ? "bad" : ""}" href="javascript:A.poF('Pedido')"><b>${kp.atras}</b><span>pedidos atrasados</span></a>
      </div>
      ${alertBox(true)}
      ${plan.mode === "open" && !nOpen ? `<div class="hint">Nenhuma máquina em aberto, então a lista sai vazia. Cadastre as máquinas (em <a href="#/clientes">Clientes → + Novo cliente</a>, com o pedido, ou em <a href="#/maquinas">Máquinas</a>) ou marque <b>Simular quantidade</b> para ver o que comprar para X máquinas.</div>` : ""}
      <div class="card">
        <div class="plan">
          <label class="row-check"><input type="radio" name="pm" ${plan.mode === "open" ? "checked" : ""} onchange="A.plan('mode','open')"> Calcular pelas <b>máquinas cadastradas em aberto</b> (${activeModels().map((md) => `${counts[md.id] || 0} ${esc(md.name)}`).join(" + ") || "0"})</label>
          <label class="row-check"><input type="radio" name="pm" ${plan.mode === "sim" ? "checked" : ""} onchange="A.plan('mode','sim')"> Simular quantidade:</label>
          ${activeModels().map((md) => `<label class="inline-num">${esc(md.name)} <input type="number" min="0" value="${num(plan.sim[md.id])}" onchange="A.planSim('${md.id}',this.value)" ${plan.mode === "sim" ? "" : "disabled"}></label>`).join("")}
        </div>
        <p class="muted small">COMPRAR = necessário − estoque Granifer Cnc − estoque Promaquins − a chegar − pedidos já abertos. Itens abaixo do estoque mínimo também aparecem.</p>
        ${setorChips()}
        <div class="filters"><input placeholder="Buscar item ou fornecedor…" value="${esc(plan.q)}" oninput="A.plan('q',this.value,true)">
          <label class="row-check"><input type="checkbox" ${plan.onlyBuy ? "checked" : ""} onchange="A.plan('onlyBuy',this.checked)"> Só o que falta comprar</label>
          <span class="grow"></span><button class="btn" onclick="A.markAll(true)">☑ Marcar tudo</button> <button class="btn" onclick="A.markAll(false)">☐ Desmarcar</button> <button class="btn" onclick="A.printNeeds()">🖨 Imprimir relatório</button> <button class="btn primary" onclick="A.genPOs()">Gerar pedidos dos marcados</button></div>
        <div class="tbl-wrap"><table><thead><tr><th><input type="checkbox" onchange="$$('.nsel').forEach(c=>c.checked=this.checked)"></th><th>ID</th><th>Item</th><th>UN</th><th class="r">Necessário</th><th class="r">Granifer Cnc</th><th class="r">Promaquins</th><th class="r">A chegar</th><th class="r">Pedidos abertos</th><th class="r">COMPRAR</th><th>Fornecedor</th></tr></thead>
        <tbody>${rows.map((r) => `<tr class="${r.buy > 0 ? "buy" : ""}"><td>${r.buy > 0 ? `<input type="checkbox" class="nsel" value="${esc(r.it.id)}" data-q="${r.buy}">` : ""}</td><td>${esc(r.it.id)}</td><td>${esc(r.it.desc)}${r.belowMin ? " " + badge("abaixo do mínimo", "warn") : ""}</td><td>${esc(r.it.unit)}</td><td class="r">${r.need}</td><td class="r">${r.here}</td><td class="r">${r.raf}</td><td class="r">${r.arr}</td><td class="r">${r.po}</td><td class="r"><b>${r.buy}</b></td><td>${supCell(r.it.supplier)}</td></tr>`).join("") || `<tr><td colspan="11" class="muted">Nada para comprar.</td></tr>`}</tbody></table></div>
      </div>
      <div class="card">
        <div class="page-head"><h2>Pedidos de compra</h2><select style="width:auto" onchange="A.poF(this.value)">${[["abertos", "Abertos"], ["A pedir", "A pedir"], ["Pedido", "Pedido / a caminho"], ["Recebido", "Recebidos"], ["Cancelado", "Cancelados"], ["todos", "Todos"]].map(([v, l]) => opt(v, l, poFilter)).join("")}</select></div>
        <div class="tbl-wrap"><table><thead><tr><th>Nº</th><th>Item</th><th class="r">Qtd</th><th>Fornecedor</th><th>Status</th><th>Pedido em</th><th>Previsão</th><th>Recebido</th><th></th></tr></thead>
        <tbody>${pos.map((p) => `<tr class="${p.status !== "Recebido" && p.eta && p.eta < today() && p.status === "Pedido" ? "late" : ""}"><td>${esc(p.number)}</td><td>${esc(itemDesc(p.item))}</td><td class="r">${p.qty}</td><td onclick="event.stopPropagation()">${supCell(p.supplier)}</td><td>${badge(p.status, { "A pedir": "warn", Pedido: "info", Recebido: "ok", Cancelado: "mute" }[p.status])}</td><td>${fmtD(p.orderDate)}</td><td>${fmtD(p.eta)}</td><td>${fmtD(p.receivedDate)}</td>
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
      <datalist id="suppliers">${[...new Set(DB.all("suppliers").map((x) => x.name).concat(DB.all("items").map((i) => i.supplier), DB.all("purchases").map((x) => x.supplier)).filter(Boolean))].map((s) => `<option value="${esc(s)}">`).join("")}</datalist>
      <div class="row-actions">${p.id ? `<button type="button" class="btn danger" onclick="A.delPO('${p.id}')">Excluir</button>` : ""}<span class="grow"></span><button type="button" class="btn" onclick="A.close()">Cancelar</button><button class="btn primary">Salvar</button></div></form>`;
  }

  // ======================================================
  // ESTOQUE
  // ======================================================
  let sq = { q: "", setor: "", forn: "", f: "", edit: false };
  // situação de um item no estoque
  function stockState(i) {
    const tot = num(i.stock) + num(i.rafael);
    if (tot <= 0) return { k: "zero", label: "Zerado", cls: "bad" };
    if (num(i.min) && tot < num(i.min)) return { k: "baixo", label: "Abaixo do mínimo", cls: "warn" };
    return { k: "ok", label: "OK", cls: "ok" };
  }
  function vEstoque(el) {
    const editAll = can("estoque"), editRaf = can("estoque.rafael");
    if (sq.f === undefined) sq.f = "";
    const all = DB.all("items");
    const cnt = { baixo: all.filter((i) => stockState(i).k === "baixo").length, zero: all.filter((i) => stockState(i).k === "zero").length, chegar: all.filter((i) => num(i.arriving) > 0).length, rafael: all.filter((i) => num(i.rafael) > 0).length, semforn: all.filter((i) => !i.supplier).length };
    const draw = () => {
      let items = DB.all("items").sort((a, b) => a.id.localeCompare(b.id));
      const q = sq.q.toLowerCase();
      if (q) items = items.filter((i) => (i.id + " " + i.desc + " " + (i.code || "") + " " + (i.supplier || "")).toLowerCase().includes(q));
      if (sq.setor) items = items.filter((i) => i.setor === sq.setor);
      if (sq.forn) items = items.filter((i) => (sq.forn === "_sem" ? !i.supplier : i.supplier === sq.forn));
      if (sq.f === "baixo") items = items.filter((i) => stockState(i).k === "baixo");
      if (sq.f === "zero") items = items.filter((i) => stockState(i).k === "zero");
      if (sq.f === "chegar") items = items.filter((i) => num(i.arriving) > 0);
      if (sq.f === "rafael") items = items.filter((i) => num(i.rafael) > 0);
      const ed = !!sq.edit;
      const cell = (i, f, ok) => ed && ok ? `<input class="num" type="number" step="any" value="${num(i[f])}" onclick="event.stopPropagation()" onchange="A.stockSet('${esc(i.id)}','${f}',this.value)">` : `<span class="${num(i[f]) ? "" : "zerotxt"}">${num(i[f])}</span>`;
      $("#slist").innerHTML = `<div class="tbl-wrap"><table class="stock"><thead><tr><th>Item</th><th>Setor</th><th class="r">Granifer Cnc</th><th class="r">Promaquins</th><th class="r">Total</th><th class="r">A chegar</th><th class="r">Mínimo</th><th>Situação</th><th>Fornecedor</th><th></th></tr></thead>
      <tbody>${items.map((i) => { const st = stockState(i); return `<tr class="st-${st.k}" onclick="A.itemInfo('${esc(i.id)}')">
        <td class="desc"><span class="iid">${esc(i.id)}</span> ${esc(i.desc)}<div class="small muted">${esc(i.unit || "UN")}${i.code ? " · cód. " + esc(i.code) : ""}${i.link ? ` · <a href="${esc(safeUrl(i.link))}" target="_blank" rel="noopener" onclick="event.stopPropagation()">🔗 link do produto</a>` : ""}</div></td>
        <td>${setorBadge(i.setor)}</td>
        <td class="r">${cell(i, "stock", editAll)}</td><td class="r">${cell(i, "rafael", editRaf)}</td><td class="r tot">${num(i.stock) + num(i.rafael)}</td><td class="r">${cell(i, "arriving", editAll)}</td><td class="r">${cell(i, "min", editAll)}</td>
        <td>${badge(st.label, st.cls)}</td>
        <td onclick="event.stopPropagation()">${supCell(i.supplier)}</td>
        <td class="nowrap" onclick="event.stopPropagation()">${editAll || editRaf ? `<button class="btn sm" onclick="A.moveItem('${esc(i.id)}')">Movimentar</button>` : ""}${editAll ? ` <button class="btn sm ghost" onclick="A.editItem('${esc(i.id)}')">Editar</button>` : ""}</td></tr>`; }).join("") || `<tr><td colspan="10" class="muted">Nenhum item encontrado.</td></tr>`}</tbody></table></div><p class="muted small">${items.length} de ${all.length} itens</p>`;
    };
    const k = (f, n, label, cls) => `<a class="kpi ${n && cls ? cls : ""} ${sq.f === f ? "on" : ""}" href="javascript:A.sq('f','${f}',1)"><b>${n}</b><span>${label}</span></a>`;
    const sups = [...new Set(DB.all("items").map((i) => i.supplier).filter(Boolean))].sort();
    const moves = DB.all("moves").sort((a, b) => b.at.localeCompare(a.at)).slice(0, 30);
    el.innerHTML = `
      <div class="page-head"><h1>Estoque</h1><div>${editAll ? `<button class="btn" onclick="location.hash='#/fornecedores'">🏪 Fornecedores</button> <button class="btn primary" onclick="A.editItem('')">+ Novo item</button>` : ""}</div></div>
      <div class="kpis">${k("", all.length, "itens cadastrados")}${k("baixo", cnt.baixo, "abaixo do mínimo", "warn")}${k("zero", cnt.zero, "zerados", "bad")}${k("chegar", cnt.chegar, "itens a chegar")}${k("rafael", cnt.rafael, "itens no estoque da Promaquins")}</div>
      <div class="card filters"><input placeholder="🔍 Buscar por nome, código, ID…" value="${esc(sq.q)}" oninput="A.sq('q',this.value)">
        <select onchange="A.sq('setor',this.value)">${opt("", "Todos os setores", sq.setor)}${[...new Set(DB.all("items").map((i) => i.setor).filter(Boolean))].map((s) => opt(s, s.charAt(0) + s.slice(1).toLowerCase(), sq.setor)).join("")}</select>
        <select onchange="A.sq('forn',this.value)">${opt("", "Todos os fornecedores", sq.forn)}${opt("_sem", `Sem fornecedor (${cnt.semforn})`, sq.forn)}${sups.map((s) => opt(s, s, sq.forn)).join("")}</select>
        <span class="grow"></span>
        ${editAll || editRaf ? `<button class="btn ${sq.edit ? "primary" : ""}" onclick="A.sq('edit',!A._sqEdit(),1)">${sq.edit ? "✔ Terminar edição" : "✏️ Editar quantidades"}</button>` : ""}</div>
      ${sq.edit ? `<p class="hint">${editRaf && !editAll ? "Você pode mudar a coluna “Promaquins” (o seu estoque)." : "Mude os números direto na tabela. Cada alteração fica registrada nas movimentações."}</p>` : ""}
      <div class="card" id="slist"></div>
      <div class="card"><h2>Últimas movimentações</h2>${moves.length ? `<div class="tbl-wrap"><table><thead><tr><th>Quando</th><th>Quem</th><th>Item</th><th>Onde</th><th class="r">Qtd</th><th>Motivo</th></tr></thead><tbody>${moves.map((mv) => `<tr><td>${fmtDT(mv.at)}</td><td>${esc(mv.user)}</td><td>${esc(itemDesc(mv.item))}</td><td>${mv.where === "rafael" ? "Promaquins" : mv.where === "arriving" ? "A chegar" : mv.where === "min" ? "Mínimo" : "Granifer Cnc"}</td><td class="r">${mv.qty > 0 ? "+" : ""}${mv.qty}</td><td>${esc(mv.reason)}</td></tr>`).join("")}</tbody></table></div>` : `<p class="muted">Nenhuma ainda.</p>`}</div>`;
    A._drawS = draw; draw();
  }
  const setorBadge = (s) => s ? `<span class="badge ${/EL[EÉ]TRICA/.test(s) ? "info" : /ESTRUTURA/.test(s) ? "warn" : /PE[ÇC]AS/.test(s) ? "ok" : /INSUMO/.test(s) ? "pur" : "mute"}">${esc(s.charAt(0) + s.slice(1).toLowerCase())}</span>` : "";

  // ======================================================
  // FORNECEDORES
  // ======================================================
  const SUP_TYPES = ["Loja / distribuidor", "Site / loja online", "Fabricante", "Representante", "Prestador de serviço", "Outro"];
  const digits = (t) => String(t || "").replace(/\D/g, "");
  const brPhone = (t) => { const d = digits(t); return d.length >= 12 ? d : d.length >= 10 ? "55" + d : d; };
  function safeUrl(u) { u = String(u || "").trim(); if (!u) return ""; if (/^javascript:/i.test(u)) return ""; return /^https?:\/\//i.test(u) ? u : "https://" + u; }
  const supByName = (name) => name ? DB.all("suppliers").find((x) => (x.name || "").toLowerCase() === String(name).toLowerCase()) : null;
  function supLinks(sp) {
    if (!sp) return "";
    const a = [];
    if (sp.whatsapp || sp.phone) a.push(`<a class="ico" title="WhatsApp" href="https://wa.me/${brPhone(sp.whatsapp || sp.phone)}" target="_blank" rel="noopener">💬</a>`);
    if (sp.phone) a.push(`<a class="ico" title="Ligar ${esc(sp.phone)}" href="tel:+${brPhone(sp.phone)}">📞</a>`);
    if (sp.email) a.push(`<a class="ico" title="${esc(sp.email)}" href="mailto:${esc(sp.email)}">✉️</a>`);
    if (sp.site) a.push(`<a class="ico" title="Abrir site" href="${esc(safeUrl(sp.site))}" target="_blank" rel="noopener">🌐</a>`);
    return a.join("");
  }
  function supCell(name) {
    if (!name) return `<span class="muted small">—</span>`;
    const sp = supByName(name);
    return `<a href="javascript:A.supInfo('${esc(sp ? sp.id : "")}','${esc(name).replace(/'/g, "")}')">${esc(name)}</a> ${supLinks(sp)}`;
  }
  let fq = "";
  function vFornecedores(el) {
    const ed = can("estoque") || can("compras");
    const draw = () => {
      let list = DB.all("suppliers").sort((a, b) => (a.name || "").localeCompare(b.name || ""));
      if (fq) list = list.filter((x) => Object.values(x).join(" ").toLowerCase().includes(fq.toLowerCase()));
      $("#flist").innerHTML = list.length ? `<div class="supgrid">${list.map((sp) => {
        const n = DB.all("items").filter((i) => i.supplier === sp.name).length;
        return `<div class="supcard" onclick="A.supInfo('${sp.id}')"><div class="suphead"><b>${esc(sp.name)}</b>${sp.type ? badge(sp.type, sp.type.startsWith("Site") ? "info" : "mute") : ""}</div>
          ${sp.contact ? `<div class="small">👤 ${esc(sp.contact)}</div>` : ""}
          ${sp.phone ? `<div class="small">📞 ${esc(sp.phone)}</div>` : ""}${sp.whatsapp && sp.whatsapp !== sp.phone ? `<div class="small">💬 ${esc(sp.whatsapp)}</div>` : ""}
          ${sp.email ? `<div class="small">✉️ ${esc(sp.email)}</div>` : ""}
          ${sp.site ? `<div class="small ell">🌐 <a href="${esc(safeUrl(sp.site))}" target="_blank" rel="noopener" onclick="event.stopPropagation()">${esc(sp.site.replace(/^https?:\/\//, ""))}</a></div>` : ""}
          ${sp.city ? `<div class="small muted">📍 ${esc(sp.city)}</div>` : ""}
          <div class="supfoot" onclick="event.stopPropagation()"><span class="muted small">${n} ite${n === 1 ? "m" : "ns"}</span><span class="grow"></span>${supLinks(sp)}</div></div>`;
      }).join("")}</div>` : `<p class="muted">Nenhum fornecedor ${fq ? "encontrado" : "cadastrado ainda"}.</p>`;
    };
    el.innerHTML = `<div class="page-head"><div><h1>Fornecedores</h1><div class="muted small">Telefone, WhatsApp, e-mail e site de cada fornecedor. Clique para ver os itens que ele fornece.</div></div>${ed ? `<button class="btn primary" onclick="A.editSup('')">+ Novo fornecedor</button>` : ""}</div>
      <div class="card filters"><input placeholder="🔍 Buscar fornecedor…" value="${esc(fq)}" oninput="A.fq(this.value)"></div><div id="flist"></div>`;
    A._drawF = draw; draw();
  }

  // ======================================================
  // CLIENTES
  // ======================================================
  let cq = "";
  function vClientes(el) {
    const draw = () => {
      let list = DB.all("clients").sort((a, b) => (a.code || "").localeCompare(b.code || ""));
      if (cq) list = list.filter((c) => Object.values(c).join(" ").toLowerCase().includes(cq.toLowerCase()));
      $("#clist").innerHTML = `<div class="tbl-wrap"><table><thead><tr><th>Nº cliente</th><th>Nome</th><th>CNPJ/CPF</th><th>Cidade</th><th>Contato</th><th>Máquinas</th><th class="r">Docs</th><th class="r">Manut.</th></tr></thead><tbody>${list.map((c) => {
        const ms = machines().filter((m) => m.client === c.id);
        return `<tr onclick="location.hash='#/cliente/${c.id}'"><td><b>${esc(c.code)}</b></td><td>${esc(c.name)}</td><td>${esc(c.doc || "")}</td><td>${esc([c.city, c.uf].filter(Boolean).join("/"))}</td><td>${esc(c.contact || "")} ${esc(c.phone || "")}</td><td>${ms.map((m) => `<a href="#/maquina/${m.id}" onclick="event.stopPropagation()">${esc(m.number)}</a>`).join(", ")}</td><td class="r">${docsForClient(c.id).length}</td><td class="r">${DB.all("maint").filter((x) => ms.some((m) => m.id === x.machine)).length}</td></tr>`;
      }).join("") || `<tr><td colspan="8" class="muted">Nenhum cliente cadastrado.</td></tr>`}</tbody></table></div>`;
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
  // setores que o Rafael (e o Victor) podem editar na lista do modelo
  const RAFSET = ["ESTRUTURA E MECÂNICA", "PEÇAS A MAIS", "INSUMOS"];
  // o que acompanha a máquina no envio
  const KITSET = ["PEÇAS A MAIS", "INSUMOS"];
  const canBomItem = (it) => isAdmin() || (can("bom.estrutura") && RAFSET.includes(it.setor || ""));
  function vModelo(el, id) {
    const m = DB.get("models", id); if (!m) return vModelos(el);
    const ed = isAdmin();
    const edS = ed || can("bom.estrutura");
    let body = "";
    if (modTab === "bom") {
      const all = DB.all("bom").filter((b) => b.model === id).map((b) => ({ b, it: DB.get("items", b.item) || { desc: b.item, unit: "" } }));
      const bom = all.filter((x) => !setorF || (x.it.setor || "") === setorF).sort((a, b) => (a.it.setor || "").localeCompare(b.it.setor || "") || a.it.desc.localeCompare(b.it.desc));
      const inBom = new Set(all.map((x) => x.b.item));
      const addable = DB.all("items").filter((i) => !inBom.has(i.id) && (ed || RAFSET.includes(i.setor || ""))).sort((a, b) => a.desc.localeCompare(b.desc));
      const nEst = all.filter((x) => x.it.setor === "ESTRUTURA E MECÂNICA").length;
      body = `${setorChips()}
        ${edS ? `<form class="filters" onsubmit="A.addBom(event,'${id}')"><select name="item" required>${addable.length ? addable.map((i) => opt(i.id, `${i.id} · ${i.desc}`)).join("") : opt("", "— nenhum item disponível; use “Novo item” —")}</select><input type="number" step="any" name="qty" placeholder="Qtd por máquina" required style="width:140px"><button class="btn primary">Adicionar item</button>
          <span class="grow"></span>
          <button type="button" class="btn" onclick="A.newBomItem('${id}')">+ Novo item${ed ? "" : " de estrutura"}</button>
          <button type="button" class="btn" onclick="A.pasteBom('${id}')">📋 Colar lista do Excel</button>
          ${ed ? `<button type="button" class="btn" onclick="A.copyBom('${id}')">Copiar de outro modelo</button>` : ""}</form>` : ""}
        ${edS && !nEst ? `<div class="hint">Este modelo ainda não tem <b>material da estrutura</b>. Use “Colar lista do Excel” com a lista do Rafael, ou <a href="javascript:A.suggestStruct('${id}')">inserir uma lista base sugerida</a> (só os nomes, com quantidade 0 para preencher).</div>` : ""}
        <div class="row-actions"><span class="muted small">${bom.length} itens${setorF ? " de " + esc(setorF) : ""} — quantidade por máquina</span><span class="grow"></span><button class="btn" onclick="A.exportBom('${id}')">📊 Gerar planilha</button><button class="btn" onclick="window.print()">Imprimir</button></div>
        <div class="tbl-wrap"><table><thead><tr><th>ID</th><th>Item</th><th>Setor</th><th>UN</th><th class="r">Qtd/máquina</th>${edS ? "<th></th>" : ""}</tr></thead><tbody>${bom.map(({ b, it }) => { const e = canBomItem(it); return `<tr class="${!num(b.qty) ? "late" : ""}"><td>${esc(b.item)}</td><td>${esc(it.desc)}${!num(b.qty) ? " " + badge("preencher quantidade", "warn") : ""}</td><td>${esc(it.setor || "")}</td><td>${esc(it.unit)}</td><td class="r">${e ? `<input class="num" type="number" step="any" value="${b.qty}" onchange="A.bomQty('${b.id}',this.value)">` : b.qty}</td>${edS ? `<td class="nowrap">${e ? `<button class="btn sm ghost" onclick="A.editItem('${esc(it.id)}')">editar</button><button class="btn sm ghost" onclick="A.delBom('${b.id}')">remover</button>` : ""}</td>` : ""}</tr>`; }).join("")}</tbody></table></div>`;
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
      <label>Pasta (tipo de máquina)<input name="category" list="catlist" placeholder="ex.: Rebaixo, Serra-ponte" value="${esc(m.category || "")}" ${d}><datalist id="catlist">${[...new Set(DB.all("models").map((x) => x.category).filter(Boolean))].map((c) => `<option value="${esc(c)}">`).join("")}</datalist></label>
      <label>Cor<input type="color" name="color" value="${esc(m.color || "#2563eb")}" ${d}></label>
      <label>Prazo padrão de produção (dias)<input type="number" name="leadDays" value="${esc(m.leadDays || "")}" ${d}></label>
      <label class="row-check"><input type="checkbox" name="active" ${m.active !== false ? "checked" : ""} ${d}> Ativo</label></div>`;
  }

  // ======================================================
  // USUÁRIOS
  // ======================================================
  function vUsuarios(el) {
    const us = DB.all("users").filter((u) => u.role !== "pendente").sort((a, b) => a.name.localeCompare(b.name));
    const pend = DB.all("users").filter((u) => u.role === "pendente").sort((a, b) => (a.requestedAt || "").localeCompare(b.requestedAt || ""));
    el.innerHTML = `<div class="page-head"><h1>Usuários e acessos</h1><button class="btn primary" onclick="A.editUser('')">+ Novo usuário</button></div>
      ${pend.length ? `<div class="card pend"><h2>⏳ Aguardando aprovação (${pend.length})</h2><div class="tbl-wrap"><table><thead><tr><th>Nome</th><th>E-mail</th><th>Pediu em</th><th>Liberar como</th><th></th></tr></thead><tbody>${pend.map((u) => `<tr><td><b>${esc(u.name)}</b></td><td>${esc(u.login)}</td><td>${fmtDT(u.requestedAt)}</td>
        <td><select id="role_${u.id}">${Object.entries(ROLES).filter(([k]) => k !== "pendente").map(([k, r]) => opt(k, r.label, /rafael/i.test(u.name + u.login) ? "estrutura" : /victor|vitor/i.test(u.name + u.login) ? "compras" : "leitura")).join("")}</select></td>
        <td class="nowrap"><button class="btn sm primary" onclick="A.approve('${u.id}')">Aprovar</button> <button class="btn sm danger" onclick="A.delUser('${u.id}')">Recusar</button></td></tr>`).join("")}</tbody></table></div></div>` : ""}
      <div class="card"><div class="tbl-wrap"><table><thead><tr><th>Nome</th><th>${DB.mode === "supabase" ? "E-mail" : "Login"}</th><th>Perfil</th><th>Ativo</th></tr></thead><tbody>${us.map((u) => `<tr onclick="A.editUser('${u.id}')"><td>${esc(u.name)}</td><td>${esc(u.login)}</td><td>${esc((ROLES[u.role] || {}).label || u.role)}</td><td>${u.active !== false ? "sim" : "não"}</td></tr>`).join("")}</tbody></table></div></div>
      <div class="card"><h2>O que cada perfil pode fazer</h2><ul class="list">
        <li><b>Administrador</b> — tudo: modelos, listas de material, checklists, usuários, backup.</li>
        <li><b>Compras / Planejamento</b> (Victor) — lista de compras e pedidos, estoque, clientes, cadastro de máquinas, agendamento da máquina, prazos, entrega da estrutura, entrega da elétrica, envio e instalação; marca todos os checklists.</li>
        <li><b>Estrutura e mecânica</b> (Rafael · Promaquins) — vê máquinas, listas, fila e agenda; marca checklist de material, estrutura e peças a mais; informa entrega da estrutura; cuida do estoque da Promaquins; edita a lista de estrutura, mecânica e peças a mais; envia projetos.</li>
        <li><b>Montagem elétrica</b> — checklists de elétrica e testes; datas de elétrica/testes.</li>
        <li><b>Instalação</b> — checklists de saída e instalação; agenda e conclusão da instalação.</li>
        <li><b>Somente consulta</b> — vê tudo, não altera.</li></ul>
        ${DB.mode === "supabase" ? `<p class="hint">Novas pessoas se cadastram em <b>“Criar conta”</b> na tela de login e aparecem aqui em “Aguardando aprovação”. Você também pode cadastrar a pessoa aqui em <b>“+ Novo usuário”</b> com e-mail, perfil e <b>senha</b> — ela já entra direto. Para trocar a senha de alguém, clique no nome e preencha “Nova senha”.</p>` : ""}</div>`;
  }

  // ======================================================
  // BACKUP
  // ======================================================
  function vBackup(el) {
    el.innerHTML = `<div class="page-head"><h1>Backup e exportação</h1></div>
      <div class="card"><h2>Cópia de segurança</h2><p>Baixe um arquivo com todos os dados. Faça isso toda semana se estiver no modo local.</p>
        <button class="btn primary" onclick="A.exportAll(false)">Baixar backup (.json)</button>
        <button class="btn" onclick="A.exportAll(true)">Baixar backup com fotos e arquivos</button>
        <label class="btn">Restaurar backup<input type="file" accept=".json" hidden onchange="A.importAll(this.files[0])"></label></div>
      <div class="card"><h2>Exportar para Excel (CSV)</h2>
        <button class="btn" onclick="A.exportCSV('items')">Estoque</button> <button class="btn" onclick="A.exportCSV('machines')">Máquinas</button> <button class="btn" onclick="A.exportCSV('clients')">Clientes</button> <button class="btn" onclick="A.exportCSV('purchases')">Pedidos de compra</button> <button class="btn" onclick="A.exportCSV('suppliers')">Fornecedores</button> <button class="btn" onclick="A.exportCSV('bom')">Listas de material</button> <button class="btn" onclick="A.exportCSV('maint')">Manutenções</button> <button class="btn" onclick="A.exportCSV('docs')">Documentos</button></div>
      <div class="card"><h2>Modo de armazenamento</h2>
        <p>Atual: <b>${DB.mode === "supabase" ? "Compartilhado (Supabase) — todos veem os mesmos dados" : "Local — os dados ficam só neste navegador"}</b></p>
        ${DB.mode === "local" ? `<p class="muted">Para Rafael e Victor usarem do celular deles com os mesmos dados, configure o Supabase (passo a passo no README.md) e importe este backup lá.</p><button class="btn danger" onclick="A.resetLocal()">Apagar tudo e recarregar da planilha</button>` : ""}</div>`;
  }

  // ======================================================
  // PROCESSO / STATUS (quadro por fase)
  // ======================================================
  let procView = "quadro", procModel = "";
  function vProcesso(el) {
    let list = machines().filter((m) => !m.cancelled);
    if (procModel) list = list.filter((m) => m.model === procModel);
    const infos = list.map((m) => ({ m, pi: phaseInfo(m) }));
    const card = ({ m, pi }) => `<a class="pcard ${lateFlags(m).length ? "late" : ""}" href="#/maquina/${m.id}" style="border-left-color:${esc(modelColor(m.model))}">
        <div class="pc-top"><b>${esc(m.number)}</b>${modelBadge(m.model)}</div>
        <div class="small">${clientCode(m.client) ? `<b>${esc(clientCode(m.client))}</b> ` : ""}${esc(clientName(m.client))}</div>
        ${pi.arr.length ? `<div class="small"><span class="prog"><i style="width:${Math.round(pi.frac * 100)}%"></i></span> ${pi.ok}/${pi.arr.length}</div>${pi.nextItem ? `<div class="small muted">Próximo: ${esc(pi.nextItem)}</div>` : ""}` : ""}
        <div class="small">${pi.ph.who ? `👤 ${esc(pi.ph.who)} · ` : ""}${pi.step !== "Aguardando início" && pi.step !== "Instalada" ? `${pi.days} dia(s) na fase` : pi.step === "Instalada" ? "em " + fmtD(m.installDone) : m.prodStart ? "início " + fmtD(m.prodStart) : "sem data de início"}</div>
        ${pi.dueD ? `<div class="small">Prazo: ${fmtD(pi.dueD)} ${dueText(pi)}</div>` : ""}
        ${lateFlags(m).filter((f) => !f.startsWith("Estrutura") || pi.step === "Montagem estrutura").length ? `<div>${lateFlags(m).map((f) => badge(f, "bad")).join(" ")}</div>` : ""}
      </a>`;
    let body;
    if (procView === "quadro") {
      body = `<div class="kanban">${STEPS.map((s) => {
        let col = infos.filter((x) => x.pi.step === s);
        if (s === "Instalada") col = col.sort((a, b) => (b.m.installDone || "").localeCompare(a.m.installDone || "")).slice(0, 6);
        else col = col.sort((a, b) => (a.pi.dueD || "9").localeCompare(b.pi.dueD || "9"));
        const total = infos.filter((x) => x.pi.step === s).length;
        return `<div class="kcol"><div class="khead"><b>${s}</b><span>${total}</span></div>${col.map(card).join("") || `<div class="muted small kempty">—</div>`}${s === "Instalada" && total > 6 ? `<div class="muted small">+${total - 6} anteriores</div>` : ""}</div>`;
      }).join("")}</div>`;
    } else {
      const rows = infos.filter((x) => x.pi.step !== "Instalada").sort((a, b) => b.pi.si - a.pi.si || (a.pi.dueD || "9").localeCompare(b.pi.dueD || "9"));
      body = `<div class="card"><div class="tbl-wrap"><table><thead><tr><th>Máquina</th><th>Cliente</th><th>Fase atual</th><th>Checklist da fase</th><th>Próxima tarefa</th><th>Responsável</th><th class="r">Dias na fase</th><th>Prazo da fase</th><th>Andamento</th></tr></thead><tbody>
        ${rows.map(({ m, pi }) => `<tr onclick="location.hash='#/maquina/${m.id}'"><td><b>${esc(m.number)}</b> ${modelBadge(m.model)}</td><td>${esc(clientName(m.client))}</td><td>${stepBadge(m)}</td><td>${pi.arr.length ? ckProgress(m, pi.ph.ck) : "—"}</td><td>${esc(pi.nextItem)}</td><td>${esc(pi.ph.who)}</td><td class="r">${pi.step === "Aguardando início" ? "" : pi.days}</td><td>${pi.dueD ? fmtD(pi.dueD) + " " + dueText(pi) : ""}</td><td><span class="prog"><i style="width:${pi.pct}%"></i></span> ${pi.pct}%</td></tr>`).join("") || `<tr><td colspan="9" class="muted">Nenhuma máquina em andamento.</td></tr>`}
        </tbody></table></div></div>`;
    }
    el.innerHTML = `<div class="page-head"><div><h1>Processo — onde está cada máquina</h1><div class="muted small">A fase muda sozinha conforme as datas e os checklists são preenchidos.</div></div>
      <div class="filters"><select onchange="A.procF('model',this.value)">${opt("", "Todos os modelos", procModel)}${DB.all("models").map((x) => opt(x.id, x.name, procModel)).join("")}</select>
      <div class="seg"><button class="${procView === "quadro" ? "on" : ""}" onclick="A.procF('view','quadro')">Quadro</button><button class="${procView === "lista" ? "on" : ""}" onclick="A.procF('view','lista')">Lista</button></div></div></div>
      ${body}`;
  }

  // ---------------- setores (filtro) ----------------
  let setorF = "";
  function setorChips() {
    const setores = [...new Set(DB.all("items").map((i) => i.setor).filter(Boolean).concat(RAFSET))].sort();
    return `<div class="seg chips">${[["", "Todos"]].concat(setores.map((s) => [s, s.charAt(0) + s.slice(1).toLowerCase()])).map(([v, l]) => `<button class="${setorF === v ? "on" : ""}" onclick="A.setor('${esc(v)}')">${esc(l)}</button>`).join("")}</div>`;
  }
  // estrutura e mecânica são um setor só
  function normSetor(v) { v = (v || "").trim().toUpperCase(); return /^(ESTRUTURA|MEC[AÂ]NICA|ESTRUTURA E MEC[AÂ]NICA|ESTRUTURA\/MEC[AÂ]NICA)$/.test(v) ? "ESTRUTURA E MECÂNICA" : v; }
  function nextItemId(setor) {
    const pre = { "ELÉTRICA": "E", "MECÂNICA": "M", "ESTRUTURA E MECÂNICA": "S", "PNEUMÁTICA": "P", "PEÇAS A MAIS": "A", "INSUMOS": "I" }[setor] || "X";
    let n = 0;
    DB.all("items").forEach((i) => { const mm = new RegExp("^" + pre + "(\\d+)$").exec(i.id); if (mm) n = Math.max(n, +mm[1]); });
    return pre + String(n + 1).padStart(3, "0");
  }
  const STRUCT_SUGGEST = [
    "TUBO / PERFIL DA BASE (BARRA 6 M)", "CHAPA DE AÇO DO PÓRTICO", "CHAPA DAS LATERAIS DO PÓRTICO", "CHAPA DO CARRO DO EIXO Z",
    "GUIA LINEAR EIXO X", "PATINS (CARRO) GUIA EIXO X", "GUIA LINEAR EIXO Y", "PATINS (CARRO) GUIA EIXO Y", "GUIA LINEAR EIXO Z", "PATINS (CARRO) GUIA EIXO Z",
    "CREMALHEIRA EIXO X", "CREMALHEIRA EIXO Y", "PINHÃO", "FUSO DE ESFERAS EIXO Z", "CASTANHA DO FUSO Z", "MANCAL DO FUSO Z", "ACOPLAMENTO MOTOR / FUSO",
    "SUPORTE DO MOTOR / REDUTOR", "SUPORTE DO SPINDLE / MOTOR", "PÉS NIVELADORES", "PARAFUSOS, PORCAS E ARRUELAS (KIT)", "TINTA / PRIMER",
  ];

  // ---------------- fotos ----------------
  const PHOTO_STAGES = [{ key: "geral", label: "Geral" }].concat(STAGES);
  function photoStrip(m, stage, canAdd) {
    const ps = DB.all("photos").filter((x) => x.machine === m.id && x.stage === stage).sort((a, b) => a.at.localeCompare(b.at));
    if (!ps.length && !canAdd) return "";
    return `<div class="photos">${ps.map((ph) => `<button class="thumb" onclick="A.viewPhoto('${ph.id}')"><img data-photo="${esc(ph.path)}" alt=""></button>`).join("")}
      ${canAdd ? `<label class="thumb add" title="Tirar foto com a câmera">📷<span>Câmera</span><input type="file" accept="image/*" capture="environment" hidden onchange="A.addPhotos('${m.id}','${stage}',this.files)"></label><label class="thumb add" title="Escolher fotos da galeria">🖼️<span>Galeria</span><input type="file" accept="image/*" multiple hidden onchange="A.addPhotos('${m.id}','${stage}',this.files)"></label>` : ""}</div>`;
  }
  function machinePhotos(m) {
    const ps = DB.all("photos").filter((x) => x.machine === m.id);
    return `<p class="muted small">Fotos ficam guardadas por etapa. No celular, o botão 📷 abre a câmera ou a galeria. As fotos são reduzidas automaticamente para economizar espaço.</p>` +
      PHOTO_STAGES.map((s) => {
        const n = ps.filter((x) => x.stage === s.key).length;
        const ok = can("foto") && (s.key === "geral" || can("ck." + s.key));
        if (!n && !ok) return "";
        return `<div class="ph-sec"><h3>${esc(s.label)} <span class="muted">(${n})</span></h3>${photoStrip(m, s.key, ok)}</div>`;
      }).join("");
  }
  async function hydratePhotos() {
    for (const img of $$("img[data-photo]")) {
      if (img.src) continue;
      const u = await DB.photoURL(img.dataset.photo).catch(() => "");
      if (u) img.src = u; else img.alt = "foto indisponível";
    }
  }
  async function compressImage(file) {
    try {
      const img = await createImageBitmap(file, { imageOrientation: "from-image" });
      const max = 1600, sc = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement("canvas"); c.width = Math.round(img.width * sc); c.height = Math.round(img.height * sc);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      return await new Promise((r) => c.toBlob(r, "image/jpeg", 0.8));
    } catch (e) { return file; }
  }

  // ======================================================
  // DOCUMENTOS E PROJETOS
  // ======================================================
  const DOC_TYPES = ["Manual da máquina", "Projeto estrutura / mecânica (SolidWorks)", "Projeto 3D", "Projeto elétrico", "Desenho técnico", "Programa / software", "Contrato / proposta", "Nota fiscal", "Certificado / garantia", "Outro"];
  const fmtSize = (n) => (n > 1048576 ? (n / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(n / 1024)) + " KB");
  function fileIcon(name) {
    const ext = (name.split(".").pop() || "").toLowerCase();
    if (["pdf"].includes(ext)) return "📕";
    if (["jpg", "jpeg", "png", "webp", "gif", "heic"].includes(ext)) return "🖼";
    if (["step", "stp", "stl", "igs", "iges", "sldprt", "sldasm", "slddrw", "easm", "eprt", "edrw", "x_t", "dwg", "dxf", "skp", "f3d", "3mf", "obj"].includes(ext)) return "📐";
    if (["zip", "rar", "7z"].includes(ext)) return "🗜";
    if (["xls", "xlsx", "csv"].includes(ext)) return "📊";
    if (["doc", "docx", "txt"].includes(ext)) return "📄";
    return "📎";
  }
  function docsForClient(cid) {
    const ms = machines().filter((m) => m.client === cid), mids = ms.map((m) => m.id), mods = ms.map((m) => m.model);
    return DB.all("docs").filter((d) => (d.clients || []).includes(cid) || (d.machines || []).some((x) => mids.includes(x)) || (d.allModel && mods.includes(d.model)));
  }
  function docsForMachine(m) {
    return DB.all("docs").filter((d) => (d.machines || []).includes(m.id) || (m.client && (d.clients || []).includes(m.client)) || (d.allModel && d.model === m.model));
  }
  function docTable(list, ctx) {
    ctx = ctx || {};
    if (!list.length) return `<p class="muted">Nenhum documento.</p>`;
    list = list.slice().sort((a, b) => (a.type || "").localeCompare(b.type || "") || (a.title || "").localeCompare(b.title || ""));
    return `<div class="tbl-wrap"><table><thead><tr><th>Documento</th><th>Tipo</th><th>Modelo</th><th>Versão</th><th>Arquivos</th><th>Clientes / máquinas</th><th></th></tr></thead><tbody>${list.map((d) => {
      const cl = (d.clients || []).map((id) => clientCode(id) || "?").join(", ");
      const mq = (d.machines || []).map((id) => (DB.get("machines", id) || {}).number || "?").join(", ");
      const unlink = (ctx.client && (d.clients || []).includes(ctx.client)) || (ctx.machine && (d.machines || []).includes(ctx.machine));
      return `<tr onclick="A.editDoc('${d.id}')"><td><b>${esc(d.title)}</b>${d.notes ? `<br><small class="muted">${esc(d.notes.slice(0, 90))}</small>` : ""}</td><td>${badge(d.type || "", "info")}</td><td>${d.model ? modelBadge(d.model) : ""}${d.allModel ? " " + badge("padrão do modelo", "mute") : ""}</td><td>${esc(d.version || "")}</td>
        <td onclick="event.stopPropagation()">${(d.files || []).map((f) => `<a href="javascript:A.openFile('${esc(f.path)}','${esc(f.name).replace(/'/g, "")}')" class="file">${fileIcon(f.name)} ${esc(f.name)}</a>`).join("<br>") || "—"}</td>
        <td class="small">${cl ? "Clientes: " + esc(cl) : ""}${cl && mq ? "<br>" : ""}${mq ? "Máquinas: " + esc(mq) : ""}</td>
        <td class="nowrap" onclick="event.stopPropagation()">${(d.files || []).length ? `<button class="btn sm ghost" title="Baixar este documento" onclick="A.zipDoc('${d.id}')">⬇</button>` : ""}${unlink && can("docs") ? `<button class="btn sm ghost" onclick="A.unlinkDoc('${d.id}','${ctx.client ? "client" : "machine"}','${ctx.client || ctx.machine}')">desvincular</button>` : ""}</td></tr>`;
    }).join("")}</tbody></table></div>`;
  }
  let dq = { q: "", type: "", model: "", client: "" };
  function vDocumentos(el) {
    const draw = () => {
      let list = DB.all("docs");
      if (dq.type) list = list.filter((d) => d.type === dq.type);
      if (dq.model) list = list.filter((d) => d.model === dq.model);
      if (dq.client) { const ids = new Set(docsForClient(dq.client).map((d) => d.id)); list = list.filter((d) => ids.has(d.id)); }
      if (dq.q) { const q = dq.q.toLowerCase(); list = list.filter((d) => [d.title, d.notes, d.version, d.type, ...(d.files || []).map((f) => f.name), ...(d.clients || []).map((c) => clientName(c) + " " + clientCode(c))].join(" ").toLowerCase().includes(q)); }
      $("#dlist").innerHTML = docTable(list) + `<p class="muted small">${list.length} documento(s)</p>`;
    };
    el.innerHTML = `<div class="page-head"><div><h1>Documentos e projetos</h1><div class="muted small">Manuais, projetos 3D, projetos elétricos e desenhos — vinculados aos clientes e às máquinas.</div></div>${can("docs") ? `<button class="btn primary" onclick="A.editDoc('')">+ Novo documento</button>` : ""}</div>
      <div class="card filters"><input placeholder="Buscar título, arquivo, cliente…" value="${esc(dq.q)}" oninput="A.dq('q',this.value)">
        <select onchange="A.dq('type',this.value)">${opt("", "Todos os tipos", dq.type)}${DOC_TYPES.map((t) => opt(t, t, dq.type)).join("")}</select>
        <select onchange="A.dq('model',this.value)">${opt("", "Todos os modelos", dq.model)}${DB.all("models").map((m) => opt(m.id, m.name, dq.model)).join("")}</select>
        <select onchange="A.dq('client',this.value)">${opt("", "Todos os clientes", dq.client)}${DB.all("clients").sort((a, b) => (a.code || "").localeCompare(b.code || "")).map((c) => opt(c.id, c.code + " · " + c.name, dq.client)).join("")}</select></div>
      <div class="card" id="dlist"></div>`;
    A._drawD = draw; draw();
  }
  function docForm(d) {
    const ed = can("docs") ? "" : "disabled";
    const cls = DB.all("clients").sort((a, b) => (a.code || "").localeCompare(b.code || ""));
    const ms = machines();
    return `<form onsubmit="A.saveDoc(event,'${d.id || ""}')"><h2>${d.id ? "Documento" : "Novo documento"}</h2>
      <div class="fgrid"><label>Título<input name="title" value="${esc(d.title || "")}" required ${ed} placeholder="ex.: Projeto elétrico Slim rev. 3"></label>
      <label>Tipo<select name="type" ${ed}>${DOC_TYPES.map((t) => opt(t, t, d.type || (DB.user.role === "estrutura" ? DOC_TYPES[1] : "Manual da máquina"))).join("")}</select></label>
      <label>Modelo<select name="model" ${ed}>${opt("", "— nenhum —", d.model)}${DB.all("models").map((m) => opt(m.id, m.name, d.model)).join("")}</select></label>
      <label>Versão / revisão<input name="version" value="${esc(d.version || "")}" ${ed}></label></div>
      <label class="row-check"><input type="checkbox" name="allModel" ${d.allModel ? "checked" : ""} ${ed}> Documento padrão do modelo (aparece em todas as máquinas desse modelo)</label>
      <label>Observações<textarea name="notes" rows="2" ${ed}>${esc(d.notes || "")}</textarea></label>
      <fieldset><legend>Arquivos</legend>
        <div id="docfiles">${(d.files || []).map((f, i) => `<div class="frow"><a href="javascript:A.openFile('${esc(f.path)}','${esc(f.name).replace(/'/g, "")}')">${fileIcon(f.name)} ${esc(f.name)}</a> <span class="muted small">${fmtSize(f.size || 0)} · ${esc(f.by || "")} ${fmtD(f.at)}</span>${ed ? "" : ` <button type="button" class="btn sm ghost" onclick="A.delDocFile('${d.id}',${i})">excluir</button>`}</div>`).join("") || `<p class="muted small">Nenhum arquivo ainda.</p>`}</div>
        ${ed ? "" : `<label class="btn">📎 Escolher arquivos (PDF, DXF, JPG, SolidWorks, STEP, ZIP…)<input type="file" name="files" multiple hidden onchange="$('#fsel').textContent=Array.from(this.files).map(f=>f.name).join(', ')"></label> <span id="fsel" class="small muted"></span>`}
      </fieldset>
      <div class="fgrid">
        <fieldset><legend>Guardar nos clientes</legend><input placeholder="filtrar…" oninput="A.filterList(this,'cl')"><div class="checklist" id="cl">${cls.map((c) => `<label class="row-check"><input type="checkbox" name="cl" value="${c.id}" ${(d.clients || []).includes(c.id) ? "checked" : ""} ${ed}> <b>${esc(c.code)}</b> ${esc(c.name)}</label>`).join("") || `<span class="muted small">Nenhum cliente cadastrado.</span>`}</div></fieldset>
        <fieldset><legend>Máquinas específicas</legend><input placeholder="filtrar…" oninput="A.filterList(this,'mq')"><div class="checklist" id="mq">${ms.map((m) => `<label class="row-check"><input type="checkbox" name="mq" value="${m.id}" ${(d.machines || []).includes(m.id) ? "checked" : ""} ${ed}> <b>${esc(m.number)}</b> ${esc(modelName(m.model))} · ${esc(clientCode(m.client))}</label>`).join("") || `<span class="muted small">Nenhuma máquina.</span>`}</div></fieldset>
      </div>
      <div class="row-actions">${d.id && can("docs") ? `<button type="button" class="btn danger" onclick="A.delDoc('${d.id}')">Excluir documento</button>` : ""}<span class="grow"></span><button type="button" class="btn" onclick="A.close()">Fechar</button>${ed ? "" : `<button class="btn primary">Salvar</button>`}</div></form>`;
  }

  // ======================================================
  // CLIENTE (página com máquinas, documentos e manutenções)
  // ======================================================
  function vCliente(el, id) {
    const c = DB.get("clients", id); if (!c) return vClientes(el);
    const ms = machines().filter((m) => m.client === id);
    const mts = DB.all("maint").filter((x) => ms.some((m) => m.id === x.machine));
    const docs = docsForClient(id);
    el.innerHTML = `<div class="page-head"><div><a href="#/clientes" class="muted">← Clientes</a><h1><span class="badge info big">${esc(c.code)}</span> ${esc(c.name)}</h1>
        <div class="muted">${esc([c.doc, c.city && c.city + (c.uf ? "/" + c.uf : ""), c.contact, c.phone, c.email].filter(Boolean).join(" · "))}</div></div>
        <button class="btn" onclick="A.editClient('${id}')">${can("clientes") ? "Editar dados" : "Ver dados"}</button></div>
      <div class="card"><h2>Máquinas (${ms.length})</h2>${machineTable(ms, ["number", "model", "serial", "dueDate", "installDate", "step"])}
        ${ms.length ? `<div class="row-actions">${ms.map((m) => `<a class="btn sm" href="#/relatorio/${m.id}">📄 Relatório ${esc(m.number)}${m.serial ? " · série " + esc(m.serial) : ""}</a>`).join("")}</div>` : ""}</div>
      <div class="card"><div class="page-head"><h2>Documentos e projetos guardados (${docs.length})</h2>
        <div>${can("docs") ? `<button class="btn" onclick="A.linkDoc('client','${id}')">Vincular documento existente</button> <button class="btn primary" onclick="A.editDoc('',{clients:['${id}']})">+ Enviar documento</button>` : ""}</div></div>
        ${dlBar("client", id, docs)}${docTable(docs, { client: id })}</div>
      <div class="card"><div class="page-head"><h2>Manutenções (${mts.length})</h2>${can("manut") && ms.length ? `<button class="btn primary" onclick="A.editMaint('','${ms[0].id}')">+ Nova manutenção</button>` : ""}</div>${maintTable(mts, true)}</div>`;
  }

  // ======================================================
  // MANUTENÇÕES
  // ======================================================
  const MT_TYPES = ["Preventiva", "Corretiva", "Garantia", "Visita técnica", "Instalação / ajuste", "Treinamento"];
  const MT_STATUS = ["Aberta", "Agendada", "Em andamento", "Aguardando peça", "Concluída", "Cancelada"];
  const mtCls = (s) => ({ Aberta: "bad", Agendada: "info", "Em andamento": "warn", "Aguardando peça": "warn", "Concluída": "ok", Cancelada: "mute" }[s] || "");
  function maintTable(list, showMachine) {
    if (!list.length) return `<p class="muted">Nenhuma manutenção registrada.</p>`;
    list = list.slice().sort((a, b) => (b.date || "").localeCompare(a.date || ""));
    return `<div class="tbl-wrap"><table><thead><tr><th>Nº</th><th>Data</th>${showMachine ? "<th>Máquina</th><th>Cliente</th>" : ""}<th>Tipo</th><th>Status</th><th>Problema / serviço</th><th>Técnico</th><th class="r">Custo</th><th>Anexos</th></tr></thead><tbody>${list.map((x) => {
      const m = DB.get("machines", x.machine) || {};
      return `<tr onclick="A.editMaint('${x.id}')"><td>${esc(x.number || "")}</td><td>${fmtD(x.date)}</td>${showMachine ? `<td><b>${esc(m.number || "?")}</b> ${m.model ? modelBadge(m.model) : ""}</td><td>${esc(clientCode(m.client))} ${esc(clientName(m.client))}</td>` : ""}<td>${esc(x.type || "")}${x.warranty ? " " + badge("garantia", "mute") : ""}</td><td>${badge(x.status || "", mtCls(x.status))}</td>
        <td><b>${esc((x.problem || "").slice(0, 80))}</b>${x.service ? `<br><small class="muted">${esc(x.service.slice(0, 100))}</small>` : ""}</td><td>${esc(x.tech || "")}</td><td class="r">${x.cost ? "R$ " + num(x.cost).toLocaleString("pt-BR", { minimumFractionDigits: 2 }) : ""}</td><td>${(x.files || []).length ? "📎 " + x.files.length : ""}</td></tr>`;
    }).join("")}</tbody></table></div>`;
  }
  let mq2 = { q: "", status: "abertas", type: "" };
  function vManutencoes(el) {
    let list = DB.all("maint");
    if (mq2.status === "abertas") list = list.filter((x) => x.status !== "Concluída" && x.status !== "Cancelada");
    else if (mq2.status) list = list.filter((x) => x.status === mq2.status);
    if (mq2.type) list = list.filter((x) => x.type === mq2.type);
    if (mq2.q) { const q = mq2.q.toLowerCase(); list = list.filter((x) => { const m = DB.get("machines", x.machine) || {}; return [x.number, x.problem, x.service, x.parts, x.tech, m.number, m.serial, clientName(m.client), clientCode(m.client)].join(" ").toLowerCase().includes(q); }); }
    const all = DB.all("maint"), t = today();
    const next = all.filter((x) => x.nextDate && x.nextDate >= t).sort((a, b) => a.nextDate.localeCompare(b.nextDate)).slice(0, 8);
    el.innerHTML = `<div class="page-head"><div><h1>Manutenções</h1><div class="muted small">Cada manutenção fica ligada à máquina (e por ela ao cliente).</div></div>${can("manut") ? `<button class="btn primary" onclick="A.editMaint('')">+ Nova manutenção</button>` : ""}</div>
      <div class="kpis"><div class="kpi bad"><b>${all.filter((x) => x.status === "Aberta" || x.status === "Aguardando peça").length}</b><span>abertas / aguardando peça</span></div>
        <div class="kpi"><b>${all.filter((x) => x.status === "Agendada" || x.status === "Em andamento").length}</b><span>agendadas / em andamento</span></div>
        <div class="kpi"><b>${all.filter((x) => x.status === "Concluída" && (x.date || "").slice(0, 4) === t.slice(0, 4)).length}</b><span>concluídas este ano</span></div>
        <div class="kpi"><b>${next.length}</b><span>preventivas programadas</span></div></div>
      <div class="card filters"><input placeholder="Buscar máquina, cliente, problema, peça…" value="${esc(mq2.q)}" oninput="A.mq2('q',this.value,true)">
        <select onchange="A.mq2('status',this.value)">${opt("abertas", "Em aberto", mq2.status)}${opt("", "Todas", mq2.status)}${MT_STATUS.map((s) => opt(s, s, mq2.status)).join("")}</select>
        <select onchange="A.mq2('type',this.value)">${opt("", "Todos os tipos", mq2.type)}${MT_TYPES.map((s) => opt(s, s, mq2.type)).join("")}</select></div>
      <div class="card">${maintTable(list, true)}</div>
      ${next.length ? `<div class="card"><h2>Próximas preventivas</h2><ul class="list">${next.map((x) => { const m = DB.get("machines", x.machine) || {}; return `<li><a href="#/maquina/${m.id}"><b>${fmtD(x.nextDate)}</b> — ${esc(m.number || "")} · ${esc(clientName(m.client))}</a></li>`; }).join("")}</ul></div>` : ""}`;
  }
  function maintForm(x) {
    const ed = can("manut") ? "" : "disabled";
    const ms = machines().filter((m) => !m.cancelled);
    return `<form onsubmit="A.saveMaint(event,'${x.id || ""}')"><h2>${x.id ? "Manutenção " + esc(x.number || "") : "Nova manutenção"}</h2>
      <div class="fgrid">
        <label>Máquina<select name="machine" required ${ed}>${ms.map((m) => opt(m.id, `${m.number} · ${modelName(m.model)} · ${clientCode(m.client)} ${clientName(m.client)}`, x.machine)).join("")}</select></label>
        <label>Data<input type="date" name="date" value="${esc(x.date || today())}" ${ed}></label>
        <label>Tipo<select name="type" ${ed}>${MT_TYPES.map((t) => opt(t, t, x.type || "Corretiva")).join("")}</select></label>
        <label>Status<select name="status" ${ed}>${MT_STATUS.map((t) => opt(t, t, x.status || "Aberta")).join("")}</select></label>
        <label>Técnico / responsável<input name="tech" value="${esc(x.tech || "")}" ${ed}></label>
        <label>Quem pediu (cliente)<input name="requester" value="${esc(x.requester || "")}" ${ed}></label>
        <label>Horas trabalhadas<input type="number" step="0.5" name="hours" value="${esc(x.hours || "")}" ${ed}></label>
        <label>Custo (R$)<input type="number" step="0.01" name="cost" value="${esc(x.cost || "")}" ${ed}></label>
        <label>Horímetro da máquina<input name="meter" value="${esc(x.meter || "")}" ${ed}></label>
        <label>Próxima manutenção preventiva<input type="date" name="nextDate" value="${esc(x.nextDate || "")}" ${ed}></label>
      </div>
      <label class="row-check"><input type="checkbox" name="warranty" ${x.warranty ? "checked" : ""} ${ed}> Coberta pela garantia</label>
      <label>Problema relatado / motivo<textarea name="problem" rows="2" ${ed}>${esc(x.problem || "")}</textarea></label>
      <label>Diagnóstico e serviço realizado<textarea name="service" rows="3" ${ed}>${esc(x.service || "")}</textarea></label>
      <label>Peças trocadas / usadas (uma por linha)<textarea name="parts" rows="2" ${ed}>${esc(x.parts || "")}</textarea></label>
      <label>Observações adicionais<textarea name="notes" rows="2" ${ed}>${esc(x.notes || "")}</textarea></label>
      <fieldset><legend>Anexos (fotos, relatório, ordem de serviço assinada…)</legend>
        <div>${(x.files || []).map((f, i) => `<div class="frow"><a href="javascript:A.openFile('${esc(f.path)}','${esc(f.name).replace(/'/g, "")}')">${fileIcon(f.name)} ${esc(f.name)}</a> <span class="muted small">${fmtSize(f.size || 0)} · ${esc(f.by || "")} ${fmtD(f.at)}</span>${ed ? "" : ` <button type="button" class="btn sm ghost" onclick="A.delMaintFile('${x.id}',${i})">excluir</button>`}</div>`).join("") || `<p class="muted small">Nenhum anexo.</p>`}</div>
        ${ed ? "" : `<label class="btn">📎 Adicionar anexos<input type="file" name="files" multiple hidden onchange="$('#msel').textContent=Array.from(this.files).map(f=>f.name).join(', ')"></label> <span id="msel" class="small muted"></span>`}
      </fieldset>
      ${x.id ? `<p class="muted small">Registrada por ${esc(x.createdBy || "")} em ${fmtDT(x.createdAt)}${x._by ? " · última alteração: " + esc(x._by) + " " + fmtDT(x._upd) : ""}</p>` : ""}
      <div class="row-actions">${x.id && isAdmin() ? `<button type="button" class="btn danger" onclick="A.delMaint('${x.id}')">Excluir</button>` : ""}${x.machine ? `<a class="btn" href="#/maquina/${x.machine}" onclick="A.close()">Ver máquina</a>` : ""}<span class="grow"></span><button type="button" class="btn" onclick="A.close()">Fechar</button>${ed ? "" : `<button class="btn primary">Salvar</button>`}</div></form>`;
  }
  async function uploadFiles(prefix, fileList) {
    const out = [];
    for (const f of Array.from(fileList || [])) {
      // desenhos e projetos (doc/) vão no tamanho original; só anexos de manutenção são reduzidos
      const blob = !prefix.startsWith("doc/") && f.type.startsWith("image/") && f.size > 600000 ? await compressImage(f) : f;
      if (DB.mode === "supabase" && blob.size > 50 * 1048576) { alert(`O arquivo "${f.name}" tem ${fmtSize(blob.size)}. O limite é 50 MB por arquivo — compacte em ZIP ou salve em partes.`); continue; }
      const safe = f.name.replace(/[^\w.\-]+/g, "_");
      const path = `${prefix}/${DB.uid()}_${safe}`;
      await DB.putPhotoBlob(path, blob);
      out.push({ path, name: f.name, size: blob.size, type: f.type, at: new Date().toISOString(), by: DB.user.name });
    }
    return out;
  }

  // ======================================================
  // AÇÕES
  // ======================================================
  const A = (window.A = {
    close: closeModal,
    dq(k, v) { dq[k] = v; if (k === "q") A._drawD(); else route(); },
    mq2(k, v, soft) { mq2[k] = v; if (soft) { clearTimeout(A._mt); A._mt = setTimeout(() => { route(); const i = $(".filters input"); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }, 350); } else route(); },
    filterList(inp, id) { const q = inp.value.toLowerCase(); $$("#" + id + " label").forEach((l) => (l.style.display = l.textContent.toLowerCase().includes(q) ? "" : "none")); },
    async openFile(path, name) {
      const url = await DB.photoURL(path);
      if (!url) return alert("Arquivo não encontrado neste aparelho/servidor.");
      const a = document.createElement("a"); a.href = url; a.target = "_blank"; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    },
    editDoc(id, preset) { modal(docForm(id ? DB.get("docs", id) : { ...(preset || {}) })); },
    async saveDoc(e, id) {
      e.preventDefault(); const f = e.target;
      const d = id ? { ...DB.get("docs", id) } : { id: DB.uid(), files: [], createdAt: new Date().toISOString(), createdBy: DB.user.name };
      ["title", "type", "model", "version", "notes"].forEach((k) => (d[k] = f[k].value.trim()));
      d.allModel = f.allModel.checked && !!d.model;
      d.clients = $$('#modal [name="cl"]:checked').map((x) => x.value);
      d.machines = $$('#modal [name="mq"]:checked').map((x) => x.value);
      if (f.files && f.files.files.length) { toast("Enviando arquivos…"); d.files = (d.files || []).concat(await uploadFiles("doc/" + d.id, f.files.files)); }
      await DB.put("docs", d);
      for (const mid of d.machines) await DB.log(`Documento vinculado: ${d.title}`, mid);
      closeModal(); toast("Documento salvo"); route();
    },
    async delDocFile(id, i) {
      if (!confirm("Excluir este arquivo?")) return;
      const d = DB.get("docs", id); const [f] = d.files.splice(i, 1); await DB.delPhotoBlob(f.path); await DB.put("docs", d); A.editDoc(id);
    },
    async delDoc(id) {
      if (!confirm("Excluir o documento e todos os arquivos dele?")) return;
      const d = DB.get("docs", id); for (const f of d.files || []) await DB.delPhotoBlob(f.path);
      await DB.del("docs", id); closeModal(); route();
    },
    linkDoc(kind, target) {
      const cur = new Set((kind === "client" ? docsForClient(target) : docsForMachine(DB.get("machines", target))).map((d) => d.id));
      const list = DB.all("docs").filter((d) => !cur.has(d.id)).sort((a, b) => (a.type || "").localeCompare(b.type || "") || a.title.localeCompare(b.title));
      modal(`<form onsubmit="A.saveLink(event,'${kind}','${target}')"><h2>Vincular documentos ${kind === "client" ? "ao cliente " + esc(clientCode(target)) : "à máquina " + esc((DB.get("machines", target) || {}).number)}</h2>
        <input placeholder="filtrar…" oninput="A.filterList(this,'lk')"><div class="checklist tall" id="lk">${list.map((d) => `<label class="row-check"><input type="checkbox" name="lk" value="${d.id}"> ${badge(d.type, "info")} <b>${esc(d.title)}</b> ${d.model ? esc(modelName(d.model)) : ""} ${esc(d.version || "")}</label>`).join("") || `<p class="muted">Todos os documentos já estão vinculados. Use “Enviar documento”.</p>`}</div>
        <div class="row-actions"><span class="grow"></span><button type="button" class="btn" onclick="A.close()">Cancelar</button><button class="btn primary">Vincular</button></div></form>`);
    },
    async saveLink(e, kind, target) {
      e.preventDefault();
      const key = kind === "client" ? "clients" : "machines";
      const sel = $$('#modal [name="lk"]:checked').map((x) => x.value);
      for (const id of sel) { const d = DB.get("docs", id); d[key] = [...new Set((d[key] || []).concat(target))]; await DB.put("docs", d); if (kind === "machine") await DB.log("Documento vinculado: " + d.title, target); }
      closeModal(); toast(sel.length + " documento(s) vinculado(s)"); route();
    },
    async unlinkDoc(id, kind, target) {
      const d = DB.get("docs", id), key = kind === "client" ? "clients" : "machines";
      if (!confirm(`Tirar "${d.title}" deste ${kind === "client" ? "cliente" : "máquina"}? (o documento continua na biblioteca)`)) return;
      d[key] = (d[key] || []).filter((x) => x !== target); await DB.put("docs", d); route();
    },
    editMaint(id, machine) {
      if (!id && !machines().filter((m) => !m.cancelled).length) return alert("Cadastre uma máquina primeiro.");
      modal(maintForm(id ? DB.get("maint", id) : { machine, status: "Aberta", type: "Corretiva", tech: DB.user.name }));
    },
    async saveMaint(e, id) {
      e.preventDefault(); const f = e.target;
      const x = id ? { ...DB.get("maint", id) } : { id: DB.uid(), files: [], createdAt: new Date().toISOString(), createdBy: DB.user.name, number: "OS-" + String(await nextCounter("maint")).padStart(4, "0") };
      const before = x.status;
      ["machine", "date", "type", "status", "tech", "requester", "hours", "cost", "meter", "nextDate", "problem", "service", "parts", "notes"].forEach((k) => (x[k] = f[k].value.trim()));
      x.warranty = f.warranty.checked;
      if (f.files && f.files.files.length) { toast("Enviando anexos…"); x.files = (x.files || []).concat(await uploadFiles("man/" + x.id, f.files.files)); }
      await DB.put("maint", x);
      await DB.log(id ? `Manutenção ${x.number} atualizada${before !== x.status ? " — " + x.status : ""}` : `Manutenção ${x.number} aberta (${x.type}): ${x.problem.slice(0, 60)}`, x.machine);
      closeModal(); toast("Manutenção salva"); route();
    },
    async delMaintFile(id, i) {
      if (!confirm("Excluir este anexo?")) return;
      const x = DB.get("maint", id); const [f] = x.files.splice(i, 1); await DB.delPhotoBlob(f.path); await DB.put("maint", x); A.editMaint(id);
    },
    async delMaint(id) {
      if (!confirm("Excluir esta manutenção?")) return;
      const x = DB.get("maint", id); for (const f of x.files || []) await DB.delPhotoBlob(f.path);
      await DB.del("maint", id); closeModal(); route();
    },
    procF(k, v) { if (k === "view") procView = v; else procModel = v; route(); },
    setor(v) { setorF = v; route(); },
    async advance(id) {
      const m = DB.get("machines", id), pi = phaseInfo(m), ph = pi.ph;
      if (pi.arr.length && pi.ok < pi.arr.length && !confirm(`O checklist desta fase ainda tem ${pi.arr.length - pi.ok} item(ns) em aberto. Avançar mesmo assim?`)) return;
      let d = today();
      if (ph.done === "installDate") { d = prompt("Data da instalação (dd/mm/aaaa):", fmtD(addDays(today(), 3))); if (!d) return; const [dd, mm, yy] = d.split("/"); d = `${yy}-${mm.padStart(2, "0")}-${dd.padStart(2, "0")}`; }
      else if (!confirm(`Confirmar: "${ph.next}" em ${fmtD(d)}?`)) return;
      if (ph.done === "shipDone" && !m.serial) {
        const sn = prompt(`Antes de enviar, informe o NÚMERO DE SÉRIE da máquina ${m.number}:`, "");
        if (!sn || !sn.trim()) return alert("Envio não registrado: o número de série é obrigatório.");
        m.serial = sn.trim(); await DB.log("Nº de série: " + m.serial, id);
      }
      m[ph.done] = d; await DB.put("machines", m);
      await DB.log(`${ph.next}: ${fmtD(d)} (fase ${stepOf(m)})`, id);
      toast("Fase atualizada: " + stepOf(m)); route();
    },
    async addPhotos(mid, stage, files) {
      if (!files || !files.length) return;
      const m = DB.get("machines", mid);
      toast(`Enviando ${files.length} foto(s)…`);
      for (const f of files) {
        const blob = await compressImage(f);
        const id = DB.uid(), path = `${mid}/${stage}/${id}.jpg`;
        await DB.putPhotoBlob(path, blob);
        await DB.put("photos", { id, machine: mid, stage, path, caption: "", at: new Date().toISOString(), by: DB.user.name });
      }
      // marca automaticamente o item "Fotos…" do checklist da etapa
      if (stage !== "geral") {
        m.checks = m.checks || {};
        if (!m.checks[stage]) m.checks[stage] = checksFor(m, stage).map((c) => ({ ...c }));
        const it = m.checks[stage].find((c) => !c.ok && /^fotos?\b/i.test(c.t));
        if (it) { it.ok = true; it.by = DB.user.name; it.at = new Date().toISOString(); await DB.put("machines", m); }
      }
      await DB.log(`${files.length} foto(s) adicionada(s) — ${(PHOTO_STAGES.find((s) => s.key === stage) || {}).label || stage}`, mid);
      toast("Foto(s) salva(s)"); route();
    },
    async viewPhoto(id) {
      const ph = DB.get("photos", id), url = await DB.photoURL(ph.path);
      const mine = ph.by === DB.user.name || isAdmin();
      modal(`<div class="ph-view"><img src="${esc(url)}" alt="">
        <div class="row-actions"><input placeholder="Legenda" value="${esc(ph.caption || "")}" onchange="A.photoCaption('${id}',this.value)" ${mine ? "" : "disabled"} style="max-width:420px">
        <span class="muted small">${esc(ph.by)} · ${fmtDT(ph.at)} · ${esc((PHOTO_STAGES.find((s) => s.key === ph.stage) || {}).label || "")}</span><span class="grow"></span>
        <a class="btn" href="${esc(url)}" download="${esc(ph.id)}.jpg" target="_blank">Baixar</a>
        ${mine ? `<button class="btn danger" onclick="A.delPhoto('${id}')">Excluir</button>` : ""}<button class="btn" onclick="A.close()">Fechar</button></div></div>`);
    },
    async photoCaption(id, v) { const ph = DB.get("photos", id); ph.caption = v; await DB.put("photos", ph); toast("Legenda salva"); },
    async delPhoto(id) {
      if (!confirm("Excluir esta foto?")) return;
      const ph = DB.get("photos", id); await DB.delPhotoBlob(ph.path); await DB.del("photos", id);
      await DB.log("Foto excluída", ph.machine); closeModal(); route();
    },
    newBomItem(model) { A.editItem("", { setor: setorF && (isAdmin() || RAFSET.includes(setorF)) ? setorF : isAdmin() ? "ELÉTRICA" : "ESTRUTURA E MECÂNICA", bomModel: model, ...(isAdmin() && setorF ? { setor: setorF } : {}) }); setTimeout(() => { const f = $('#modal [name="id"]'); const s = $('#modal [name="setor"]'); if (f && s) s.onchange = () => (f.value = nextItemId(normSetor(s.value))); }, 0); },
    pasteBom(model) {
      const ms = DB.all("models");
      modal(`<form onsubmit="A.savePaste(event,'${model}')"><h2>Colar lista do Excel</h2>
        <p class="muted small">No Excel, selecione as colunas <b>Descrição · Unidade · Quantidade por máquina</b> (e, se quiser, <b>Código</b>) e cole abaixo. Uma linha por item. Itens com a mesma descrição de um já cadastrado são reaproveitados.</p>
        <textarea name="txt" rows="10" placeholder="TUBO METALON 100X50 CHAPA 3MM&#9;BARRA&#9;4&#10;GUIA LINEAR 25MM EIXO X&#9;M&#9;6"></textarea>
        <div class="fgrid"><label>Setor dos itens<input name="setor" value="${isAdmin() && setorF ? esc(setorF) : "ESTRUTURA E MECÂNICA"}" list="setores2" ${isAdmin() ? "" : "readonly"}></label>
        <label>Aplicar nos modelos<div>${ms.map((x) => `<label class="row-check"><input type="checkbox" name="mod" value="${x.id}" ${x.id === model ? "checked" : ""}> ${esc(x.name)}</label>`).join(" ")}</div></label></div>
        <datalist id="setores2"><option value="ESTRUTURA E MECÂNICA"><option value="PEÇAS A MAIS"><option value="INSUMOS"><option value="ELÉTRICA"><option value="PNEUMÁTICA"></datalist>
        <div class="row-actions"><span class="grow"></span><button type="button" class="btn" onclick="A.close()">Cancelar</button><button class="btn primary">Importar</button></div></form>`);
    },
    async savePaste(e, model) {
      e.preventDefault(); const f = e.target;
      const setor = normSetor(f.setor.value) || "ESTRUTURA E MECÂNICA";
      const mods = $$('#modal [name="mod"]:checked').map((x) => x.value);
      if (!mods.length) return alert("Escolha pelo menos um modelo.");
      const lines = f.txt.value.split(/\r?\n/).map((l) => l.split(/\t|;/).map((c) => c.trim())).filter((c) => c[0]);
      if (!lines.length) return alert("Cole pelo menos uma linha.");
      const items = [], boms = []; let created = 0;
      for (const c of lines) {
        let desc = c[0], unit = c[1] || "UN", qty = num(c[2]), code = c[3] || "";
        if (!isNaN(parseFloat(String(c[0]).replace(",", "."))) && c.length >= 2 && isNaN(parseFloat(String(c[1]).replace(",", ".")))) { qty = num(c[0]); desc = c[1]; unit = c[2] || "UN"; } // formato Qtd | Descrição | UN
        desc = desc.toUpperCase();
        let it = DB.all("items").concat(items).find((i) => i.desc.trim().toUpperCase() === desc);
        if (!it) { it = { id: nextItemId(setor), desc, unit, setor, code, stock: 0, rafael: 0, arriving: 0, min: 0, supplier: "" }; DB.data.items[it.id] = it; items.push(it); created++; }
        mods.forEach((md) => boms.push({ id: md + "_" + it.id, model: md, item: it.id, qty }));
      }
      await DB.putMany("items", items); await DB.putMany("bom", boms);
      closeModal(); toast(`${lines.length} itens importados (${created} novos)`); setorF = setor; route();
    },
    async suggestStruct(model) {
      if (!confirm("Inserir a lista base sugerida de estrutura (só nomes, quantidade 0) neste modelo? Depois é só ajustar os nomes e preencher as quantidades.")) return;
      const items = [], boms = [];
      for (const d of STRUCT_SUGGEST) {
        let it = DB.all("items").find((i) => i.desc === d);
        if (!it) { it = { id: nextItemId("ESTRUTURA E MECÂNICA"), desc: d, unit: "UN", setor: "ESTRUTURA E MECÂNICA", code: "", stock: 0, rafael: 0, arriving: 0, min: 0, supplier: "" }; DB.data.items[it.id] = it; items.push(it); }
        boms.push({ id: model + "_" + it.id, model, item: it.id, qty: 0 });
      }
      await DB.putMany("items", items); await DB.putMany("bom", boms);
      setorF = "ESTRUTURA E MECÂNICA"; toast("Lista base inserida — preencha as quantidades"); route();
    },
    async doLogin(e) {
      e.preventDefault(); const f = e.target;
      try {
        const u = await DB.login(f.login.value, f.pass.value);
        setorF = u.role === "estrutura" ? "ESTRUTURA E MECÂNICA" : "";
        if (f.keep.checked && DB.mode === "local") localStorage.setItem("rbi_uid", u.id);
        location.hash = "#/painel"; route(); warnMat();
      } catch (err) { $("#login-err").textContent = err.message; $("#login-err").className = /recebido|aguardando/i.test(err.message) ? "ok-msg" : "err"; }
    },
    showSignup() {
      $("#app").innerHTML = `<div class="login-wrap"><form class="card login" onsubmit="A.doSignup(event)">
        <h1>Criar conta</h1>
        <p class="muted">Depois do cadastro, o administrador libera o seu acesso e define o que você pode fazer.</p>
        <label>Seu nome<input name="name" required></label>
        <label>E-mail<input name="email" type="email" autocomplete="username" required></label>
        <label>Senha (mínimo 6)<input name="p1" type="password" minlength="6" autocomplete="new-password" required></label>
        <label>Repita a senha<input name="p2" type="password" minlength="6" autocomplete="new-password" required></label>
        <button class="btn primary">Cadastrar</button>
        <button type="button" class="btn ghost" onclick="route()">← Voltar para entrar</button>
        <div id="login-err" class="err"></div></form></div>`;
    },
    async doSignup(e) {
      e.preventDefault(); const f = e.target, out = $("#login-err");
      if (f.p1.value !== f.p2.value) { out.textContent = "As senhas não conferem."; return; }
      try {
        const r = await DB.signUp(f.name.value.trim(), f.email.value, f.p1.value);
        out.className = "ok-msg";
        out.textContent = r === "confirmar" ? "Enviamos um e-mail de confirmação. Confirme e depois entre — o administrador ainda precisa liberar seu acesso." : "Pronto, você entrou.";
        if (r === "ok") { location.hash = "#/painel"; route(); }
      } catch (err) { out.className = /recebido|aguardando/i.test(err.message) ? "ok-msg" : "err"; out.textContent = err.message; f.querySelectorAll("input,button.primary").forEach((x) => (x.disabled = /recebido/i.test(err.message))); }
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
    mv(v) { mFilter.view = v; route(); },
    mf(k, v) { mFilter[k] = v; if (k === "late" && !v) history.replaceState(null, "", "#/maquinas"); A._drawM(); },
    mtab(k) { mTab = k; route(); },
    async newMachine() {
      const y = new Date().getFullYear();
      const seq = (DB.get("meta", "counters") || {}).machine || 0;
      const m = { number: `GC-${y}-${String(seq + 1).padStart(3, "0")}`, model: (activeModels()[0] || {}).id, orderDate: today(), priority: "normal" };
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
      if (m.shipDone && !m.serial) { const sn = prompt(`A máquina foi enviada: informe o NÚMERO DE SÉRIE de ${m.number}:`, ""); if (!sn || !sn.trim()) return alert("Informe o número de série para registrar o envio."); m.serial = sn.trim(); }
      if (m.serial && machines().some((x) => x.id !== m.id && (x.serial || "").toLowerCase() === m.serial.toLowerCase())) return alert("Esse número de série já está em outra máquina.");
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
    async kitCheck(mid, itemId, ok) {
      const m = { ...DB.get("machines", mid) }; m.kit = { ...(m.kit || {}) };
      m.kit[itemId] = ok ? { ok: true, by: DB.user.name, at: new Date().toISOString() } : { ok: false };
      await DB.put("machines", m); await DB.log(`${ok ? "Separado" : "Desmarcado"}: ${itemDesc(itemId)}`, mid); route();
    },
    markAll(on) { $$(".nsel").forEach((c) => (c.checked = on)); },
    printNeeds() {
      A._relSel = $$(".nsel").filter((c) => c.checked).map((c) => c.value);
      A._relRows = A._cmpRows; location.hash = "#/relcompras";
    },
    async setMDate(mid, field, val) {
      const m = { ...DB.get("machines", mid) }; m[field] = val || "";
      await DB.put("machines", m); await DB.log(`${field === "dueDate" ? "Prazo do cliente" : "Data de saída"} → ${fmtD(val) || "sem data"}`, mid); toast("Data salva"); route();
    },
    async filaMove(mid, dir) {
      const list = filaOrder(), i = list.findIndex((m) => m.id === mid), j = i + dir;
      if (j < 0 || j >= list.length) return;
      [list[i], list[j]] = [list[j], list[i]];
      await DB.putMany("machines", list.map((m, k) => ({ ...m, fila: k + 1 }))); route();
    },
    async filaApply() {
      if (!confirm("Gravar nas máquinas as datas previstas (início da produção, prazo da estrutura, prazo da elétrica e envio previsto)? As etapas já concluídas não mudam.")) return;
      const out = schedule().map((r) => {
        const m = { ...r.m };
        if (!m.structDone) { if (!m.prodStart) m.prodStart = r.sStart; m.structDue = r.sEnd; }
        if (!m.elecDone) m.elecDue = r.eEnd;
        if (!m.shipDone) m.shipDue = r.ready;
        return m;
      });
      await DB.putMany("machines", out); await DB.log("Prazos previstos gravados pela fila de produção", ""); toast("Prazos gravados"); route();
    },
    async saveConfig(e) {
      e.preventDefault(); const f = e.target; const days = {};
      DB.all("models").forEach((m) => DUR_STEPS.forEach(([k]) => { const x = f["d_" + m.id + "_" + k]; if (x) (days[m.id] = days[m.id] || {})[k] = num(x.value); }));
      await DB.put("meta", { id: "config", ...(DB.get("meta", "config") || {}), days, workdays: f.workdays.checked }); toast("Configuração salva"); route();
    },
    async delMachine(id) {
      if (!confirm("Excluir esta máquina definitivamente? (Se quiser só parar, marque como Cancelada)")) return;
      for (const ph of DB.all("photos").filter((x) => x.machine === id)) { await DB.delPhotoBlob(ph.path); await DB.del("photos", ph.id); }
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
      const rows = DB.all("bom").filter((b) => b.model === m.model).map((b) => { const it = DB.get("items", b.item) || {}; return [b.item, it.desc, it.setor, num(b.qty), it.unit]; });
      xlsxDownload(`material_${m.number}`, { name: "Material", title: `${CFG.EMPRESA || "Granifer Cnc"} — Lista de material ${m.number} (${modelName(m.model)}) · ${clientName(m.client)} · ${fmtD(today())}`, header: ["ID", "Item", "Setor", "Qtd", "UN"], rows });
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
        ${!id && !fromMachine && can("maq.criar") ? `<fieldset><legend>Pedido de máquina (opcional)</legend><div class="fgrid">
          <label>Modelo<select name="nm_model">${opt("", "— sem máquina agora —")}${activeModels().map((m) => opt(m.id, m.name)).join("")}</select></label>
          <label>Quantidade<input type="number" name="nm_qty" min="1" value="1"></label>
          <label>Prazo de entrega ao cliente<input type="date" name="nm_due"></label>
          <label>Prioridade<select name="nm_pri">${opt("normal", "Normal")}${opt("alta", "Urgente")}</select></label></div>
          <p class="hint">A máquina já entra na <b>Fila de produção</b>, e o site mostra se dá tempo de entregar no prazo.</p></fieldset>` : ""}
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
      if (f.nm_model && f.nm_model.value) {
        const n = Math.max(1, Math.min(20, num(f.nm_qty.value) || 1)); let last;
        for (let k = 0; k < n; k++) last = await createMachine({ model: f.nm_model.value, client: c.id, dueDate: f.nm_due.value, priority: f.nm_pri.value });
        closeModal(); toast(`${n} máquina(s) criada(s) para ${c.name}`); location.hash = n === 1 ? "#/maquina/" + last.id : "#/fila"; return;
      }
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
      await DB.del("clients", id); closeModal(); location.hash = "#/clientes";
    },

    // agenda
    agSet(k) { agSet = k; agPessoa = null; route(); },
    agPessoa(id) { agPessoa = agPessoa === id ? null : id; route(); },
    openMyAgenda() { agPessoa = DB.user.id; location.hash = '#/agenda'; },
    editAppt(id, person) {
      const a = id ? DB.get("appts", id) : { person: person || (techs().some((u) => u.id === DB.user.id) ? DB.user.id : ""), date: today(), type: "Instalação", status: "Agendado" };
      if (!a) return;
      const ed = can("agenda"), dis = ed ? "" : "disabled";
      const people = DB.all("users").filter((u) => u.active !== false && u.role !== "pendente").sort((x, y) => (techs().includes(y) ? 1 : 0) - (techs().includes(x) ? 1 : 0) || x.name.localeCompare(y.name));
      modal(`<form onsubmit="A.saveAppt(event,'${id}')"><h2>${id ? "Compromisso" : "Novo compromisso"}</h2>
        <div class="fgrid">
          <label>Responsável (engenheiro / técnico)<select name="person" required ${dis}><option value="">— escolha —</option>${people.map((u) => opt(u.id, u.name, a.person)).join("")}</select></label>
          <label>Tipo<select name="type" ${dis}>${AP_TYPES.map((x) => opt(x, x, a.type)).join("")}</select></label>
          <label>Equipamento<input name="equip" list="ap_equip" value="${esc(a.equip || "")}" placeholder="Ex.: Serra-ponte" ${dis}></label>
          <label>Máquina Granifer (se for uma das nossas)<select name="machine" ${dis}><option value="">— nenhuma —</option>${machines().filter((m) => !m.cancelled).map((m) => opt(m.id, m.number + " · " + clientName(m.client), a.machine)).join("")}</select></label>
          <label>Cliente cadastrado<select name="client" ${dis}><option value="">— não cadastrado —</option>${DB.all("clients").sort((x, y) => (x.name || "").localeCompare(y.name || "")).map((c) => opt(c.id, (c.code ? c.code + " · " : "") + c.name, a.client)).join("")}</select></label>
          <label>Cliente (se não cadastrado)<input name="clientName" value="${esc(a.clientName || "")}" ${dis}></label>
          <label>Data<input type="date" name="date" value="${esc(a.date || "")}" required ${dis}></label>
          <label>Hora<input type="time" name="time" value="${esc(a.time || "")}" ${dis}></label>
          <label>Até (se durar mais de um dia)<input type="date" name="endDate" value="${esc(a.endDate || "")}" ${dis}></label>
          <label>Local / cidade / endereço<input name="place" value="${esc(a.place || "")}" ${dis}></label>
          <label>Status<select name="status" ${dis}>${AP_STATUS.map((x) => opt(x, x, a.status)).join("")}</select></label>
        </div>
        <label>Observações<textarea name="notes" rows="3" ${dis}>${esc(a.notes || "")}</textarea></label>
        <datalist id="ap_equip">${AP_EQUIP.map((x) => `<option value="${esc(x)}">`).join("")}</datalist>
        ${a.by ? `<p class="small muted">Criado por ${esc(a.by)}${a.at ? " em " + fmtDT(a.at) : ""}</p>` : ""}
        <div class="row-actions">${id && ed ? `<button type="button" class="btn danger" onclick="A.delAppt('${id}')">Excluir</button>` : ""}<span class="grow"></span><button type="button" class="btn" onclick="A.close()">${ed ? "Cancelar" : "Fechar"}</button>${ed ? `<button class="btn primary">Salvar</button>` : ""}</div></form>`);
    },
    async saveAppt(e, id) {
      e.preventDefault(); const f = e.target;
      const a = id ? { ...DB.get("appts", id) } : { id: DB.uid(), by: DB.user.name, at: new Date().toISOString() };
      ["person", "type", "equip", "machine", "client", "clientName", "date", "time", "endDate", "place", "status", "notes"].forEach((k) => (a[k] = (f[k].value || "").trim()));
      if (a.endDate && a.endDate < a.date) return alert("A data final não pode ser antes da data de início.");
      if (a.machine && !a.client) a.client = (DB.get("machines", a.machine) || {}).client || "";
      const end = a.endDate || a.date;
      const clash = DB.all("appts").filter((x) => x.id !== a.id && x.person === a.person && x.status === "Agendado" && x.date <= end && (x.endDate || x.date) >= a.date);
      if (a.status === "Agendado" && clash.length && !confirm(`${(DB.get("users", a.person) || {}).name || "Essa pessoa"} já tem compromisso nesse período:\n${clash.map((x) => fmtD(x.date) + " — " + (x.type || "") + " " + (x.equip || "") + " " + (x.client ? clientName(x.client) : x.clientName || "")).join("\n")}\n\nSalvar mesmo assim?`)) return;
      await DB.put("appts", a); await DB.log(`Agenda: ${a.type} ${a.equip || ""} ${fmtD(a.date)} — ${(DB.get("users", a.person) || {}).name || ""}`, a.machine || "");
      closeModal(); toast("Compromisso salvo"); route();
    },
    async delAppt(id) { if (!confirm("Excluir este compromisso?")) return; await DB.del("appts", id); closeModal(); route(); },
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
      const ids = A._cmpRows, rows = computeNeeds(plan.mode).filter((r) => !ids || ids.includes(r.it.id));
      needsXlsx(rows, "Lista de compras");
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
    async askSerial(id) {
      const m = { ...DB.get("machines", id) };
      const s2 = prompt(`Número de série da máquina ${m.number}:`, m.serial || ""); if (s2 === null || !s2.trim()) return;
      if (machines().some((x) => x.id !== id && (x.serial || "").toLowerCase() === s2.trim().toLowerCase())) return alert("Esse número de série já está em outra máquina.");
      m.serial = s2.trim(); await DB.put("machines", m); await DB.log("Nº de série: " + m.serial, id); toast("Nº de série salvo"); route();
    },
    async zipDocs(scope, id, group) {
      let docs, name, extra = [];
      if (scope === "machine") {
        const m = DB.get("machines", id); docs = docsForMachine(m);
        name = `${m.number}${m.serial ? "_serie_" + m.serial : ""}`;
        if (group === "all") {
          DB.all("maint").filter((x) => x.machine === id).forEach((x) => extra.push({ folder: `Atendimentos/${safeName((x.number || "") + " " + fmtD(x.date).replace(/\//g, "-"))}`, files: x.files || [] }));
          extra.push({ text: `<!DOCTYPE html><meta charset="utf-8"><title>Relatório ${esc(m.number)}</title><style>body{font-family:Arial,sans-serif;max-width:900px;margin:20px auto;color:#111}table{border-collapse:collapse;width:100%;margin-bottom:10px}th,td{border:1px solid #ccc;padding:5px;text-align:left;vertical-align:top}th{width:200px;background:#f4f4f4}.rep-head{display:flex;justify-content:space-between}.rep-serial{border:2px solid #000;padding:8px 14px;text-align:center}.rep-at{margin-bottom:14px}</style>${reportHTML(m)}`, textName: `Relatorio_${safeName(m.number)}.html` });
        }
      } else { const c = DB.get("clients", id); docs = docsForClient(id); name = `${c.code}_${safeName(c.name)}`; }
      if (group !== "all") docs = docs.filter((d) => docGroup(d) === group);
      const lbl = (DL_GROUPS.find((g) => g[0] === group) || ["", "documentos"])[1];
      await buildZip(docs, extra, `${safeName(name)}_${safeName(lbl)}.zip`.replace(/\s/g, "_"));
    },
    async zipDoc(did) {
      const d = DB.get("docs", did); const fs = d.files || [];
      if (fs.length === 1) return A.openFile(fs[0].path, fs[0].name);
      await buildZip([d], [], `${safeName(d.title)}.zip`.replace(/\s/g, "_"));
    },
    async copyList(i) {
      const gs = A._shop || []; const txt = (i < 0 ? gs : [gs[i]]).map(listText).join("\n\n");
      try { await navigator.clipboard.writeText(txt); toast("Lista copiada — cole no WhatsApp ou e-mail"); } catch (e) { prompt("Copie a lista:", txt); }
    },
    async buyMissing() {
      const tot = {}; materialAlerts().forEach((a) => a.falta.forEach((f) => (tot[f.item] = (tot[f.item] || 0) + f.qty)));
      const ids = Object.keys(tot); if (!ids.length) return toast("Nada faltando");
      if (!confirm(`Criar ${ids.length} pedido(s) de compra "A pedir" com o que falta para as máquinas da fila?`)) return;
      const arr = [];
      for (const id of ids) { const it = DB.get("items", id) || {}; arr.push({ id: DB.uid(), number: "PC-" + String(await nextCounter("purchase")).padStart(4, "0"), item: id, qty: tot[id], supplier: it.supplier || "", status: "A pedir", notes: "Falta para máquinas da fila" }); }
      await DB.putMany("purchases", arr); toast(arr.length + " pedido(s) criado(s)"); route();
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
    sq(k, v, full) { sq[k] = v; if (full) route(); else A._drawS(); },
    fq(v) { fq = v; A._drawF(); },
    _sqEdit() { return !!sq.edit; },
    itemInfo(id) {
      const i = DB.get("items", id); if (!i) return; const st = stockState(i);
      const boms = DB.all("bom").filter((b) => b.item === id && num(b.qty));
      const pos = DB.all("purchases").filter((p) => p.item === id).sort((a, b) => (b.orderDate || "").localeCompare(a.orderDate || "")).slice(0, 5);
      modal(`<h2><span class="iid">${esc(i.id)}</span> ${esc(i.desc)}</h2>
        <p>${setorBadge(i.setor)} ${badge(st.label, st.cls)} <span class="muted small">${esc(i.unit || "UN")}${i.code ? " · cód. " + esc(i.code) : ""}</span></p>
        <div class="kpis small4"><div class="kpi"><b>${num(i.stock)}</b><span>Granifer Cnc</span></div><div class="kpi"><b>${num(i.rafael)}</b><span>Promaquins</span></div><div class="kpi"><b>${num(i.arriving)}</b><span>a chegar</span></div><div class="kpi"><b>${num(i.min)}</b><span>mínimo</span></div></div>
        <p><b>Fornecedor:</b> ${supCell(i.supplier)}</p>
        ${i.link ? `<p><b>Link do produto:</b> <a href="${esc(safeUrl(i.link))}" target="_blank" rel="noopener">${esc(i.link)}</a></p>` : ""}
        ${boms.length ? `<p><b>Usado em:</b> ${boms.map((b) => `${modelName(b.model)} (${b.qty} por máquina)`).join(" · ")}</p>` : ""}
        ${pos.length ? `<p><b>Últimos pedidos:</b><br>${pos.map((p) => `${esc(p.number)} · ${p.qty} ${esc(i.unit || "")} · ${esc(p.status)} ${p.orderDate ? "· " + fmtD(p.orderDate) : ""}`).join("<br>")}</p>` : ""}
        <div class="row-actions"><span class="grow"></span>${can("estoque") || can("estoque.rafael") ? `<button class="btn" onclick="A.moveItem('${esc(id)}')">Movimentar</button>` : ""}${can("estoque") ? `<button class="btn" onclick="A.editItem('${esc(id)}')">Editar</button>` : ""}<button class="btn primary" onclick="A.close()">Fechar</button></div>`);
    },
    supInfo(id, name) {
      const sp = id ? DB.get("suppliers", id) : null;
      if (!sp) { if (can("estoque") || can("compras")) return A.editSup("", { name }); return; }
      const its = DB.all("items").filter((i) => i.supplier === sp.name).sort((a, b) => a.id.localeCompare(b.id));
      modal(`<h2>${esc(sp.name)} ${sp.type ? badge(sp.type, "mute") : ""}</h2>
        <div class="supinfo">${sp.contact ? `<div>👤 ${esc(sp.contact)}</div>` : ""}${sp.phone ? `<div>📞 <a href="tel:+${brPhone(sp.phone)}">${esc(sp.phone)}</a></div>` : ""}${sp.whatsapp || sp.phone ? `<div>💬 <a href="https://wa.me/${brPhone(sp.whatsapp || sp.phone)}" target="_blank" rel="noopener">WhatsApp ${esc(sp.whatsapp || sp.phone)}</a></div>` : ""}
        ${sp.email ? `<div>✉️ <a href="mailto:${esc(sp.email)}">${esc(sp.email)}</a></div>` : ""}${sp.site ? `<div>🌐 <a href="${esc(safeUrl(sp.site))}" target="_blank" rel="noopener">${esc(sp.site)}</a></div>` : ""}
        ${sp.doc ? `<div>CNPJ: ${esc(sp.doc)}</div>` : ""}${sp.city ? `<div>📍 ${esc(sp.city)}</div>` : ""}${sp.terms ? `<div>Prazo / pagamento: ${esc(sp.terms)}</div>` : ""}</div>
        ${sp.notes ? `<p class="small">${esc(sp.notes)}</p>` : ""}
        <h3>Itens deste fornecedor (${its.length})</h3>
        ${its.length ? `<div class="tbl-wrap"><table><tbody>${its.map((i) => `<tr><td><span class="iid">${esc(i.id)}</span> ${esc(i.desc)}</td><td class="r">${num(i.stock) + num(i.rafael)} ${esc(i.unit || "")}</td><td>${i.link ? `<a href="${esc(safeUrl(i.link))}" target="_blank" rel="noopener">🔗</a>` : ""}</td></tr>`).join("")}</tbody></table></div>` : `<p class="muted small">Nenhum item ligado. No estoque, edite o item e escolha este fornecedor.</p>`}
        <div class="row-actions"><span class="grow"></span>${can("estoque") || can("compras") ? `<button class="btn" onclick="A.editSup('${sp.id}')">Editar</button>` : ""}<button class="btn primary" onclick="A.close()">Fechar</button></div>`);
    },
    editSup(id, preset) {
      const sp = id ? DB.get("suppliers", id) : { type: SUP_TYPES[0], ...(preset || {}) };
      modal(`<form onsubmit="A.saveSup(event,'${id}')"><h2>${id ? "Editar fornecedor" : "Novo fornecedor"}</h2>
        <div class="fgrid"><label>Nome<input name="name" value="${esc(sp.name || "")}" required></label>
        <label>Tipo<select name="type">${SUP_TYPES.map((t) => opt(t, t, sp.type)).join("")}</select></label>
        <label>Pessoa de contato<input name="contact" value="${esc(sp.contact || "")}"></label>
        <label>Telefone<input name="phone" value="${esc(sp.phone || "")}" placeholder="(11) 3333-4444" inputmode="tel"></label>
        <label>WhatsApp<input name="whatsapp" value="${esc(sp.whatsapp || "")}" placeholder="(11) 99999-8888" inputmode="tel"></label>
        <label>E-mail<input name="email" type="email" value="${esc(sp.email || "")}"></label>
        <label>Site / link da loja<input name="site" value="${esc(sp.site || "")}" placeholder="www.loja.com.br"></label>
        <label>CNPJ<input name="doc" value="${esc(sp.doc || "")}"></label>
        <label>Cidade / UF<input name="city" value="${esc(sp.city || "")}"></label>
        <label>Prazo de entrega / pagamento<input name="terms" value="${esc(sp.terms || "")}" placeholder="ex.: 5 dias · boleto 28 dias"></label></div>
        <label>Observações<textarea name="notes" rows="2">${esc(sp.notes || "")}</textarea></label>
        <div class="row-actions">${id && isAdmin() ? `<button type="button" class="btn danger" onclick="A.delSup('${id}')">Excluir</button>` : ""}<span class="grow"></span><button type="button" class="btn" onclick="A.close()">Cancelar</button><button class="btn primary">Salvar</button></div></form>`);
    },
    async saveSup(e, id) {
      e.preventDefault(); const f = e.target;
      const sp = id ? { ...DB.get("suppliers", id) } : { id: DB.uid() };
      const old = sp.name;
      ["name", "type", "contact", "phone", "whatsapp", "email", "site", "doc", "city", "terms", "notes"].forEach((k) => (sp[k] = f[k].value.trim()));
      if (DB.all("suppliers").some((x) => x.id !== sp.id && (x.name || "").toLowerCase() === sp.name.toLowerCase())) return alert("Já existe um fornecedor com esse nome.");
      await DB.put("suppliers", sp);
      if (old && old !== sp.name) { // renomeou: atualiza os itens
        const its = DB.all("items").filter((i) => i.supplier === old).map((i) => ({ ...i, supplier: sp.name }));
        if (its.length) await DB.putMany("items", its);
      }
      closeModal(); toast("Fornecedor salvo"); route();
    },
    async delSup(id) {
      const sp = DB.get("suppliers", id); const n = DB.all("items").filter((i) => i.supplier === sp.name).length;
      if (!confirm(`Excluir o fornecedor ${sp.name}?${n ? ` Ele está ligado a ${n} item(ns) — os itens continuam, só perdem os contatos.` : ""}`)) return;
      await DB.del("suppliers", id); closeModal(); route();
    },
    async stockSet(id, field, v) {
      const it = DB.get("items", id), old = num(it[field]), nv = num(v);
      if (old === nv) return;
      it[field] = nv; await DB.put("items", it);
      await DB.put("moves", { id: DB.uid(), at: new Date().toISOString(), user: DB.user.name, item: id, where: field === "stock" ? "aqui" : field, qty: nv - old, reason: "Ajuste manual" });
      toast("Salvo"); A._drawS();
    },
    moveItem(id) {
      const it = DB.get("items", id), all = can("estoque");
      modal(`<form onsubmit="A.saveMove(event,'${esc(id)}')"><h2>Movimentar</h2><p><b>${esc(it.desc)}</b><br>Granifer Cnc: ${num(it.stock)} · Promaquins: ${num(it.rafael)}</p>
        <label>Tipo<select name="type">${all ? opt("in", "Entrada no estoque Granifer Cnc") + opt("out", "Saída do estoque Granifer Cnc") : ""}${opt("toraf", "Transferir Granifer Cnc → Promaquins")}${opt("fromraf", "Devolver Promaquins → Granifer Cnc")}${opt("rafuse", "Promaquins usou / consumiu")}</select></label>
        <label>Quantidade<input type="number" step="any" name="qty" required></label><label>Motivo / máquina<input name="reason"></label>
        <div class="row-actions"><span class="grow"></span><button type="button" class="btn" onclick="A.close()">Cancelar</button><button class="btn primary">Confirmar</button></div></form>`);
    },
    async saveMove(e, id) {
      e.preventDefault(); const f = e.target, it = DB.get("items", id), q = num(f.qty.value), t = f.type.value, r = f.reason.value;
      const mv = [];
      const add = (where, qty, why) => mv.push({ id: DB.uid(), at: new Date().toISOString(), user: DB.user.name, item: id, where, qty, reason: why });
      if (t === "in") { it.stock = num(it.stock) + q; add("aqui", q, r || "Entrada"); }
      if (t === "out") { it.stock = num(it.stock) - q; add("aqui", -q, r || "Saída"); }
      if (t === "toraf") { it.stock = num(it.stock) - q; it.rafael = num(it.rafael) + q; add("aqui", -q, r || "Transferido p/ Promaquins"); add("rafael", q, r || "Recebido do estoque"); }
      if (t === "fromraf") { it.stock = num(it.stock) + q; it.rafael = num(it.rafael) - q; add("rafael", -q, r || "Devolvido ao estoque"); add("aqui", q, r || "Devolução da Promaquins"); }
      if (t === "rafuse") { it.rafael = num(it.rafael) - q; add("rafael", -q, r || "Consumido pela Promaquins"); }
      await DB.put("items", it); await DB.putMany("moves", mv); closeModal(); toast("Movimentação registrada"); route();
    },
    editItem(id, preset) {
      const it = id ? DB.get("items", id) : { id: nextItemId((preset && preset.setor) || "ELÉTRICA"), unit: "UN", setor: "ELÉTRICA", ...(preset || {}) };
      if (id && !can("estoque") && !canBomItem(it)) return;
      const lockSetor = !isAdmin() && !can("estoque");
      modal(`<form onsubmit="A.saveItem(event,'${esc(id)}','${esc((preset && preset.bomModel) || "")}')"><h2>${id ? "Editar item" : "Novo item"}</h2><div class="fgrid">
        <label>ID<input name="id" value="${esc(it.id)}" ${id ? "disabled" : "required"} placeholder="ex.: E100 ou M010"></label>
        <label>Código fabricante<input name="code" value="${esc(it.code || "")}"></label>
        <label>Unidade<input name="unit" value="${esc(it.unit || "UN")}"></label>
        <label>Setor${lockSetor ? `<select name="setor">${RAFSET.map((x) => opt(x, x.charAt(0) + x.slice(1).toLowerCase(), it.setor)).join("")}</select>` : `<input name="setor" value="${esc(it.setor || "")}" list="setores">`}</label>
        <label>Fornecedor<input name="supplier" value="${esc(it.supplier || "")}" list="supnames" placeholder="escolha ou digite um novo"></label>
        <label>Estoque mínimo<input type="number" step="any" name="min" value="${esc(it.min || 0)}"></label></div>
        <label>Descrição<input name="desc" value="${esc(it.desc || "")}" required></label>
        <label>Link do produto (se comprou pela internet)<input name="link" value="${esc(it.link || "")}" placeholder="cole aqui o endereço da página do produto"></label>
        <datalist id="supnames">${DB.all("suppliers").map((x) => `<option value="${esc(x.name)}">`).join("")}</datalist>
        ${preset && preset.bomModel ? `<label>Quantidade por máquina (${esc(modelName(preset.bomModel))})<input type="number" step="any" name="bomQty" value="1"></label>` : ""}
        <datalist id="setores"><option value="ELÉTRICA"><option value="ESTRUTURA E MECÂNICA"><option value="PEÇAS A MAIS"><option value="INSUMOS"><option value="PNEUMÁTICA"></datalist>
        <div class="row-actions">${id && isAdmin() ? `<button type="button" class="btn danger" onclick="A.delItem('${esc(id)}')">Excluir</button>` : ""}<span class="grow"></span><button type="button" class="btn" onclick="A.close()">Cancelar</button><button class="btn primary">Salvar</button></div></form>`);
    },
    async saveItem(e, id, bomModel) {
      e.preventDefault(); const f = e.target;
      const it = id ? { ...DB.get("items", id) } : { id: f.id.value.trim().toUpperCase(), stock: 0, rafael: 0, arriving: 0 };
      if (!id && DB.get("items", it.id)) return alert("Já existe item com esse ID.");
      ["code", "unit", "setor", "supplier", "desc", "link"].forEach((k) => (it[k] = f[k].value.trim())); it.setor = normSetor(it.setor);
      if (it.supplier) { const ex = supByName(it.supplier); if (ex) it.supplier = ex.name; else await DB.put("suppliers", { id: DB.uid(), name: it.supplier, type: /^https?:|www\.|\.com/i.test(it.link || "") ? "Site / loja online" : "Loja / distribuidor" }); }
      it.min = num(f.min.value);
      await DB.put("items", it);
      if (bomModel) await DB.put("bom", { id: bomModel + "_" + it.id, model: bomModel, item: it.id, qty: num(f.bomQty.value) });
      closeModal(); route();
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
      ["name", "desc", "prefix", "color", "leadDays", "category"].forEach((k) => (m[k] = f[k] ? f[k].value.trim() : m[k] || ""));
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
      const rows = DB.all("bom").filter((b) => b.model === model).map((b) => { const it = DB.get("items", b.item) || {}; return [b.item, it.desc, it.setor, num(b.qty), it.unit]; });
      xlsxDownload(`lista_material_${modelName(model)}`, { name: modelName(model), title: `${CFG.EMPRESA || "Granifer Cnc"} — Lista de material ${modelName(model)} · ${fmtD(today())}`, header: ["ID", "Item", "Setor", "Qtd por máquina", "UN"], rows });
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
        <label>${sb ? "E-mail" : "Login"}<input name="login" value="${esc(u.login || "")}" required ${sb ? 'type="email"' : ""}></label>
        <label>Perfil<select name="role">${Object.entries(ROLES).map(([k, r]) => opt(k, r.label, u.role)).join("")}</select></label>
        <label>${id ? "Nova senha (deixe em branco para manter)" : sb ? "Senha (opcional — se deixar em branco, a pessoa cria a própria em “Criar conta”)" : "Senha"}<input name="pass" type="text" autocomplete="new-password" ${id || sb ? "" : "required"} minlength="${sb ? 6 : 4}"></label>
        ${sb ? `<p class="hint">A pessoa entra com este e-mail e a senha que você definir. Passe a senha para ela pessoalmente ou pelo WhatsApp.</p>` : ""}
        <fieldset class="extra"><legend>Acessos a mais (além do perfil)</legend>${EXTRA_PERMS.map(([k, l]) => `<label class="row-check"><input type="checkbox" name="x_${k}" ${(u.extra || []).includes(k) ? "checked" : ""}> ${l}</label>`).join("")}</fieldset>
        <label class="row-check"><input type="checkbox" name="tech" ${u.tech ? "checked" : ""}> Engenheiro / técnico (tem agenda própria de instalações e visitas)</label>
        <label class="row-check"><input type="checkbox" name="active" ${u.active !== false ? "checked" : ""}> Ativo</label>
        <div class="row-actions">${id && id !== DB.user.id ? `<button type="button" class="btn danger" onclick="A.delUser('${id}')">Excluir</button>` : ""}<span class="grow"></span><button type="button" class="btn" onclick="A.close()">Cancelar</button><button class="btn primary">Salvar</button></div></form>`);
    },
    async saveUser(e, id) {
      e.preventDefault(); const f = e.target;
      const u = id ? { ...DB.get("users", id) } : { id: DB.uid() };
      u.name = f.name.value.trim(); u.login = f.login.value.trim(); u.role = f.role.value; u.active = f.active.checked; u.tech = f.tech.checked; u.extra = EXTRA_PERMS.map(([k]) => k).filter((k) => f["x_" + k] && f["x_" + k].checked);
      if (DB.all("users").some((x) => x.login.toLowerCase() === u.login.toLowerCase() && x.id !== u.id)) return alert("Login já usado.");
      if (id === DB.user.id && u.role !== "admin") return alert("Você não pode tirar o seu próprio acesso de administrador.");
      const np = f.pass ? f.pass.value : "";
      if (DB.mode === "supabase") {
        await DB.put("users", u);
        if (np) {
          try { const r = await DB.adminSetPassword(u.login, np, u.name); toast(r === "criada" ? "Usuário criado com senha" : "Senha alterada"); }
          catch (err) { return alert("Usuário salvo, mas a senha não foi definida: " + err.message); }
        }
      } else if (np) await DB.setPassword(u, np); else await DB.put("users", u);
      if (id === DB.user.id) DB.user = u;
      closeModal(); if (!np || DB.mode !== "supabase") toast("Usuário salvo"); route();
    },
    async approve(id) {
      const u = { ...DB.get("users", id) }; u.role = $("#role_" + id).value; u.active = true; u.approvedBy = DB.user.name; u.approvedAt = new Date().toISOString();
      await DB.put("users", u); toast(`${u.name} liberado como ${ROLES[u.role].label}`); route();
    },
    async delUser(id) { if (!confirm("Excluir usuário?")) return; await DB.del("users", id); closeModal(); route(); },

    // backup
    async exportAll(withPhotos) { toast("Gerando backup…"); downloadFile(`backup_rbi_${today()}${withPhotos ? "_com_fotos" : ""}.json`, await DB.exportJSON(withPhotos), "application/json"); },
    async importAll(file) {
      if (!file) return;
      if (!confirm("Restaurar este backup? Os registros com o mesmo ID serão substituídos.")) return;
      try { await DB.importJSON(await file.text()); toast("Backup restaurado"); route(); } catch (err) { alert("Erro: " + err.message); }
    },
    exportCSV(coll) {
      let rows;
      if (coll === "machines") rows = [["Número", "Modelo", "Série", "Nº cliente", "Cliente", "Etapa", "Pedido", "Prazo cliente", "Início produção", "Estrutura prazo", "Estrutura entregue", "Elétrica prazo", "Elétrica entregue", "Testes", "Envio previsto", "Envio", "Instalação", "Instalada", "NF", "Obs"]].concat(machines().map((m) => [m.number, modelName(m.model), m.serial, clientCode(m.client), clientName(m.client), stepOf(m), fmtD(m.orderDate), fmtD(m.dueDate), fmtD(m.prodStart), fmtD(m.structDue), fmtD(m.structDone), fmtD(m.elecDue), fmtD(m.elecDone), fmtD(m.testDone), fmtD(m.shipDue), fmtD(m.shipDone), fmtD(m.installDate), fmtD(m.installDone), m.invoice, m.notes]));
      else if (coll === "items") rows = [["ID", "Descrição", "Setor", "UN", "Granifer Cnc", "Promaquins", "Total", "A chegar", "Mínimo", "Fornecedor", "Código", "Link"]].concat(DB.all("items").map((i) => [i.id, i.desc, i.setor, i.unit, i.stock, i.rafael, num(i.stock) + num(i.rafael), i.arriving, i.min, i.supplier, i.code, i.link]));
      else if (coll === "bom") rows = [["Modelo", "ID", "Item", "Qtd por máquina"]].concat(DB.all("bom").map((b) => [modelName(b.model), b.item, itemDesc(b.item), b.qty]));
      else if (coll === "suppliers") rows = [["Nome", "Tipo", "Contato", "Telefone", "WhatsApp", "E-mail", "Site", "CNPJ", "Cidade", "Prazo/pagamento", "Observações"]].concat(DB.all("suppliers").map((x) => [x.name, x.type, x.contact, x.phone, x.whatsapp, x.email, x.site, x.doc, x.city, x.terms, x.notes]));
      else if (coll === "purchases") rows = [["Nº", "Item", "Qtd", "Fornecedor", "Status", "Pedido em", "Previsão", "Recebido", "Valor unit."]].concat(DB.all("purchases").map((p) => [p.number, itemDesc(p.item), p.qty, p.supplier, p.status, fmtD(p.orderDate), fmtD(p.eta), fmtD(p.receivedDate), p.price]));
      else if (coll === "maint") rows = [["OS", "Data", "Máquina", "Nº cliente", "Cliente", "Tipo", "Status", "Garantia", "Problema", "Serviço", "Peças", "Técnico", "Horas", "Custo", "Próxima preventiva"]].concat(DB.all("maint").map((x) => { const m = DB.get("machines", x.machine) || {}; return [x.number, fmtD(x.date), m.number, clientCode(m.client), clientName(m.client), x.type, x.status, x.warranty ? "sim" : "", x.problem, x.service, x.parts, x.tech, x.hours, x.cost, fmtD(x.nextDate)]; }));
      else if (coll === "docs") rows = [["Título", "Tipo", "Modelo", "Versão", "Arquivos", "Clientes", "Máquinas"]].concat(DB.all("docs").map((d) => [d.title, d.type, d.model ? modelName(d.model) : "", d.version, (d.files || []).map((f) => f.name).join(" | "), (d.clients || []).map((c) => clientCode(c) + " " + clientName(c)).join(" | "), (d.machines || []).map((id) => (DB.get("machines", id) || {}).number).join(" | ")]));
      else { const all = DB.all(coll); const keys = [...new Set(all.flatMap((o) => Object.keys(o)))].filter((k) => !k.startsWith("_")); rows = [keys].concat(all.map((o) => keys.map((k) => o[k]))); }
      downloadFile(`${coll}_${today()}.csv`, csv(rows), "text/csv");
    },
    resetLocal() { if (confirm("Apagar TODOS os dados deste navegador e recarregar da planilha original?")) DB.resetLocal(); },
  });
  window.$$ = $$; window.$ = $; window.route = route;

  $("#modal").addEventListener("click", (e) => { if (e.target.id === "modal") closeModal(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeModal(); });
  // atualização automática no modo compartilhado
  setInterval(async () => { if (DB.mode === "supabase" && DB.user && $("#modal").classList.contains("hidden") && !document.activeElement.matches("input,textarea,select")) { await DB.reload(); route(); } }, 60000);

  // aviso de versão nova do site
  let siteVer = null;
  async function checkVer() {
    try {
      const v = (await (await fetch("version.txt?t=" + Date.now(), { cache: "no-store" })).text()).trim();
      if (!/^\d+$/.test(v)) return;
      if (siteVer === null) siteVer = v;
      else if (v !== siteVer && !$("#newver")) document.body.insertAdjacentHTML("beforeend", `<div id="newver" class="newver">Saiu uma atualização do site. <button class="btn sm primary" onclick="location.reload()">Atualizar agora</button></div>`);
    } catch (e) {}
  }
  checkVer(); setInterval(checkVer, 120000);
  // ao entrar, avisa quem compra se há máquina sem material
  let matWarned = false;
  function warnMat() {
    if (matWarned || !DB.user || !can("compras")) return;
    matWarned = true;
    const n = materialAlerts().filter((a) => a.falta.length).length;
    if (n) setTimeout(() => toast(`⚠️ ${n} máquina(s) para produzir sem material — veja em Compras`, 8000), 600);
  }

  document.addEventListener("click", (e) => { if (document.body.classList.contains("nav-open") && !e.target.closest(".side,.menu-btn")) document.body.classList.remove("nav-open"); });
  DB.init().then(() => { route(); warnMat(); }).catch((e) => { $("#app").innerHTML = `<div class="card err">Erro ao iniciar: ${esc(e.message)}</div>`; });
})();
