function renderCenterInfo(host = $("#viewContent"), centerId = null) {
  const U = OperationsUI;
  const center = state.center;
  host.innerHTML = `<section class="operations op-embedded"><h2>${t("센터 기본 정보")}</h2><p>${t("로그인 센터:")} ${U.escape(state.user.center_name || center.name)} · ${t("코드")} ${U.escape(state.user.center_code || center.code)}</p><div id="centerShared"></div><form id="centerLocalForm" class="op-form">
    <fieldset class="op-duration"><legend>${t("기본 라운드 시간")}</legend><div class="op-duration-inputs">
      ${U.field("defaultSessionMinutes", t("분"), center.defaultSessionMinutes, { type: "number" })}
      ${U.field("defaultSessionSeconds", t("초"), center.defaultSessionSeconds, { type: "number" })}
    </div></fieldset>
    <p role="status" id="centerMessage">${U.escape(t(state.centerMessage))}</p><button class="op-primary">${t("이 장치에 저장")}</button>
  </form></section>`;
  const sharedHost = $("#centerShared");
  const owner = ["PLATFORM_ADMIN", "OWNER", "CENTER_OWNER"].includes(state.user.role);
  async function loadShared(saved = false) {
    sharedHost.innerHTML = `<p role="status" aria-busy="true">${t("불러오는 중…")}</p>`;
    try {
      const snapshot = await api(centerId ? `/operations?view_center=${encodeURIComponent(centerId)}` : "/operations");
      if (!sharedHost.isConnected) return;
      const shared = snapshot.center;
      if (!shared) throw new Error(t("센터 정보 서비스 연결 준비 중입니다."));
      const fields = [["phone", t("연락처"), 40], ["address", t("주소"), 300], ["weekday_hours", t("평일 운영시간"), 200], ["weekend_hours", t("주말 운영시간"), 200]];
      sharedHost.innerHTML = `<form class="op-form op-center-shared">${fields.map(([key, label, max]) => U.field(key, label, shared[key], { required: false, max, readonly: !owner })).join("")}<p role="status" class="op-center-message">${saved ? t("저장했습니다.") : ""}</p>${owner ? `<button class="op-primary">${t("센터 정보 저장")}</button>` : ""}</form>`;
      const form = sharedHost.querySelector("form");
      const requestId = crypto.randomUUID();
      form.addEventListener("submit", async event => {
        event.preventDefault();
        const button = form.querySelector("button");
        if (!owner || button.disabled) return;
        button.disabled = true;
        const message = form.querySelector('[role="status"]');
        try {
          await api("/operations", { method: "POST", body: JSON.stringify({ operation: "center.save", request_id: requestId, ...(centerId ? {center_id:centerId} : {}), input: { ...Object.fromEntries(new FormData(form)), id: shared.id, version: shared.version } }) });
          await loadShared(true);
        } catch (error) {
          message.textContent = error.message;
          button.disabled = false;
        }
      });
    } catch (error) {
      if (!sharedHost.isConnected) return;
      sharedHost.innerHTML = `<p role="alert">${saved ? t("저장은 완료됐지만 조회에 실패했습니다. ") : ""}${U.escape(error.message)}</p><button type="button">${t("다시 조회")}</button>`;
      sharedHost.querySelector("button").addEventListener("click", () => loadShared(saved));
    }
  }
  loadShared();
  $("#centerLocalForm").addEventListener("submit", event => {
    event.preventDefault();
    const body = Object.fromEntries(new FormData(event.currentTarget));
    try {
      for (const key of ["defaultSessionMinutes", "defaultSessionSeconds"]) {
        body[key] = Number(body[key]);
        if (!Number.isSafeInteger(body[key]) || body[key] < 0) throw new Error(t("시간은 0 이상의 정수여야 합니다."));
      }
      if (body.defaultSessionSeconds > 59 || body.defaultSessionMinutes > 99 || body.defaultSessionMinutes * 60 + body.defaultSessionSeconds < 1) throw new Error(t("라운드 시간을 확인하세요. 최소 1초, 초 항목은 0~59입니다."));
      const updated = { ...state.center, ...body, defaultSessionDurationSeconds: body.defaultSessionMinutes * 60 + body.defaultSessionSeconds };
      writeJsonStorage(CENTER_KEY, updated);
      state.center = updated;
      state.centerMessage = t("이 장치에 저장했습니다.");
      $("#centerMessage").textContent = state.centerMessage;
    } catch (error) { $("#centerMessage").textContent = error.message; }
  });
}

function renderStaff() {
  accountView.role = "COACH";
  renderAccounts();
}

