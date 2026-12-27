// 集計ツール（tool.html）と発表ツール（present.html）で共通の処理：端末への保存・ログイン・通信。
// 接続先の SB_URL / SB_KEY は、それぞれの HTML で定義する。
const ALPHA = "ABCDEFGHIJKLMNOP";
const _LS = {
  get(key) {
    try {
      return localStorage.getItem(key);
    } catch (e) {
      return null;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(key, value);
    } catch (e) {}
  },
  remove(key) {
    try {
      localStorage.removeItem(key);
    } catch (e) {}
  },
};
const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const _wait = (ms) => new Promise((done) => setTimeout(done, ms));

// 同じターンの集計ログが重複して残っていても、最後に保存したものだけを使う（rows は保存した順）
function latestLogs(rows) {
  return Object.values(Object.fromEntries((rows || []).map((row) => [row.period, row])));
}

// ─── ログイン ───
// ログインの有効期限は1時間。切れる前に更新用の鍵（amida_rt）で延長し、公演の途中で読み書きが拒否されないようにする。
// 両ツールは同じブラウザなら localStorage のログインを共有する。
function readToken(token) {
  try {
    const b64 = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"),
      { email, exp } = JSON.parse(atob(b64));
    return { email: email || "", exp: exp ? 1e3 * exp : Infinity };
  } catch (e) {
    return null;
  }
}
function loginError() {
  return Object.assign(new Error("ログインの有効期限が切れています。ログインし直してください"), { login: !0 });
}
function networkError(e) {
  return Object.assign(new Error("通信できませんでした（" + e.message + "）"), { network: !0 });
}
const _AUTH = {
  token: null,
  email: null,
  approved: !1,
  isAdmin: !1,
  pending: !1,
  rejected: !1,
  needsLogin: !1, // 延長できず、ログインし直すしかない
  popupDone: !1, // ログインし直すために開いた画面で、ログインが済んだ
  _refreshing: null,
  _trusted: null, // 受け取ったばかりのログイン。端末の時計がずれていても期限切れとみなさない
  async init() {
    if (location.hash.includes("access_token=")) {
      const hash = new URLSearchParams(location.hash.slice(1));
      this._store(hash.get("access_token"), hash.get("refresh_token"));
      history.replaceState(null, "", location.pathname + location.search);
      const popup = +_LS.get("amida_login_popup");
      _LS.remove("amida_login_popup");
      if (Date.now() - popup < 6e5) {
        this.popupDone = !0;
        window.close();
        return;
      }
    } else this._adopt(_LS.get("amida_at"));
    if (this.token && this.expiresWithin(6e4) && "denied" === (await this.refresh())) this._clear();
    if (!this.email) return;
    // 前回この端末で承認を確認できていれば、通信を待たずに始めて裏で確認し直す
    const ok = this._cachedApproval();
    if (ok) ((this.approved = !0), (this.isAdmin = ok.admin), this.checkApproval().then(_renderAuthGate));
    else await this.checkApproval();
    // 発表の直前に待たせないよう、期限の10分前になったら裏で延長しておく
    setInterval(() => this.token && !this.needsLogin && this.expiresWithin(6e5) && this.refresh(), 6e4);
  },
  _adopt(token) {
    const info = token && readToken(token);
    if (!info) return !1;
    this.token = token;
    this.email = info.email;
    return !0;
  },
  _store(token, refreshToken) {
    if (!this._adopt(token)) return;
    this._trusted = token;
    _LS.set("amida_at", token);
    refreshToken && _LS.set("amida_rt", refreshToken);
  },
  _clear() {
    ["amida_at", "amida_rt", "amida_ok"].forEach(_LS.remove);
    this.token = this.email = null;
  },
  expiresWithin(ms) {
    return this.token !== this._trusted && readToken(this.token).exp - Date.now() < ms;
  },
  // ログインを延長する。"ok" / "denied"（ログインし直しが必要） / "offline"（通信できなかった）
  refresh() {
    // 延長の鍵は1回しか使えないので、別の画面と同時に使わないよう順番に行う
    const run = () => this._refresh().catch(() => "offline"),
      locks = navigator.locks;
    return (this._refreshing ||= (locks ? locks.request("amida.auth", run) : run()).finally(() => {
      this._refreshing = null;
    }));
  },
  async _refresh() {
    // 待っている間に別の画面が延長していたら、それを使う
    const saved = _LS.get("amida_at");
    if (saved && saved !== this.token && readToken(saved)?.email === this.email) {
      this._adopt(saved);
      if (!this.expiresWithin(6e4)) return (this._setNeedsLogin(!1), "ok");
    }
    const refreshToken = _LS.get("amida_rt");
    if (!refreshToken) return (this._setNeedsLogin(!0), "denied");
    const { res, body } = await _fetchText(SB_URL + "/auth/v1/token?grant_type=refresh_token", {
      method: "POST",
      headers: { apikey: SB_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({ refresh_token: refreshToken }),
    });
    if (res.ok) {
      const data = JSON.parse(body);
      this._store(data.access_token, data.refresh_token);
      this._setNeedsLogin(!1);
      return "ok";
    }
    // 混雑やサーバーの不調なら、あとでもう一度試す
    if (429 === res.status || res.status >= 500) return "offline";
    // 別の画面が延長した直後は、新しい鍵がこの画面に届くまで少し遅れることがある
    await _wait(500);
    if (_LS.get("amida_rt") !== refreshToken) return this._refresh();
    return (this._setNeedsLogin(!0), "denied");
  },
  _setNeedsLogin(needs) {
    if (this.needsLogin === needs) return;
    this.needsLogin = needs;
    _renderLoginBanner();
    needs || window.dispatchEvent(new Event("amida:login"));
  },
  _cachedApproval() {
    try {
      const saved = JSON.parse(_LS.get("amida_ok"));
      return saved && saved.email === this.email ? saved : null;
    } catch (e) {
      return null;
    }
  },
  async checkApproval() {
    if (!this.email) return;
    let rows;
    try {
      const { res, body } = await sbRequest(
        `user_approvals?email=eq.${encodeURIComponent(this.email.toLowerCase())}&select=*`,
      );
      if (!res.ok) return;
      rows = JSON.parse(body);
    } catch (e) {
      return; // 確認できなかっただけなので、今の状態のまま続ける
    }
    const row = rows[0] || {};
    this.approved = "approved" === row.status;
    this.pending = "pending" === row.status;
    this.rejected = "rejected" === row.status;
    this.isAdmin = !!row.is_admin && this.approved;
    if (this.approved) _LS.set("amida_ok", JSON.stringify({ email: this.email, admin: this.isAdmin }));
    else _LS.remove("amida_ok");
  },
  _loginUrl() {
    const back = location.origin + location.pathname;
    return `${SB_URL}/auth/v1/authorize?provider=google&redirect_to=${encodeURIComponent(back)}`;
  },
  signIn() {
    location.href = this._loginUrl();
  },
  // 入力中の内容や発表中のスライドを失わないよう、別の画面でログインし直す
  signInAgain() {
    _LS.set("amida_login_popup", Date.now());
    window.open(this._loginUrl(), "_blank") ||
      alert("ログイン画面を開けませんでした。ブラウザのポップアップを許可してから、もう一度押してください。");
  },
  signOut() {
    this._clear();
    location.reload();
  },
  async apply() {
    try {
      const { res, body } = await sbRequest("user_approvals", {
        method: "POST",
        body: JSON.stringify({ email: this.email.toLowerCase(), status: "pending" }),
      });
      if (!res.ok && 409 !== res.status) throw new Error(res.status + " " + body);
      this.pending = !0;
      _renderAuthGate();
    } catch (e) {
      alert("申請に失敗しました: " + e.message);
    }
  },
};
// 別の画面でログインや延長が済んだら、この画面でも使う
window.addEventListener("storage", (e) => {
  if ("amida_at" !== e.key || !e.newValue || !_AUTH.token) return;
  if (readToken(e.newValue)?.email !== _AUTH.email) return;
  _AUTH._adopt(e.newValue);
  _AUTH._trusted = e.newValue;
  _AUTH._setNeedsLogin(!1);
});
function _renderLoginBanner() {
  let e = document.getElementById("loginBanner");
  if (!e) {
    e = document.createElement("div");
    e.id = "loginBanner";
    e.style.cssText =
      "position:fixed;left:50%;top:12px;transform:translateX(-50%);width:max-content;max-width:94vw;z-index:9500;padding:10px 14px;border:1.5px solid var(--red);border-radius:8px;background:var(--bg1);color:var(--text0);font-size:13px;line-height:1.6;box-shadow:0 6px 24px rgba(0,0,0,.6)";
    e.innerHTML =
      '<b style="color:var(--red)">ログインの有効期限が切れました。</b>この画面の内容は残っています。<button class="auth-btn primary" style="padding:5px 14px;font-size:13px" onclick="_AUTH.signInAgain()">ログインし直す</button>';
    document.body.append(e);
  }
  e.style.display = _AUTH.needsLogin ? "block" : "none";
}
function _renderAuthGate() {
  const box = document.querySelector("#authGate .auth-box"),
    badge = document.getElementById("authUserBadge"),
    button = (label, action, cls = "") => `<button class="auth-btn ${cls}" onclick="${action}">${label}</button>`,
    other = button("別アカウントでログイン", "_AUTH.signOut()"),
    email = `<p class="email">${esc(_AUTH.email)}</p>`;
  document.body.classList.toggle("auth-ok", _AUTH.approved);
  if (_AUTH.approved) {
    if (!badge) return;
    badge.style.display = "inline-flex";
    badge.className = "auth-user-badge" + (_AUTH.isAdmin ? " admin" : "");
    badge.innerHTML = `<span>${_AUTH.isAdmin ? "👑 " : ""}${esc(_AUTH.email)}</span><button onclick="_AUTH.signOut()" title="サインアウト">✕</button>`;
  } else if (_AUTH.popupDone)
    box.innerHTML = "<h1>ログインしました</h1><p>この画面を閉じて、元の画面に戻ってください。</p>";
  else if (!_AUTH.email)
    box.innerHTML = `<h1>${esc(document.title)}</h1>
      <p>このツールを使用するには<br><b>承認された Google アカウント</b>でログインしてください。</p>
      ${button('<span class="auth-gicon"></span>Google でログイン', "_AUTH.signIn()", "primary")}
      <p style="font-size:11px;color:var(--text2);margin-top:14px">初回はログイン後に承認申請が必要です</p>`;
  else if (_AUTH.rejected)
    box.innerHTML = `<h1>承認が却下されました</h1>${email}
      <p>管理者により申請が却下されています。<br>別のアカウントでログインし直すか、管理者にお問い合わせください。</p>${other}`;
  else if (_AUTH.pending)
    box.innerHTML = `<h1>承認待ち</h1>${email}
      <p>申請を受け付けました。管理者の承認をお待ちください。<br>承認後、再度アクセスすると利用できます。</p>
      ${button("再読み込み", "location.reload()")}${other}`;
  else
    box.innerHTML = `<h1>アクセス申請</h1><p>ログイン中:</p>${email}
      <p>このツールを使用するには管理者の承認が必要です。<br>下のボタンから申請してください。</p>
      ${button("承認を申請する", "_AUTH.apply()", "primary")}${other}`;
}

// ─── 通信 ───
// 電波の悪い場所で返事のないまま待ち続けないよう、timeout ミリ秒で打ち切る（0 なら打ち切らない）
async function _fetchText(url, { timeout = 15e3, ...opts } = {}) {
  const abort = new AbortController(),
    timer = timeout ? setTimeout(() => abort.abort(), timeout) : 0;
  try {
    const res = await fetch(url, { ...opts, signal: abort.signal });
    return { res, body: await res.text() };
  } catch (e) {
    throw Object.assign(networkError(e), { timedOut: abort.signal.aborted });
  } finally {
    clearTimeout(timer);
  }
}
// データベースへの通信。ログインの期限が切れていたら延長してから送り、それでも拒否されたら延長して1回だけやり直す
async function sbRequest(path, { headers, ...opts } = {}) {
  const extend = async () => {
      const result = await _AUTH.refresh();
      if ("denied" === result) throw loginError();
      if ("offline" === result) throw networkError(new Error("ログインを延長できませんでした"));
    },
    send = () =>
      _fetchText(SB_URL + "/rest/v1/" + path, {
        ...opts,
        headers: {
          apikey: SB_KEY,
          Authorization: "Bearer " + (_AUTH.token || SB_KEY),
          "Content-Type": "application/json",
          Prefer: "return=representation",
          ...headers,
        },
      });
  if (_AUTH.token && _AUTH.expiresWithin(3e4)) await extend();
  let reply;
  try {
    reply = await send();
  } catch (e) {
    // 読み込みは何度送っても影響がないので、一瞬の途切れなら自動でやり直す
    if (e.timedOut || (opts.method && "GET" !== opts.method)) throw e;
    await _wait(800);
    reply = await send();
  }
  if (401 === reply.res.status && _AUTH.token) {
    _AUTH._trusted = null;
    await extend();
    reply = await send();
    if (401 === reply.res.status) throw loginError();
  }
  return reply;
}
