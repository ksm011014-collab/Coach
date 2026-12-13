let authRefreshPending = null;
let authSessionGeneration = 0;
let loginPending = false;

async function api(path, options = {}, allowRefresh = true) {
  const requestToken = state.token;
  const headers = { "Content-Type": "application/json", ...(options.headers || {}) };
  if (state.token) headers.Authorization = `Bearer ${state.token}`;
  let response;
  try { response = await platformApiFetch(path, { ...options, headers }); }
  catch (error) {
    if (error.name === 'AbortError') throw error;
    const failure = new Error(t('서버 응답을 받지 못했습니다. 연결을 확인하고 다시 시도해주세요.'));
    failure.userMessage = failure.message;
    throw failure;
  }
  const payload = await response.json().catch(() => ({}));
  if (response.status === 401 && allowRefresh && state.refreshToken && !path.startsWith("/auth/")) {
    if (state.token === requestToken) await refreshAuthSession();
    return api(path, options, false);
  }
  if (!response.ok) {
    const error = new Error(BoxingI18n.error(payload.error, response.status));
    error.status = response.status;
    error.userMessage = error.message;
    throw error;
  }
  return payload;
}

async function refreshAuthSession() {
  if (authRefreshPending) return authRefreshPending;
  authRefreshPending = performAuthRefresh();
  try { return await authRefreshPending; }
  finally { authRefreshPending = null; }
}

async function performAuthRefresh() {
  const generation = authSessionGeneration;
  const refreshToken = state.refreshToken;
  if (!refreshToken) throw new Error(t("다시 로그인해주세요."));
  const response = await fetch("/api/auth/refresh", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ refresh_token: refreshToken }),
  });
  const payload = await response.json().catch(() => ({}));
  if (generation !== authSessionGeneration) throw new Error(t("로그인 상태가 변경되었습니다."));
  if (!response.ok || !payload.token) {
    if ([400, 401, 403].includes(response.status)) await clearAuthSession();
    throw new Error(BoxingI18n.error(payload.error, response.status));
  }
  await applyAuthSession(payload);
}

async function applyAuthSession(payload) {
  authSessionGeneration += 1;
  state.token = payload.token;
  state.refreshToken = payload.refresh_token || state.refreshToken || null;
  state.tokenExpiresAt = Date.now() + Number(payload.expires_in || 3600) * 1000;
  await authSessionStorage.save({
    token: state.token,
    refreshToken: state.refreshToken || "",
    expiresAt: state.tokenExpiresAt,
  });
}

async function clearAuthSession() {
  window.LoginIntro?.stop();
  window.RoundCoach?.clear();
  window.MotionSession?.clear();
  state.pendingSessionEnd = null;
  authSessionGeneration += 1;
  state.token = null;
  state.refreshToken = null;
  state.tokenExpiresAt = 0;
  await authSessionStorage.clear();
}

async function logoutAuthSession() {
  if (authRefreshPending) await authRefreshPending;
  try {
    await api("/auth/logout", { method: "POST", body: "{}" }, false);
  } catch (error) {
    if (error.status !== 401) throw error;
    if (state.refreshToken) {
      await refreshAuthSession();
      await api("/auth/logout", { method: "POST", body: "{}" }, false);
    }
  }
  await clearAuthSession();
}

function localizedApiError(status) {
  if (status === 401) return t("로그인이 필요합니다.");
  if (status === 403) return t("이 작업을 수행할 권한이 없습니다.");
  if (status === 503) return t("중앙 서버에 연결할 수 없습니다. 인터넷 연결을 확인해주세요.");
  return t("요청을 처리하지 못했습니다.");
}

async function login(username, password) {
  if (loginPending) return;
  loginPending = true;
  const transition = window.LoginIntro?.enter();
  try {
    const payload = await api("/auth/login", {
      method: "POST",
      body: JSON.stringify({ username, password }),
    });
    await applyAuthSession(payload);
    await hydrate({ transition: transition || false });
  } catch (error) {
    window.LoginIntro?.stop();
    throw error;
  } finally { loginPending = false; }
}

