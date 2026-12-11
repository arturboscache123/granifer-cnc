// Camada de dados: modo LOCAL (localStorage) ou SUPABASE (compartilhado).
(function () {
  const CFG = window.RBI_CONFIG || {};
  const LS_KEY = "rbi_db_v1";
  const COLLS = ["meta", "users", "models", "items", "bom", "templates", "clients", "machines", "purchases", "moves", "log", "photos", "docs", "maint", "suppliers", "appts"];

  const DB = {
    mode: CFG.SUPABASE_URL && CFG.SUPABASE_ANON_KEY && !/COLE_AQUI/.test(CFG.SUPABASE_ANON_KEY) ? "supabase" : "local",
    data: {},
    user: null,
    sb: null,
    onChange: null,

    async init() {
      COLLS.forEach((c) => (this.data[c] = {}));
      if (this.mode === "supabase") {
        this.sb = window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY);
        const { data } = await this.sb.auth.getSession();
        if (data.session) await this._afterSupabaseLogin(data.session.user.email);
      } else {
        const raw = localStorage.getItem(LS_KEY);
        if (raw) {
          try { Object.assign(this.data, JSON.parse(raw)); } catch (e) { console.error(e); }
        }
        COLLS.forEach((c) => (this.data[c] = this.data[c] || {}));
        await this.seedIfEmpty();
        const sid = sessionStorage.getItem("rbi_uid") || localStorage.getItem("rbi_uid");
        if (sid && this.data.users[sid]) this.user = this.data.users[sid];
      }
    },

    // ---------- leitura ----------
    all(coll) { return Object.values(this.data[coll] || {}); },
    get(coll, id) { return (this.data[coll] || {})[id]; },

    // ---------- escrita ----------
    async put(coll, obj) {
      if (!obj.id) obj.id = uid();
      obj._upd = new Date().toISOString();
      obj._by = this.user ? this.user.name : "";
      this.data[coll][obj.id] = obj;
      if (this.mode === "supabase") {
        const { error } = await this.sb.from("records").upsert({
          coll, id: obj.id, data: obj, updated_at: obj._upd, updated_by: obj._by,
        });
        if (error) { alert("Erro ao salvar no servidor: " + error.message); throw error; }
      } else this._persist();
      return obj;
    },
    async putMany(coll, arr) {
      if (this.mode === "supabase") {
        const now = new Date().toISOString();
        const rows = arr.map((o) => {
          if (!o.id) o.id = uid();
          o._upd = now; o._by = this.user ? this.user.name : "";
          this.data[coll][o.id] = o;
          return { coll, id: o.id, data: o, updated_at: now, updated_by: o._by };
        });
        for (let i = 0; i < rows.length; i += 500) {
          const { error } = await this.sb.from("records").upsert(rows.slice(i, i + 500));
          if (error) { alert("Erro ao salvar: " + error.message); throw error; }
        }
      } else {
        arr.forEach((o) => { if (!o.id) o.id = uid(); this.data[coll][o.id] = o; });
        this._persist();
      }
    },
    async del(coll, id) {
      delete this.data[coll][id];
      if (this.mode === "supabase") {
        const { error } = await this.sb.from("records").delete().eq("coll", coll).eq("id", id);
        if (error) alert("Erro ao excluir: " + error.message);
      } else this._persist();
    },
    async log(text, ref) {
      const e = { id: uid(), at: new Date().toISOString(), user: this.user ? this.user.name : "", text, ref: ref || "" };
      await this.put("log", e);
    },
    _persist() { localStorage.setItem(LS_KEY, JSON.stringify(this.data)); },

    // ---------- recarregar (modo compartilhado) ----------
    async reload() {
      if (this.mode !== "supabase") return;
      const fresh = {}; COLLS.forEach((c) => (fresh[c] = {}));
      let from = 0;
      for (;;) {
        const { data, error } = await this.sb.from("records").select("coll,id,data").range(from, from + 999);
        if (error) { console.error(error); return; }
        data.forEach((r) => { if (fresh[r.coll]) fresh[r.coll][r.id] = r.data; });
        if (data.length < 1000) break;
        from += 1000;
      }
      this.data = fresh;
    },

    // ---------- login ----------
    async login(login, pass) {
      if (this.mode === "supabase") {
        const { data, error } = await this.sb.auth.signInWithPassword({ email: login.trim(), password: pass });
        if (error) throw new Error("E-mail ou senha inválidos");
        await this._afterSupabaseLogin(data.user.email);
        return this.user;
      }
      const h = await hash(pass);
      const u = this.all("users").find((x) => x.login.toLowerCase() === login.trim().toLowerCase() && x.active !== false);
      if (!u || u.passHash !== h) throw new Error("Usuário ou senha inválidos");
      this.user = u;
      sessionStorage.setItem("rbi_uid", u.id);
      return u;
    },
    async _afterSupabaseLogin(email, meta) {
      await this.reload();
      email = email.toLowerCase();
      let u = this.all("users").find((x) => (x.login || "").toLowerCase() === email);
      if (!u) {
        // ninguém cadastrado ainda? o primeiro a entrar vira administrador
        const { data: vazio } = await this.sb.rpc("rbi_sem_usuarios");
        if (vazio === true) {
          u = { id: uid(), name: (meta && meta.name) || email.split("@")[0], login: email, role: "admin", active: true };
          this.user = u;
          await this.put("users", u);
          await this.reload();
          await this.seedIfEmpty();
        } else {
          // cadastro novo: fica aguardando aprovação do administrador
          const p = { id: uid(), name: (meta && meta.name) || email.split("@")[0], login: email, role: "pendente", active: false, requestedAt: new Date().toISOString() };
          this.user = p;
          await this.put("users", p).catch(() => {});
          this.user = null;
          await this.sb.auth.signOut();
          throw new Error("Cadastro recebido! Aguarde o administrador liberar o seu acesso.");
        }
      }
      if (u.role === "pendente" || u.active === false) {
        this.user = null;
        await this.sb.auth.signOut();
        throw new Error(u.role === "pendente" ? "Seu cadastro ainda está aguardando aprovação do administrador." : "Seu acesso está desativado. Fale com o administrador.");
      }
      this.user = u;
      if (!this.get("meta", "seed")) await this.seedIfEmpty();
    },
    async signUp(name, email, pass) {
      const { data, error } = await this.sb.auth.signUp({ email: email.trim(), password: pass, options: { data: { name } } });
      if (error) throw new Error(/registered|exists/i.test(error.message) ? "Este e-mail já tem cadastro. Use “Entrar”." : /signups? not allowed|disabled/i.test(error.message) ? "O cadastro pelo site está desligado no Supabase (Allow new users to sign up)." : error.message);
      if (!data.session) return "confirmar";
      await this._afterSupabaseLogin(data.user.email, { name });
      return "ok";
    },
    // administrador define a senha de outra pessoa (cria a conta de acesso se ainda não existir)
    async adminSetPassword(email, pass, name) {
      if (this.mode !== "supabase") return;
      const { data, error } = await this.sb.rpc("rbi_definir_senha", { p_email: email, p_senha: pass });
      if (error) throw new Error(error.message);
      if (data === "ok") return "alterada";
      const tmp = window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: "rbi_tmp_signup" } });
      const r = await tmp.auth.signUp({ email: email.trim(), password: pass, options: { data: { name } } });
      if (r.error) throw new Error(/signups? not allowed|disabled/i.test(r.error.message) ? "O cadastro de contas está desligado no Supabase." : r.error.message);
      return "criada";
    },
    async logout() {
      this.user = null;
      sessionStorage.removeItem("rbi_uid"); localStorage.removeItem("rbi_uid");
      if (this.mode === "supabase") await this.sb.auth.signOut();
    },
    async setPassword(user, pass) {
      if (this.mode === "supabase") {
        const { error } = await this.sb.auth.updateUser({ password: pass });
        if (error) throw error;
        return;
      }
      user.passHash = await hash(pass);
      await this.put("users", user);
    },

    // ---------- dados iniciais (da planilha) ----------
    async seedIfEmpty() {
      if (this.get("meta", "seed")) return;
      const S = window.RBI_SEED || { items: [], bom: [] };
      await this.putMany("models", [
        { id: "slim", name: "Slim", desc: "Máquina menor", prefix: "SL", color: "#2563eb", active: true },
        { id: "master", name: "Master", desc: "Máquina maior", prefix: "MS", color: "#9333ea", active: true },
      ]);
      await this.putMany("items", S.items.map((i) => ({ ...i })));
      await this.putMany("bom", S.bom.map((b) => ({ id: b.model + "_" + b.item, ...b })));
      const tpls = [];
      ["slim", "master"].forEach((m) =>
        Object.entries(DEFAULT_CHECKLISTS).forEach(([stage, items]) =>
          tpls.push({ id: m + "_" + stage, model: m, stage, items: items.slice() })));
      await this.putMany("templates", tpls);
      if (this.mode === "local" && this.all("users").length === 0) {
        await this.putMany("users", [
          { id: "u_admin", name: "Administrador", login: "admin", role: "admin", active: true, passHash: await hash("admin123") },
          { id: "u_rafael", name: "Rafael", login: "rafael", role: "estrutura", active: true, passHash: await hash("rafael123") },
          { id: "u_victor", name: "Victor", login: "victor", role: "compras", active: true, passHash: await hash("victor123") },
        ]);
      }
      await this.put("meta", { id: "seed", at: new Date().toISOString() });
      await this.put("meta", { id: "counters", machine: 0, client: 0, purchase: 0 });
    },

    // ---------- fotos ----------
    // local: IndexedDB do navegador · supabase: Storage, bucket "fotos" (privado)
    _urls: {},
    async putPhotoBlob(path, blob) {
      if (this.mode === "supabase") {
        const { error } = await this.sb.storage.from(bucketFor(path)).upload(path, blob, { contentType: blob.type || "application/octet-stream", upsert: true });
        if (error) { alert("Erro ao enviar arquivo: " + error.message + (/size|large/i.test(error.message) ? " (arquivo grande demais para o plano do Supabase)" : "")); throw error; }
      } else await idbOp("readwrite", (st) => st.put(blob, path));
    },
    async photoURL(path) {
      if (this._urls[path]) return this._urls[path];
      let url = "";
      if (this.mode === "supabase") {
        const { data } = await this.sb.storage.from(bucketFor(path)).createSignedUrl(path, 3600 * 6);
        url = data ? data.signedUrl : "";
      } else {
        const blob = await idbOp("readonly", (st) => st.get(path));
        url = blob ? URL.createObjectURL(blob) : "";
      }
      if (url) this._urls[path] = url;
      return url;
    },
    async getPhotoBlob(path) {
      if (this.mode === "supabase") { const { data } = await this.sb.storage.from(bucketFor(path)).download(path); return data; }
      return idbOp("readonly", (st) => st.get(path));
    },
    async delPhotoBlob(path) {
      delete this._urls[path];
      if (this.mode === "supabase") await this.sb.storage.from(bucketFor(path)).remove([path]);
      else await idbOp("readwrite", (st) => st.delete(path));
    },

    async exportJSON(withPhotos) {
      const out = { app: "rbi", version: 2, exported: new Date().toISOString(), data: this.data };
      if (withPhotos) {
        out.photoData = {};
        const paths = this.all("photos").map((x) => x.path)
          .concat(...this.all("docs").map((d) => (d.files || []).map((f) => f.path)))
          .concat(...this.all("maint").map((d) => (d.files || []).map((f) => f.path)));
        for (const path of paths) {
          const b = await this.getPhotoBlob(path).catch(() => null);
          if (b) out.photoData[path] = await new Promise((r) => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(b); });
        }
      }
      return JSON.stringify(out);
    },
    async importJSON(txt) {
      const j = JSON.parse(txt);
      if (!j.data) throw new Error("Arquivo inválido");
      for (const c of COLLS) {
        if (c === "users" && this.mode === "supabase") continue;
        const arr = Object.values(j.data[c] || {});
        if (arr.length) await this.putMany(c, arr);
      }
      for (const [path, dataUrl] of Object.entries(j.photoData || {})) {
        const blob = await (await fetch(dataUrl)).blob();
        await this.putPhotoBlob(path, blob);
      }
    },
    async resetLocal() { localStorage.removeItem(LS_KEY); indexedDB.deleteDatabase("rbi_fotos"); location.reload(); },
  };

  const DEFAULT_CHECKLISTS = {
    material: [
      "Conferir lista de material elétrico separada para esta máquina",
      "Conferir material mecânico (redutores, esteira porta-cabo)",
      "Conferir sanfonas do modelo correto",
      "Conferir cabos de servo do comprimento correto (Slim 10 m / Master 15 m)",
      "Registrar faltas na aba Compras",
    ],
    estrutura: [
      "Base / mesa soldada e esquadrejada",
      "Pintura concluída",
      "Guias lineares eixo X alinhadas",
      "Cremalheiras / transmissão instaladas",
      "Pórtico (eixo Y) montado e alinhado",
      "Eixo Z montado",
      "Redutores planetários montados",
      "Esteira porta-cabo instalada",
      "Sanfonas instaladas",
      "Suportes de fim de curso e sensores fixados",
      "Teste de movimentação manual dos eixos",
      "Fotos da estrutura pronta",
    ],
    eletrica: [
      "Painel montado na almofada (disjuntores, contatores, trilhos)",
      "Fontes 24 V instaladas e testadas",
      "CLP + expansões + IHM instalados",
      "Drivers e motores ligados",
      "Sensores indutivos e fins de curso ligados",
      "Botões, emergência e relé de segurança",
      "Inversor e motor do spindle",
      "Ventiladores e filtros do painel",
      "Aterramento conferido",
      "Anilhas / identificação dos cabos",
      "Programa carregado e backup no pendrive",
    ],
    testes: [
      "Referenciamento (home) dos eixos X, Y, Z",
      "Teste de emergência e fins de curso",
      "Teste do spindle / rotação",
      "Teste do sensor probe",
      "Teste da válvula de água",
      "Teste do controle remoto",
      "Corte de teste aprovado",
      "Fotos e vídeo da máquina funcionando",
    ],
    expedicao: [
      "Número do cliente e da máquina na etiqueta",
      "Plaqueta com número de série fixada",
      "Manual / documentação / esquema elétrico",
      "Pendrive com backup do programa",
      "Controle remoto e acessórios",
      "Eixos travados para transporte",
      "Nota fiscal emitida",
      "Fotos da carga no caminhão",
    ],
    instalacao: [
      "Volumes conferidos no cliente (check-in)",
      "Máquina posicionada e nivelada",
      "Tensão e rede elétrica do cliente conferidas",
      "Aterramento do cliente conferido",
      "Teste de funcionamento completo",
      "Treinamento do operador",
      "Termo de entrega assinado",
      "Garantia explicada ao cliente",
      "Fotos da instalação",
    ],
  };
  DB.DEFAULT_CHECKLISTS = DEFAULT_CHECKLISTS;

  // documentos e manutenções vão para o bucket "arquivos"; fotos dos checklists para "fotos"
  function bucketFor(path) { return /^(doc|man)\//.test(path) ? "arquivos" : "fotos"; }
  function idb() {
    return new Promise((res, rej) => {
      const r = indexedDB.open("rbi_fotos", 1);
      r.onupgradeneeded = () => r.result.createObjectStore("f");
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    });
  }
  async function idbOp(mode, fn) {
    const db = await idb();
    return new Promise((res, rej) => {
      const tx = db.transaction("f", mode); const req = fn(tx.objectStore("f"));
      tx.oncomplete = () => res(req && req.result); tx.onerror = () => rej(tx.error);
    });
  }
  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
  async function hash(s) {
    const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("rbi::" + s));
    return Array.from(new Uint8Array(b)).map((x) => x.toString(16).padStart(2, "0")).join("");
  }
  DB.uid = uid;
  window.DB = DB;
})();
