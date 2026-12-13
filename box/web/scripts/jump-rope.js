window.JumpRope = (() => {
  let screen = null;
  let cleanup = () => {};
  let busy = false;
  let pending = null;
  const escape = value => OperationsUI.escape(String(value));
  const duration = seconds => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
  function dispose() {
    cleanup();
    cleanup = () => {};
    screen = null;
  }
  document.addEventListener('click', event => {
    if ((busy || (pending && pending.actor === state.user?.id)) && event.target.closest('.nav-item, #logoutButton, #sidebarToggle')) {
      event.preventDefault();
      event.stopImmediatePropagation();
      screen?.querySelector('[data-status]')?.replaceChildren(document.createTextNode('종료 후 기록을 저장한 다음 이동해주세요.'));
    }
  }, true);
  window.addEventListener('beforeunload', event => {
    if (busy || pending) { event.preventDefault(); event.returnValue = ''; }
  });
  async function mount(host) {
    if (screen?.isConnected && screen.parentElement === host) return;
    dispose();
    const actor = state.user.id;
    const panel = document.createElement('section');
    panel.className = 'jump-rope-panel hud';
    host.replaceChildren(panel);
    screen = panel;
    panel.innerHTML = `
      <video class="hud-camera" muted autoplay playsinline></video>
      <canvas class="motion-skeleton" aria-hidden="true"></canvas>
      <div class="camera-fallback hud-camera" data-camera-idle>JUMP ROPE · LIVE CAMERA</div>
      <div class="jump-rope-topbar">
      <article class="overlay jump-rope-stats" aria-label="줄넘기 운동 현황">
        <div><span>줄넘기 횟수</span><strong data-count>0회</strong></div>
        <div><span>진행 시간</span><strong data-time>0:00</strong></div>
        <div><span>평균 페이스</span><strong data-pace>0.0회/분</strong></div>
        <div class="jump-rope-guidance"><p data-status role="status">기록 서비스 연결 중…</p><small>카메라를 고정하고 전신이 보이게 서세요. 양발 점프 후 착지하면 1회입니다.</small></div>
      </article>
      <label class="overlay jump-rope-member">운동 회원<select data-member aria-label="운동 회원"></select></label>
      </div>
      <article class="overlay jump-rope-controls session-control-panel">
        <div class="session-control-summary"><strong data-control-state>대기 중</strong></div>
        <div class="session-actions"><button data-start disabled>시작</button><button data-pause disabled>일시정지</button><button class="danger" data-end disabled>종료 및 저장</button><button class="ghost" data-recording aria-pressed="false" title="OFF로 바꿔도 앞서 녹화한 구간은 유지됩니다.">녹화 OFF</button></div>
      </article>
      <article class="overlay jump-rope-live-pace"><strong>초당 페이스 변화</strong><span data-current-pace>0회/분</span><div data-pace-chart></div><small>1초간 횟수 × 60 · 최근 60초</small></article>`;
    const find = selector => panel.querySelector(selector);
    const status = message => { if (panel.isConnected) find('[data-status]').textContent = message; };
    const current = () => screen === panel && state.user?.id === actor;
    const video = find('video');
    let stream, pipeline, overlay, frame, detector, startedAt, activeAt = 0, elapsed = 0, paused = false, running = false;
    let recordingEnabled = false, paceSeries = new JumpRopeStats.PaceSeries(), chartSecond = -1;
    const seconds = () => (elapsed + (activeAt ? performance.now() - activeAt : 0)) / 1000;
    const update = () => {
      const total = seconds();
      find('[data-control-state]').textContent = running ? paused ? '일시정지' : '운동 중' : pending ? '저장 대기' : '대기 중';
      find('[data-recording]').title = state.recordingError || 'OFF로 바꿔도 앞서 녹화한 구간은 유지됩니다.';
      find('[data-count]').textContent = `${detector?.count || 0}회`;
      find('[data-time]').textContent = duration(total);
      find('[data-pace]').textContent = `${total ? ((detector?.count || 0) * 60 / total).toFixed(1) : '0.0'}회/분`;
      const samples = paceSeries.update(total, detector?.count || 0);
      if (chartSecond !== Math.floor(total)) {
        chartSecond = Math.floor(total);
        find('[data-pace-chart]').innerHTML = JumpRopeStats.liveChart(samples);
        find('[data-current-pace]').textContent = `${samples.at(-1)?.pace || 0}회/분`;
      }
    };
    function release() {
      cancelAnimationFrame(frame);
      pipeline?.stop();
      overlay?.clear();
      stream?.getTracks().forEach(track => track.stop());
      video.srcObject = null;
      find('[data-camera-idle]').classList.remove('hidden');
    }
    function pause() {
      if (!running || paused) return;
      elapsed += activeAt ? performance.now() - activeAt : 0;
      activeAt = 0;
      paused = true;
      if (state.recorder?.state === 'recording') state.recorder.pause();
      detector?.reset();
      find('[data-pause]').textContent = '계속';
      status('일시정지 · 계속을 누르면 자세를 다시 확인합니다.');
      update();
    }
    const visibility = () => { if (document.hidden) pause(); };
    document.addEventListener('visibilitychange', visibility);
    cleanup = () => {
      if (running) {
        pause();
        const durationMs = Math.min(14400000, Math.round(elapsed));
        if (durationMs > 0) pending = { actor, request_id: crypto.randomUUID(), recordingPromise: stopRecording(null, {persist:false}).catch(() => null), input: { member_id: find('[data-member]').value, started_at: startedAt, duration_ms: durationMs, jump_count: detector.count } };
        else void stopRecording(null, {persist:false}).catch(() => null);
      }
      running = false;
      busy = false;
      release();
      document.removeEventListener('visibilitychange', visibility);
    };
    update();
    function syncRecording() {
      if (running && recordingEnabled && !paused && !state.recorder) startRecording({video,stream,composite:false});
      if (state.recorder?.state === 'paused' && recordingEnabled && !paused) state.recorder.resume();
      if (state.recorder?.state === 'recording' && (!recordingEnabled || paused)) state.recorder.pause();
    }
    find('[data-recording]').onclick = () => {
      if (pending || (busy && !running)) return;
      recordingEnabled = !recordingEnabled;
      try { syncRecording(); } catch (error) { recordingEnabled = false; status(`녹화 실패: ${error.message}`); }
      find('[data-recording]').textContent = recordingEnabled ? '녹화 ON' : '녹화 OFF';
      find('[data-recording]').setAttribute('aria-pressed', String(recordingEnabled));
    };
    find('[data-pause]').onclick = () => {
      if (!paused) pause();
      else { paused = false; detector.reset(); find('[data-pause]').textContent = '일시정지'; status('자세 확인 중…'); try { syncRecording(); } catch (error) { status(`녹화 실패: ${error.message}`); } }
    };
    find('[data-start]').onclick = async () => {
      if (busy || pending) return;
      if (state.activeSessionId || state.sessionBusy) { status('진행 중인 복싱 세션을 먼저 종료해주세요.'); return; }
      busy = true;
      find('[data-start]').disabled = true;
      find('[data-member]').disabled = true;
      try {
        stopCamera();
        status('카메라와 분석 모델 준비 중…');
        const [{ JumpDetector }, { MotionPipeline }, { SkeletonOverlay }, response] = await Promise.all([import('/scripts/jump-detector.mjs'), import('/scripts/motion-pipeline.mjs'), import('/scripts/motion-skeleton.mjs'), fetch('/vendor/motion/manifest.json')]);
        if (!response.ok) throw new Error('동작 분석 모델을 사용할 수 없습니다.');
        const config = await response.json();
        if (!current()) return;
        stream = await navigator.mediaDevices.getUserMedia({ video: cameraVideoConstraints(primaryCameraConfig()), audio: false });
        if (!current()) { release(); return; }
        video.srcObject = stream;
        await video.play();
        if (!current()) { release(); return; }
        detector = new JumpDetector();
        overlay = new SkeletonOverlay(find('canvas'), video);
        find('[data-camera-idle]').classList.add('hidden');
        elapsed = 0; activeAt = 0; paused = false; running = true; startedAt = new Date().toISOString();
        paceSeries = new JumpRopeStats.PaceSeries(); chartSecond = -1;
        find('[data-pause]').textContent = '일시정지';
        state.recordingError = '';
        try { syncRecording(); } catch (error) { status(`녹화 실패: ${error.message} · 운동 기록은 유지됩니다.`); }
        stream.getVideoTracks().forEach(track => track.addEventListener('ended', () => { pause(); status('카메라 연결이 끊겼습니다. 종료 후 기록을 저장해주세요.'); find('[data-pause]').disabled = true; }));
        pipeline = new MotionPipeline({ workerFactory: () => new Worker('/scripts/motion-worker.js'), capture: source => createImageBitmap(source, { resizeWidth: 640, resizeHeight: Math.max(1, Math.round(source.videoHeight * 640 / source.videoWidth)) }), onResult: result => {
          if (!current() || !running || paused) return;
          overlay.update(result);
          status(detector.update(result));
          if (detector.baseline && !activeAt) activeAt = performance.now();
          update();
        }, onError: () => { pause(); status('분석이 중단되었습니다. 종료 후 기록을 저장해주세요.'); find('[data-pause]').disabled = true; } });
        pipeline.start(config);
        find('[data-end]').disabled = false;
        find('[data-pause]').disabled = false;
        const tick = () => {
          if (!current() || !running) return;
          if (!paused && !document.hidden && video.readyState >= 2) pipeline.offer(video);
          overlay.draw();
          update();
          if (seconds() >= 14400) { find('[data-end]').click(); return; }
          frame = requestAnimationFrame(tick);
        };
        tick();
      } catch (error) {
        release(); running = false; busy = false;
        status(`시작 실패: ${error.message}`);
        find('[data-start]').disabled = false;
        find('[data-member]').disabled = false;
      }
    };
    find('[data-end]').onclick = async () => {
      if (running) {
        pause(); running = false;
        const durationMs = Math.min(14400000, Math.round(elapsed));
        pending = durationMs > 0 ? { actor, request_id: crypto.randomUUID(), recordingPromise:stopRecording(null, {persist:false}).catch(error => { state.recordingError = error.message; return null; }), input: { member_id: find('[data-member]').value, started_at: startedAt, duration_ms: durationMs, jump_count: detector.count } } : null;
        if (!pending) await stopRecording(null, {persist:false}).catch(() => null);
        release();
      }
      find('[data-end]').disabled = true;
      find('[data-pause]').disabled = true;
      try {
        if (pending) {
          if (pending.actor !== state.user?.id) throw new Error('기록을 시작한 계정으로 로그인해주세요.');
          const response = await api('/operations', { method: 'POST', body: JSON.stringify({ operation: 'jump.save', input: pending.input, request_id: pending.request_id }) });
          if (!response.result?.id) throw new Error('저장 응답을 확인하지 못했습니다.');
          const recording = await pending.recordingPromise;
          if (recording) {
            const saved = {...recording,id:response.result.id,actorId:actor,persisted:true};
            state.localRecordings[saved.id] = {...saved,persisted:false};
            await saveRecording(saved);
            state.localRecordings[saved.id] = saved;
          }
          pending = null;
          status(state.recordingError ? `운동 기록을 저장했습니다. 영상 오류: ${state.recordingError}` : '줄넘기 기록을 저장했습니다. 운동 기록 탭에서 확인하세요.');
        } else status('진행 시간이 없어 저장하지 않았습니다.');
        busy = false;
        find('[data-start]').disabled = false;
        find('[data-member]').disabled = false;
        find('[data-end]').textContent = '종료 및 저장';
      } catch (error) {
        status(`저장 실패: ${error.message} · 이 화면을 유지하고 다시 저장해주세요.`);
        find('[data-end]').textContent = '저장 재시도';
        find('[data-end]').disabled = false;
      }
    };
    try {
      const snapshot = await api('/operations');
      if (!current()) return;
      if (!Array.isArray(snapshot.jump_sessions)) throw new Error('줄넘기 기록 서비스 업데이트가 필요합니다.');
      const members = snapshot.members.filter(member => state.user.role !== 'MEMBER' || member.id === actor);
      find('[data-member]').innerHTML = members.map(member => `<option value="${escape(member.id)}">${escape(member.name)}</option>`).join('');
      if (members.some(member => member.id === state.selectedMemberId)) find('[data-member]').value = state.selectedMemberId;
      find('[data-start]').disabled = !members.length;
      status(members.length ? '시작을 누르고 1초 동안 서 있으면 측정을 시작합니다.' : '운동할 회원이 없습니다.');
      if (pending) {
        find('[data-start]').disabled = true;
        if (pending.actor === actor) {
          find('[data-member]').value = pending.input.member_id;
          find('[data-member]').disabled = true;
          find('[data-count]').textContent = `${pending.input.jump_count}회`;
          find('[data-time]').textContent = duration(pending.input.duration_ms / 1000);
          find('[data-pace]').textContent = `${(pending.input.jump_count * 60000 / pending.input.duration_ms).toFixed(1)}회/분`;
          find('[data-end]').disabled = false;
          find('[data-end]').textContent = '저장 재시도';
          status('아직 저장되지 않은 기록이 있습니다. 저장을 완료해주세요.');
        } else status('이 장치에 다른 계정의 미저장 기록이 있습니다. 해당 계정으로 다시 로그인해주세요.');
      }
    } catch (error) { status(`기록 연결 실패: ${error.message} 탭을 다시 열어 재시도해주세요.`); }
  }
  return { mount, dispose, isBlocking: () => Boolean(busy || pending) };
})();