async function signup(form) {
  const body = Object.fromEntries(form.entries());
  if (body.email_local !== undefined) {
    const domain = body.email_domain === "custom" ? body.email_custom : body.email_domain;
    body.email = `${String(body.email_local || "").trim()}@${String(domain || "").trim()}`;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email)) throw new Error(t("올바른 이메일 주소를 입력하세요."));
    delete body.email_local;
    delete body.email_domain;
    delete body.email_custom;
  }
  if (body.birth_year !== undefined) {
    body.birthdate = signupBirthdate(body.birth_year, body.birth_month, body.birth_day);
    delete body.birth_year;
    delete body.birth_month;
    delete body.birth_day;
  }
  body.role = body.signup_role || "MEMBER";
  delete body.signup_role;
  body.username = normalizeUsername(body.username);
  body.center_code = normalizeCenterCode(body.center_code);
  if (state.usernameChecked !== body.username) {
    throw new Error(t("아이디 중복 확인을 먼저 해주세요."));
  }
  if (body.role === "OWNER" && !String(body.center_name || "").trim()) {
    throw new Error(t("관리자 가입은 센터명이 필요합니다."));
  }
  if (body.role === "MEMBER" && !body.center_code) {
    throw new Error(t("회원 가입은 센터 코드가 필요합니다."));
  }
  if (body.password !== body.password_confirm) {
    throw new Error(t("비밀번호 확인이 일치하지 않습니다."));
  }
  if (!isValidPassword(body.password)) {
    throw new Error(t("비밀번호는 특수문자를 포함해 8자리 이상이어야 합니다."));
  }
  const payload = await api("/auth/signup", {
    method: "POST",
    body: JSON.stringify(body),
  });
  await applyAuthSession(payload);
  await hydrate();
}

async function hydrate({ transition = false } = {}) {
  if (!state.token) return renderLoggedOut();
  try {
    const me = await api("/me");
    state.user = me.user;
    state.profile = me.profile;
    syncCenterFromAccount();
    const members = await api("/members");
    const sessions = await api("/sessions");
    state.members = members.members;
    state.sessions = sessions.sessions;
    state.accounts = [];
    if (roleCanManageAccounts(state.user.role)) {
      const accounts = await api("/admin/accounts");
      state.accounts = accounts.accounts;
    }
    if (state.user.role === "PLATFORM_ADMIN") {
      const [centers, auditLogs] = await Promise.all([
        api("/admin/centers"),
        api("/admin/audit-logs?limit=100"),
      ]);
      state.platformCenters = centers.centers || [];
      state.platformAuditLogs = auditLogs.audit_logs || [];
      if (!state.selectedPlatformCenterId && state.platformCenters.length) {
        state.selectedPlatformCenterId = state.platformCenters[0].id;
      }
      if (state.selectedPlatformCenterId) {
        const flags = await api(`/admin/centers/${state.selectedPlatformCenterId}/features`);
        state.platformFeatureFlags = flags.feature_flags || [];
      }
    }
    state.localRecordings = await loadLocalRecordings();
    if (transition && window.LoginIntro) {
      const generation = authSessionGeneration;
      const entered = await (transition === true ? window.LoginIntro.enter() : transition);
      if (!entered || !state.token || generation !== authSessionGeneration) return;
    }
    renderApp();
    if (transition) window.LoginIntro?.reveal();
  } catch (error) {
    console.warn(error);
    if (error.status === 401) await clearAuthSession();
    renderLoggedOut();
    const message = $("#authMessage");
    message.textContent = error.message;
    if (state.token) {
      const retry = document.createElement("button");
      retry.type = "button";
      retry.textContent = t("저장된 로그인으로 다시 연결");
      retry.addEventListener("click", async () => {
        retry.disabled = true;
        await hydrate();
      });
      message.appendChild(retry);
    }
  }
}

function renderLoggedOut() {
  window.JumpRope?.dispose();
  window.LoginIntro?.stop();
  $("#app").className = "shell auth-shell";
  $("#sidebar").classList.add("hidden");
  $("#loginPanel").classList.remove("hidden");
  $("#hud").classList.add("hidden");
  $("#jumpRopeHud")?.classList.add("hidden");
  $("#workspace").classList.add("hidden");
  $("#nav").innerHTML = "";
  renderAuthForm();
  window.LoginIntro?.show();
}

