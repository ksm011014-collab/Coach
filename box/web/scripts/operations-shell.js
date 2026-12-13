(function () {
  "use strict";
  window.mountOperations = function ({ host, adapter, user, initialView = "dashboard", onNavigate, onRecording, onDownload, onStartMember, readOnly = false } = {}) {
  const preview = !adapter;
  const U = OperationsUI;
  const e = U.escape;
  const readActions = new Set(['navigate','retry','page','clear-filter','member','member-back','member-tab','dashboard-visits','dashboard-active','dashboard-payments','workout-detail','payment-detail','month','visit-date','jump-records','boxing-records']);
  if (preview && new URLSearchParams(location.search).get("enable") !== "1") {
    host.innerHTML = `<main class="op-main"><h1>${t("JDC 개발용 미리보기")}</h1><p>${t("미리보기는 꺼져 있습니다. 합성 데이터만 사용하는 별도 화면입니다.")}</p><a href="/preview.html?enable=1">${t("개발용 샘플 데이터로 열기")}</a> · <a href="/">${t("실제 앱으로 돌아가기")}</a></main>`;
    return;
  }
  let actor = user || { id: "preview-owner", name: "샘플 관리자", role: "CENTER_OWNER" };
  const service = adapter || BoxingOperations.create({ enabled: true, storage: localStorage, actor: () => actor });
  let current = initialView === "memberships" ? "members" : initialView;
  let data;
  let generation = 0;
  let message = "";
  let recordDialog = null;
  let recordType = null;
  let recordView = null;
  const views = {};
  const titles = { dashboard: t("운영 대시보드"), members: t("회원 관리"), memberships: t("회원권 관리"), attendance: t("방문 출석"), payments: t("수납 관리"), workouts: "운동 기록", home: "내 이용 현황", center: "센터 정보", staff: t("직원 프로필"), profile: t("내 프로필") };
  const navigation = () => actor.role === "MEMBER" ? ["home", "workouts", ...(preview ? ["profile"] : [])] : ["PLATFORM_ADMIN", "OWNER", "CENTER_OWNER", "COACH"].includes(actor.role) ? ["dashboard", "members", "attendance", "payments", "workouts", ...(actor.role === "PLATFORM_ADMIN" ? ["home"] : []), ...(preview ? ["center", "staff", "profile"] : [])] : !preview && actor.role === "PLATFORM_ADMIN" ? ["dashboard", "members", "workouts"] : [];
  const view = () => recordView || (views[current] ||= { page: 1, search: "", status: "" });
  const own = rows => actor.role === "MEMBER" ? rows.filter(row => row.member_id === actor.id) : rows;
  function toolbar() {
    return `<header class="op-topbar"><strong class="op-brand">JDC</strong><span>${t("체육관 운영 · 프론트엔드 미리보기")}</span><div>${U.button("theme", t("테마 전환"))} <a href="/">${t("실제 앱으로 돌아가기")}</a></div></header><aside class="op-preview-banner" aria-label="${t("개발용 미리보기")}"><strong>${t("개발용 샘플 데이터")}</strong><label>${t("미리보기 역할")}<select id="previewRole"><option value="CENTER_OWNER" ${actor.role === "CENTER_OWNER" ? "selected" : ""}>${t("관리자")}</option><option value="COACH" ${actor.role === "COACH" ? "selected" : ""}>${t("코치")}</option><option value="MEMBER" ${actor.role === "MEMBER" ? "selected" : ""}>${t("회원")}</option></select></label><label>${t("기준일")}<input type="date" id="previewDate" value="${e(data?.referenceDate || "2026-09-18")}"></label>${U.button("reset", "샘플 초기화")}${U.button("fail-next", t("다음 요청 실패 재현"))}</aside>`;
  }
  function frame(content) {
    if (!preview) {
      host.innerHTML = `<section class="operations op-embedded"><p class="op-status" role="status">${e(t(message))}</p>${content}</section>`;
      if (readOnly) host.querySelectorAll('[data-action]').forEach(button => {
        if (!readActions.has(button.dataset.action)) { button.disabled = true; button.title = t('조회 전용'); }
      });
      if (readOnly) host.querySelectorAll('[data-workout-select], [data-workout-page]').forEach(input => { input.disabled = true; });
      return;
    }
    host.innerHTML = `${toolbar()}<div class="op-layout"><nav class="op-nav" aria-label="${t("관리 메뉴")}">${navigation().map(key => `<button data-action="navigate" data-id="${key}" ${current === key ? 'aria-current="page"' : ""}>${titles[key]}</button>`).join("")}</nav><main class="op-main" id="opMain"><div class="op-page-head"><div><h1>${titles[current]}</h1></div></div><p class="op-status" role="status">${e(t(message))}</p>${content}</main></div>`;
  }
  async function refresh({ saved = false } = {}) {
    const ticket = ++generation;
    if (!navigation().includes(current)) { frame(`<p role="alert">${t("이 화면에 접근할 권한이 없습니다.")}</p>`); return; }
    frame(`<p role="status" aria-busy="true">${t("불러오는 중…")}</p>`);
    try {
      const result = await service.snapshot(view().date);
      if (ticket !== generation) return;
      data = result;
      if (current === "attendance" && view().followToday) {
        view().date = data.referenceDate;
        view().month = data.referenceDate.slice(0, 7);
      }
      draw();
    } catch (error) {
      if (ticket === generation) frame(`<section role="alert"><p class="op-error">${saved ? t("저장은 완료됐지만 목록을 불러오지 못했습니다. 다시 저장하지 말고 조회를 재시도하세요. ") : ""}${e(t(error.message))}</p>${U.button("retry", t("다시 시도"))}</section>`);
    }
  }
  function go(key, filters = {}) {
    recordDialog?.close();
    if (!navigation().includes(key)) { message = t("이 화면에 접근할 권한이 없습니다."); draw(); return; }
    current = key; views[key] = { page: 1, search: "", status: "", ...filters, ...(key === "attendance" ? { followToday: !filters.date || filters.date === data.referenceDate } : {}) }; message = "";
    if (key === "attendance" && !preview) refresh(); else draw();
    if (!preview) onNavigate?.(key);
    document.querySelector("#opMain h1")?.setAttribute("tabindex", "-1");
    document.querySelector("#opMain h1")?.focus();
  }
  function context() {
    return { data, view: view(), service, refresh, openForm, showDetail, canManageMoney: !readOnly && ["PLATFORM_ADMIN", "OWNER", "CENTER_OWNER"].includes(actor.role), preview };
  }
  function openForm(title, content, save, submitLabel) {
    if (readOnly) return;
    return U.modal({ title, content, save, submitLabel, onSaved: async () => { message = preview ? t("개발용 데이터에 반영했습니다.") : t("변경을 완료했습니다."); await refresh({ saved: true }); } });
  }
  function showDetail(title, content) {
    const dialog = U.modal({ title, content, save: async () => {} });
    dialog.querySelector('[type="submit"]').remove();
    dialog.querySelector("footer [data-close]").textContent = t("닫기");
  }
  function draw() {
    if (!data) return;
    if (!navigation().includes(current)) { frame(`<p role="alert">${t("이 화면에 접근할 권한이 없습니다.")}</p>`); return; }
    const renderers = { ...screens(), ...(preview ? people() : {}), attendance: () => OperationsCommerce.attendance(context()), payments: () => OperationsCommerce.payments(context()) };
    frame(renderers[current]());
    if (recordDialog?.open) renderRecords();
  }
  function renderRecords() {
    const body = recordDialog.querySelector('[data-record-body]');
    body.innerHTML = `<p class="op-status" role="status">${e(message)}</p>${recordType === 'jump' ? screens().jumpRecords() : screens().boxingRecords()}`;
    if (readOnly) body.querySelectorAll('[data-action]').forEach(button => { if (!readActions.has(button.dataset.action)) button.disabled = true; });
    if (readOnly) body.querySelectorAll('[data-workout-select], [data-workout-page]').forEach(input => { input.disabled = true; });
  }
  function openRecords(memberId, type) {
    const member = data.members.find(row => row.id === memberId && (actor.role !== 'MEMBER' || row.id === actor.id));
    if (!member) throw new Error('회원 기록에 접근할 수 없습니다.');
    recordDialog?.close();
    recordView = {page:1,search:'',status:'',workoutMember:memberId};
    recordType = type;
    const dialog = document.createElement('dialog');
    dialog.className = 'operations op-dialog op-record-dialog';
    dialog.setAttribute('aria-label', `${member.name} · ${type === 'jump' ? '줄넘기' : '복싱'} 기록`);
    dialog.innerHTML = `<header class="op-record-header"><div><span class="op-record-eyebrow">${type === 'jump' ? '줄넘기' : '복싱'} 운동 기록</span><h2>${e(member.name)}님의 기록</h2><p>${type === 'jump' ? '날짜별 운동 추이와 세션별 기록을 확인하세요.' : '기간별 기록을 조회하고 영상과 운동 보고서를 확인하세요.'}</p></div><button type="button" data-record-close aria-label="운동 기록 닫기">닫기 <span aria-hidden="true">×</span></button></header><div data-record-body></div>`;
    recordDialog = dialog;
    dialog.querySelector('[data-record-close]').onclick = () => dialog.close();
    dialog.addEventListener('close', () => { dialog.remove(); if (recordDialog === dialog) { recordDialog = null; recordView = null; recordType = null; if (host.isConnected) draw(); } }, {once:true});
    dialog.addEventListener('click', handleClick);
    dialog.addEventListener('submit', handleSubmit);
    dialog.addEventListener('change', handleChange);
    document.body.append(dialog);
    renderRecords();
    dialog.showModal();
  }
  const screens = () => OperationsViews.create({ data, view, actor, preview, openForm, own, service });
  function deleteWorkouts(all) {
    const rows = screens().workoutRows().filter(row => row.ended_at && (all || view().selectedWorkouts?.includes(row.id)));
    if (!rows.length) return;
    const pending = rows.map(row => row.id);
    const selectedView = view();
    const title = t(all ? '전체 삭제' : '선택 삭제');
    const dialog = openForm(title, `<p>${e(t('완료된 운동 기록 {count}건과 이 장치의 녹화를 삭제합니다. 되돌릴 수 없습니다.', {count:rows.length}))}</p><ul>${rows.slice(0, 20).map(row => `<li>${e(data.members.find(member => member.id === row.member_id)?.name)} · ${e(OperationsViews.workoutDateTime(row.started_at))}</li>`).join('')}</ul>`, async (_, key) => {
      while (pending.length) {
        const id = pending[0];
        try { await service.deleteWorkout({id}, `${key}:${id}`); }
        catch (error) { throw new Error(t('{done}건 삭제 완료, {remaining}건 남음. {error}', {done:rows.length - pending.length, remaining:pending.length, error:t(error.message)})); }
        pending.shift();
        selectedView.selectedWorkouts = (selectedView.selectedWorkouts || []).filter(selected => selected !== id);
        data.workouts = data.workouts.filter(row => row.id !== id);
      }
    }, t('삭제 확정'));
    dialog?.addEventListener('close', () => { if (pending.length < rows.length && pending.length) refresh(); }, {once:true});
  }
  async function exportWorkout(id, format, button) {
    if (preview) return;
    button.disabled = true;
    try {
      const {downloadWorkoutReport} = await import('/scripts/workout-export.mjs');
      await downloadWorkoutReport(id, format, api, downloadBlob);
    } finally { button.disabled = false; }
  }
  const people = () => OperationsPeople.create({ data, view, actor, service, openForm });
  async function handleClick(event) {
    const target = event.target.closest("[data-action]");
    if (!target || target.disabled) return;
    const id = target.dataset.id;
    const action = target.dataset.action;
    if (readOnly && !readActions.has(action)) return;
    try {
      const handlers = {
        ...OperationsCommerce.actions(context()), ...(preview ? people().actions : {}), navigate: key => go(key), retry: refresh,
        page: value => { view().page = Number(value); draw(); },
        "clear-filter": () => { if (recordView) recordView = {page:1,search:'',status:'',workoutMember:recordView.workoutMember}; else views[current] = { page: 1, search: "", status: "" }; draw(); },
        "boxing-records": value => openRecords(value, 'boxing'),
        "jump-records": value => openRecords(value, 'jump'),
        "jump-recording-retry": async value => { target.disabled = true; try { await service.retryJumpRecording(value); await refresh(); } finally { target.disabled = false; } },
        "jump-delete": value => openForm('줄넘기 기록 삭제', '<p>이 줄넘기 기록과 이 장치의 영상을 삭제합니다. 되돌릴 수 없습니다.</p>', (_, key) => service.deleteJump({id:value},key), '삭제 확정'),
        member: value => go("members", { memberId: value }), "member-new": () => screens().memberForm(), "member-edit": value => screens().memberForm(value),
        "member-delete": value => openForm(t("회원 삭제 확인"), `<p>${t("회원 명단에서 제외하고 로그인 계정을 정지합니다. 기존 운동·수납·출석 이력은 보존합니다.")}</p>` + U.field("reason", t("삭제 사유"), "", { multiline: true, max: 500 }), (values, key) => service.deleteMember({ ...values, id: value }, key), t("회원 삭제 확정")),
        "member-start": value => onStartMember?.(value),
        "member-back": () => go("members"), "member-tab": value => { view().tab = value; draw(); document.querySelector(`[data-action="member-tab"][data-id="${value}"]`)?.focus(); },
        "note-new": value => openForm(t("상담·코치 메모"), U.field("content", t("내용"), "", { multiline: true, max: 2000 }), (values, key) => service.addNote({ ...values, member_id: value }, key)),
        "dashboard-visits": () => go("attendance", { date: data.referenceDate }),
        "dashboard-active": () => go("members", { status: "ACTIVE" }),
        "dashboard-payments": () => go("payments", { from: `${data.referenceDate.slice(0, 7)}-01`, to: data.referenceDate }),
        "workout-detail": value => { const row = data.workouts.find(item => item.id === value); showDetail(t("운동 기록 상세"), `<p>${t("기록 ID")} ${e(row.id)}</p><p>${t("시작")} ${e(row.started_at)}</p><p>${t("종료")} ${e(row.ended_at || t("진행 중"))}</p><p>${preview ? t("샘플에는 실제 녹화 파일이 없습니다.") : row.has_recording ? t("이 장치에 녹화가 저장돼 있습니다.") : t("이 장치에 녹화 파일이 없습니다.")}</p>`); },
        "recording-play": value => onRecording?.(value),
        "workout-select-all": () => { view().selectedWorkouts = screens().workoutRows().filter(row => row.ended_at).map(row => row.id); draw(); },
        "workout-delete-selected": () => deleteWorkouts(false),
        "workout-delete-all": () => deleteWorkouts(true),
        "recording-retry": async value => { target.disabled=true; try { await retryRecordingSave(value); await refresh(); } finally { target.disabled=false; } },
        "workout-report": async value => exportWorkout(value, 'html', target),
        "workout-text": async value => exportWorkout(value, 'txt', target),
        "recording-download": async value => { target.disabled = true; try { await onDownload?.(value); } finally { target.disabled = false; } },
        "workout-delete": value => openForm(t("운동 기록 삭제 확인"), `<p>${t("{target}를 삭제합니다. 되돌릴 수 없습니다.", { target: preview ? t("합성 운동 기록") : t("운동 기록과 이 장치의 녹화") })}</p><p>${t("기록 ID")} ${e(value)}</p>`, (_, key) => service.deleteWorkout({ id: value }, key), t("삭제 확정")),
        theme: () => { document.body.dataset.theme = document.body.dataset.theme === "light" ? "dark" : "light"; },
        "fail-next": () => { service.failNext(); message = t("다음 조회 또는 저장 요청을 실패시킵니다."); draw(); },
        reset: () => openForm(t("개발용 데이터 초기화"), `<p>${t("이 미리보기의 등록·변경 내역만 초기화합니다.")}</p>`, () => service.reset(), "초기화"),
      };
      if (handlers[action]) await handlers[action](id);
    } catch (error) { message = error.message; draw(); }
  }
  host.addEventListener("click", handleClick);
  host.addEventListener("keydown", event => {
    if (!event.target.matches('[role="tab"]') || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const tabs = [...host.querySelectorAll('[role="tab"]')];
    const index = tabs.indexOf(event.target);
    const next = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : (index + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
    tabs[next].click();
  });
  function handleSubmit(event) {
    if (!event.target.matches("[data-filter]")) return;
    event.preventDefault();
    Object.assign(view(), Object.fromEntries(new FormData(event.target)), { page: 1 });
    draw(); document.querySelector('[data-filter] input[name="search"]')?.focus();
  }
  host.addEventListener("submit", handleSubmit);
  async function handleChange(event) {
    try {
      if (event.target.matches('[data-jump-metric]')) { view().jumpMetric = event.target.value; renderRecords(); return; }
      if (current === 'workouts' && event.target.matches('[data-workout-select], [data-workout-page]')) {
        if (readOnly) return;
        const selected = new Set(view().selectedWorkouts || []);
        const inputs = event.target.matches('[data-workout-page]') ? [...(recordDialog || host).querySelectorAll('[data-workout-select]:not(:disabled)')] : [event.target];
        for (const input of inputs) {
          if (event.target.checked) selected.add(input.dataset.workoutSelect);
          else selected.delete(input.dataset.workoutSelect);
        }
        const selectedId = event.target.dataset.workoutSelect;
        view().selectedWorkouts = [...selected];
        draw();
        const replacement = selectedId ? [...(recordDialog || host).querySelectorAll('[data-workout-select]')].find(input => input.dataset.workoutSelect === selectedId) : (recordDialog || host).querySelector('[data-workout-page]');
        replacement?.focus();
      }
      if (event.target.id === "previewRole") {
        const role = event.target.value;
        actor = { role, id: role === "MEMBER" ? "preview-member-1" : role === "COACH" ? "preview-coach" : "preview-owner", name: role === "MEMBER" ? "샘플 김하나" : role === "COACH" ? "샘플 코치" : "샘플 관리자" };
        current = role === "MEMBER" ? "home" : "dashboard"; message = ""; data = null;
        await refresh();
      }
      if (event.target.id === "previewDate") { await service.setReferenceDate(event.target.value); await refresh(); }
    } catch (error) { message = error.message; draw(); }
  }
  host.addEventListener("change", handleChange);
  const refreshAttendance = () => {
    if (!host.isConnected) {
      clearInterval(attendanceTimer);
      window.removeEventListener("focus", refreshAttendance);
      return;
    }
    if (!preview && current === "attendance" && !document.hidden && !document.querySelector("dialog[open]") && !host.querySelector('[aria-busy="true"]') && !host.querySelector("input:focus,select:focus,textarea:focus")) refresh();
  };
  const attendanceTimer = preview ? null : setInterval(refreshAttendance, 60000);
  if (!preview) window.addEventListener("focus", refreshAttendance);
  refresh();
  return { refresh };
  };
  const host = document.querySelector("#operationsRoot");
  if (host) window.mountOperations({ host });
})();