function renderLevelCombos(targetHost = null, centerId = null) {
  const host = targetHost || document.createElement('section');
  host.className = 'operations op-embedded';
  host.style.gridColumn = '1 / -1';
  if (!targetHost) $('#viewContent').replaceChildren(host);
  const actorId = state.user?.id;
  const current = () => host.isConnected && state.user?.id === actorId;
  const U = OperationsUI;
  let selectedLevel = 1;
  let combos = [];
  let busy = false;
  if (!['PLATFORM_ADMIN', 'OWNER', 'CENTER_OWNER'].includes(state.user?.role)) {
    host.textContent = t('콤보 설정은 관장만 변경할 수 있습니다.');
    return;
  }
  async function load() {
    host.innerHTML = `<p role="status" aria-busy="true">${t('불러오는 중…')}</p>`;
    try {
      const snapshot = await api(centerId ? `/operations?view_center=${encodeURIComponent(centerId)}` : '/operations');
      if (!current()) return;
      if (!Array.isArray(snapshot.training_combos)) throw new Error(t('콤보 설정 서비스 연결 준비 중입니다.'));
      combos = snapshot.training_combos;
      render();
    } catch (error) {
      if (!current()) return;
      host.innerHTML = `<p role="alert">${U.escape(error.message)}</p><button type="button">${t('다시 조회')}</button>`;
      host.querySelector('button').addEventListener('click', load);
    }
  }
  function render(editing = null, notice = '') {
    const levelOptions = [1,2,3,4,5].map(level => [level, t('레벨 {level}', {level})]);
    const rows = combos.filter(combo => combo.training_level === selectedLevel);
    host.innerHTML = `<h2>${t('레벨별 콤보')}</h2><p>${t('회원 레벨은 회원 관리의 정보 수정에서 설정합니다. 각 레벨에 여러 콤보를 등록할 수 있습니다.')}</p>
      ${U.field('comboFilter', t('회원 레벨'), selectedLevel, {options:levelOptions})}
      ${U.table([t('콤보 이름'), t('동작 순서'), t('관리')], rows.map(combo => [U.escape(combo.name), U.escape(combo.sequence), U.button('combo-edit', t('수정'), combo.id)]), t('이 레벨에 등록된 콤보가 없습니다.'))}
      <h3>${editing ? t('콤보 수정') : t('콤보 추가')}</h3>
      <form class="op-form">
        ${U.field('training_level', t('회원 레벨'), editing?.training_level || selectedLevel, {options:levelOptions})}
        ${U.field('name', t('콤보 이름'), editing?.name || '', {max:80})}
        ${U.field('sequence', t('동작 순서'), editing?.sequence || '', {multiline:true,max:500,hint:t('예: 잽 → 스트레이트 → 왼손 훅')})}
        <p role="status">${U.escape(notice)}</p>
        <div class="op-row-actions"><button class="op-primary" type="submit">${t('저장')}</button>${editing ? `<button type="button" data-combo-cancel>${t('취소')}</button>` : ''}</div>
      </form>`;
    host.querySelector('[name="comboFilter"]').addEventListener('change', event => {
      if (busy) return;
      selectedLevel = Number(event.target.value);
      render();
    });
    host.querySelectorAll('[data-action="combo-edit"]').forEach(button => button.addEventListener('click', () => {
      if (!busy) render(combos.find(combo => combo.id === button.dataset.id));
    }));
    host.querySelector('[data-combo-cancel]')?.addEventListener('click', () => { if (!busy) render(); });
    const form = host.querySelector('form');
    const identity = editing?.id || crypto.randomUUID();
    let pending = null;
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (busy || !current()) return;
      const fields = Object.fromEntries(new FormData(form));
      const input = {id:identity,version:editing?.version || 0,training_level:Number(fields.training_level),name:fields.name.trim(),sequence:fields.sequence.trim()};
      const message = form.querySelector('[role="status"]');
      if (!input.name || !input.sequence) { message.textContent = t('콤보 이름과 동작 순서를 입력하세요.'); return; }
      const signature = JSON.stringify(input);
      if (!pending || pending.signature !== signature) pending = {signature,id:crypto.randomUUID()};
      busy = true;
      host.querySelectorAll('input, textarea, select, button').forEach(element => { element.disabled = true; });
      message.textContent = t('저장 중…');
      try {
        const response = await api('/operations', {method:'POST',body:JSON.stringify({operation:'combo.save',input,request_id:pending.id,...(centerId ? {center_id:centerId} : {})})});
        if (!current()) return;
        const saved = response.result;
        combos = [...combos.filter(combo => combo.id !== saved.id), saved];
        selectedLevel = saved.training_level;
        render(null, t('저장했습니다.'));
      } catch (error) {
        if (current()) {
          message.textContent = `${error.message} ${t('다른 곳에서 수정했다면 화면을 다시 열어 최신 내용을 확인하세요.')}`;
          host.querySelectorAll('input, textarea, select, button').forEach(element => { element.disabled = false; });
        }
      } finally { busy = false; }
    });
  }
  load();
}

function renderUnconnectedAttendance() {
  $("#viewContent").innerHTML = `<section class="operations op-embedded"><h2>${t("방문 출석")}</h2><p>${t("출석 서비스 연결 준비 중입니다. 운동 기록을 방문 출석으로 집계하지 않습니다.")}</p><p>${t("앱 운동은 운동 기록 메뉴에서 확인하세요.")}</p></section>`;
}