function renderApp() {
  window.LoginIntro?.stop();
  normalizeActiveView();
  $("#app").className = `shell ${state.sidebarCollapsed ? "sidebar-collapsed" : ""}`;
  $("#sidebar").classList.remove("hidden");
  $("#loginPanel").classList.add("hidden");
  applyTheme();
  $("#workspace").classList.toggle("hidden", ["coach", "jumpRope"].includes(state.activeView));
  $("#hud").classList.toggle("hidden", state.activeView !== "coach");
  $("#jumpRopeHud")?.classList.toggle("hidden", state.activeView !== "jumpRope");
  $("#userName").textContent = `${state.user.name} · ${roleLabel(state.user.role)}`;
  $("#sidebarToggle").title = t(state.sidebarCollapsed ? t("사이드바 열기") : "사이드바 접기");
  renderNav();
  renderView();
  updateSessionControls();
}

function renderAuthForm() {
  BoxingI18n.setLanguage("ko");
  state.accountRecovery = null;
  if (["find_id", "reset_password"].includes(state.authMode)) { renderAccountRecovery(); return; }
  const config = authDefaults[state.authMode];
  state.usernameChecked = "";
  document.querySelector(".auth-card").classList.toggle("signup-mode", state.authMode === "signup");
  document.querySelectorAll(".auth-tab").forEach((tab) => {
    tab.classList.toggle("active", tab.dataset.authMode === state.authMode);
  });
  document.querySelector(".auth-tabs").classList.toggle("hidden", state.authMode === "signup");
  const extras =
    state.authMode === "signup"
      ? ""
      : `<label class="remember-row"><input type="checkbox" name="remember" /> <span>${t("아이디 저장")}</span></label>`;
  const links =
    state.authMode === "signup"
      ? `<div class="signup-actions"><button id="authSubmit">${t(config.button)}</button><button type="button" class="back-button" data-auth-link="member">${t("뒤로가기")}</button></div>`
      : `<div class="auth-links"><button type="button" class="link-button" data-auth-link="signup">${t("센터/회원 가입하기")}</button><button type="button" class="link-button" data-auth-link="find_id">${t("아이디 찾기")}</button><button type="button" class="link-button" data-auth-link="reset_password">${t("비밀번호 찾기")}</button></div>`;
  $("#loginForm").innerHTML = [
    ...config.fields.map(renderField),
    extras,
    state.authMode === "signup" ? "" : `<button id="authSubmit">${t(config.button)}</button>`,
    links,
    `<p id="authMessage" class="form-message"></p>`,
  ].join("");
  document.querySelectorAll("[data-auth-link]").forEach((button) => {
    button.addEventListener("click", () => {
      state.authMode = button.dataset.authLink;
      renderAuthForm();
    });
  });
  const checkButton = $("#checkUsernameButton");
  if (checkButton) {
    checkButton.addEventListener("click", checkUsername);
  }
  setupSignupRoleFields();
  setupSignupInputs();
}

function renderAccountRecovery() {
  const recovery = {purpose:state.authMode,available:false,busy:false,challengeId:null};
  state.accountRecovery = recovery;
  document.querySelector('.auth-card').classList.remove('signup-mode');
  document.querySelector('.auth-tabs').classList.add('hidden');
  const reset = recovery.purpose === 'reset_password';
  $('#loginForm').innerHTML = `<h2>${t(reset ? '비밀번호 찾기' : '아이디 찾기')}</h2>
    <p>${t('가입할 때 등록한 이메일로 본인을 확인합니다.')}</p>
    ${reset ? `<input name="username" autocomplete="username" placeholder="${t('아이디')}" aria-label="${t('아이디')}" required />` : ''}
    <input name="email" type="email" autocomplete="email" placeholder="${t('가입 이메일')}" aria-label="${t('가입 이메일')}" required />
    <div data-recovery-verification></div>
    <button id="authSubmit" disabled>${t('인증번호 받기')}</button>
    <button type="button" class="back-button" data-recovery-back>${t('로그인으로 돌아가기')}</button>
    <p id="authMessage" class="form-message" role="status">${t('복구 서비스 확인 중')}</p>`;
  $('#loginForm').querySelector('[data-recovery-back]').addEventListener('click',()=>{state.authMode='member';renderAuthForm();});
  api('/auth/recovery',{method:'POST',body:JSON.stringify({action:'status'})}).then(result=>{
    if (state.accountRecovery!==recovery) return;
    recovery.available=result.available===true;
    $('#authSubmit').disabled=!recovery.available;
    $('#authMessage').textContent=t(recovery.available ? '인증번호는 10분 동안 유효합니다.' : '복구 메일 발송 준비 중입니다. 센터 관리자에게 문의해 주세요.');
  }).catch(error=>{if(state.accountRecovery===recovery) $('#authMessage').textContent=error.message;});
}

async function submitAccountRecovery(form) {
  const recovery=state.accountRecovery;
  if (!recovery?.available || recovery.busy) return;
  const button=$('#authSubmit');
  const message=$('#authMessage');
  const current=()=>state.accountRecovery===recovery;
  recovery.busy=true;
  button.disabled=true;
  try {
    const verifying=Boolean(recovery.challengeId);
    const body=verifying
      ? {action:'verify',purpose:recovery.purpose,email:recovery.email,challenge_id:recovery.challengeId,code:String(form.get('code') || '').trim(),...(recovery.purpose==='reset_password' ? {password:form.get('password'),password_confirm:form.get('password_confirm')} : {})}
      : {action:'request',purpose:recovery.purpose,email:String(form.get('email') || '').trim(),username:String(form.get('username') || '').trim()};
    const result=await api('/auth/recovery',{method:'POST',body:JSON.stringify(body)});
    if (!current()) return;
    if (verifying) {
      message.textContent=Array.isArray(result.usernames) ? t('가입된 아이디: {usernames}',{usernames:result.usernames.join(', ')}) : t(result.message);
      recovery.available=false;
      $('#loginForm').querySelector('[data-recovery-verification]').replaceChildren();
      button.hidden=true;
      return;
    }
    recovery.challengeId=result.challenge_id;
    recovery.email=body.email;
    $('#loginForm').querySelectorAll('[name="username"],[name="email"]').forEach(input=>{input.readOnly=true;});
    $('#loginForm').querySelector('[data-recovery-verification]').innerHTML=`<label>${t('이메일 인증번호')}<input name="code" inputmode="numeric" pattern="[0-9]{8}" maxlength="8" autocomplete="one-time-code" required /></label>
      ${recovery.purpose==='reset_password' ? `<label>${t('새 비밀번호')}<input name="password" type="password" minlength="8" maxlength="256" autocomplete="new-password" required /></label><label>${t('새 비밀번호 확인')}<input name="password_confirm" type="password" minlength="8" maxlength="256" autocomplete="new-password" required /></label><p>${t('특수문자를 포함해 8자 이상 입력하세요.')}</p>` : ''}
      <button type="button" class="link-button" data-recovery-restart>${t('인증번호 다시 요청')}</button>`;
    $('#loginForm').querySelector('[data-recovery-restart]').addEventListener('click',()=>{if(!recovery.busy) renderAuthForm();});
    button.textContent=t(recovery.purpose==='reset_password' ? '비밀번호 변경' : '아이디 확인');
    message.textContent=t(result.message);
    $('#loginForm').querySelector('[name="code"]').focus();
  } catch(error) {
    if (current()) message.textContent=error.message;
  } finally {
    recovery.busy=false;
    if (current()) button.disabled=!recovery.available;
  }
}

function renderField(field) {
  if (state.authMode === "signup" && field.name === "email") {
    return `<fieldset class="signup-compound"><legend>${t("이메일")}</legend><div class="signup-email"><input name="email_local" aria-label="${t("이메일 아이디")}" autocomplete="username" autocapitalize="none" required /><span>@</span><select name="email_domain" aria-label="${t("이메일 도메인")}">${["naver.com", "gmail.com", "daum.net", "hanmail.net", "outlook.com"].map(domain => `<option>${domain}</option>`).join("")}<option value="custom">${t("직접 입력")}</option></select></div><input name="email_custom" class="hidden" aria-label="${t("직접 입력 도메인")}" placeholder="example.com" autocapitalize="none" disabled /></fieldset>`;
  }
  if (state.authMode === "signup" && field.name === "birthdate") {
    return `<fieldset class="signup-compound"><legend>${t("생년월일")}</legend><div class="signup-birth">${[["year", "년", 4, "bday-year"], ["month", "월", 2, "bday-month"], ["day", "일", 2, "bday-day"]].map(([name, label, length, autocomplete]) => `<label>${t(label)}<input name="birth_${name}" aria-label="${t(label)}" inputmode="numeric" pattern="[0-9]{${name === "year" ? "4" : "1,2"}}" maxlength="${length}" autocomplete="${autocomplete}" placeholder="${name === "year" ? "YYYY" : name === "month" ? "MM" : "DD"}" required /></label>`).join("")}</div></fieldset>`;
  }
  const roleAttrs = field.signupRole ? ` data-signup-role="${field.signupRole}"` : "";
  if (field.type === "select") {
    const options = field.name === "signup_role" && !state.publicCenterSignup
      ? field.options.filter(([value]) => value !== "OWNER")
      : field.options;
    return `<select name="${field.name}"${roleAttrs} required>${options
      .map(([value, label]) => `<option value="${value}">${t(label)}</option>`)
      .join("")}</select>`;
  }
  const input = `<input name="${field.name}" value="${field.value}" type="${field.type}" placeholder="${escapeHtml(t(field.placeholder))}" autocomplete="off"${roleAttrs} required />`;
  if (!field.withCheck) return input;
  return `<div class="username-row">${input}<button type="button" id="checkUsernameButton">${t("중복 확인")}</button></div>`;
}

function signupBirthdate(yearText, monthText, dayText) {
  const year = Number(yearText), month = Number(monthText), day = Number(dayText);
  const date = new Date(year, month - 1, day);
  if (!/^\d{4}$/.test(yearText) || !/^\d{1,2}$/.test(monthText) || !/^\d{1,2}$/.test(dayText) || year < 1900 || date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day || date > new Date()) {
    throw new Error(t("올바른 생년월일을 입력하세요."));
  }
  return `${yearText}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function formatSignupPhone(value) {
  const digits = String(value).replace(/\D/g, "").slice(0, 11);
  if (digits.length <= 3) return digits;
  if (digits.length <= 7) return `${digits.slice(0, 3)}-${digits.slice(3)}`;
  const split = digits.length === 10 ? 6 : 7;
  return `${digits.slice(0, 3)}-${digits.slice(3, split)}-${digits.slice(split)}`;
}

function setupSignupInputs() {
  if (state.authMode !== "signup") return;
  const domain = document.querySelector('[name="email_domain"]');
  const custom = document.querySelector('[name="email_custom"]');
  domain.addEventListener("change", () => {
    custom.disabled = domain.value !== "custom";
    custom.required = !custom.disabled;
    custom.classList.toggle("hidden", custom.disabled);
    if (!custom.disabled) custom.focus();
  });
  const year = document.querySelector('[name="birth_year"]');
  year.addEventListener("input", event => {
    if (/^\d{4}$/.test(year.value) && event.inputType !== "deleteContentBackward") document.querySelector('[name="birth_month"]').focus();
  });
  const phone = document.querySelector('[name="phone"]');
  phone.inputMode = "tel";
  phone.addEventListener("input", event => {
    const position = phone.selectionStart ?? phone.value.length;
    const count = phone.value.slice(0, position).replace(/\D/g, "").length;
    if (event.inputType?.startsWith("delete")) return;
    phone.value = formatSignupPhone(phone.value);
    let cursor = 0, digits = 0;
    while (cursor < phone.value.length && digits < count) {
      if (/\d/.test(phone.value[cursor])) digits++;
      cursor++;
    }
    phone.setSelectionRange(cursor, cursor);
  });
  phone.addEventListener("blur", () => { phone.value = formatSignupPhone(phone.value); });
}

function roleLabel(role) {
  return t({
    PLATFORM_ADMIN: "플랫폼 관리자",
    CENTER_OWNER: "센터 관리자",
    COACH: "코치",
    OWNER: "관리자",
    MEMBER: "회원",
  }[role] || role);
}

function syncCenterFromAccount() {
  if (!state.user?.center_name) return;
  state.center = {
    ...state.center,
    name: state.user.center_name,
    owner: ["OWNER", "CENTER_OWNER"].includes(state.user.role) ? state.user.name : state.center.owner,
    code: state.user.center_code || state.center.code,
  };
  saveCenterProfile();
}

function setupSignupRoleFields() {
  const roleSelect = document.querySelector('select[name="signup_role"]');
  if (!roleSelect) return;
  const syncFields = () => {
    document.querySelectorAll("[data-signup-role]").forEach((field) => {
      const active = field.dataset.signupRole === roleSelect.value;
      field.classList.toggle("hidden", !active);
      field.disabled = !active;
      field.required = active;
    });
  };
  roleSelect.addEventListener("change", syncFields);
  syncFields();
}

async function checkUsername() {
  const input = document.querySelector('input[name="username"]');
  const username = normalizeUsername(input.value);
  $("#authMessage").textContent = "";
  if (!/^[a-z0-9_]{4,20}$/.test(username)) {
    $("#authMessage").textContent = t("아이디는 영문 소문자, 숫자, _ 조합 4-20자리입니다.");
    return;
  }
  const result = await api(`/auth/check-username?username=${encodeURIComponent(username)}`);
  if (!result.available) {
    state.usernameChecked = "";
    $("#authMessage").textContent = t("이미 사용 중인 아이디입니다.");
    return;
  }
  state.usernameChecked = username;
  input.value = username;
  $("#authMessage").textContent = t("사용 가능한 아이디입니다.");
}

function renderNav() {
  const visible = navigationForRole(state.user.role);
  $("#nav").innerHTML = visible
    .map(([key, label]) => `<button class="nav-item ${state.activeView === key ? "active" : ""}" data-view="${key}" title="${t(label)}">${svgIcon(navIcons[key])}<span class="nav-label">${t(label)}</span></button>`)
    .join("");
  document.querySelectorAll(".nav-item").forEach((button) => {
    button.addEventListener("click", () => {
      if (button.dataset.view !== state.activeView) window.RoundCoach?.clear();
      state.activeView = button.dataset.view;
      renderApp();
    });
  });
}

function normalizeActiveView() {
  const allowed = new Set(navigationForRole(state.user?.role).map(([key]) => key));
  if (!allowed.has(state.activeView)) {
    state.activeView = state.user?.role === "MEMBER"
      ? "memberWorkouts"
      : state.user?.role === "PLATFORM_ADMIN"
        ? "platformOps"
        : "dashboard";
  }
}

function renderView() {
  if (state.activeView !== "jumpRope") window.JumpRope?.dispose();
  const titleMap = {
    jumpRope: "줄넘기",
    platformOps: t("중앙 관제"),
    ownerScreens: "관장 화면",
    memberScreens: "회원 화면",
    dashboard: "대시보드",
    center: "센터 정보",
    levelCombos: "레벨별 콤보",
    members: t("회원 관리"),
    staff: "직원",
    accounts: "계정 권한",
    attendance: t("출석"),
    memberships: "회원권",
    payments: "수납",
    workouts: "운동 기록",
    memberHome: "내 이용 현황",
    memberWorkouts: t("운동 현황"),
    memberAttendance: t("출석"),
    memberProfile: "정보 변경",
    settings: t("설정"),
  };
  $("#viewTitle").textContent = t(titleMap[state.activeView] || "대시보드");
  if (state.activeView === "jumpRope") window.JumpRope?.mount($("#jumpRopeHud"));
  if (state.activeView === "platformOps") renderPlatformOperations();
  if (state.activeView === "ownerScreens") renderPlatformScreens('CENTER_OWNER');
  if (state.activeView === "memberScreens") renderPlatformScreens('MEMBER');
  if (state.activeView === "dashboard") renderOperationalView("dashboard");
  if (state.activeView === "center") renderCenterInfo();
  if (state.activeView === "levelCombos") renderLevelCombos();
  if (state.activeView === "members") renderOperationalView("members");
  if (state.activeView === "staff") renderStaff();
  if (state.activeView === "accounts") renderAccounts();
  if (state.activeView === "attendance") renderOperationalView("attendance");
  if (state.activeView === "memberships") renderOperationalView("memberships");
  if (state.activeView === "payments") renderOperationalView("payments");
  if (state.activeView === "workouts") renderOperationalView("workouts");
  if (state.activeView === "memberHome") renderOperationalView("home");
  if (state.activeView === "memberWorkouts") renderOperationalView("workouts");
  if (state.activeView === "memberAttendance") renderUnconnectedAttendance();
  if (state.activeView === "memberProfile") renderMemberProfile();
  if (state.activeView === "settings") renderSettings();
}
