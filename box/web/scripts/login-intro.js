window.LoginIntro = (() => {
  let video = null;
  let transitionPromise = null;
  let resolveTransition = null;
  let fadeTimer = null;
  let stallTimer = null;
  const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  function finish(value) {
    clearTimeout(stallTimer);
    resolveTransition?.(value);
    resolveTransition = null;
  }
  function stop() {
    clearTimeout(fadeTimer);
    clearTimeout(stallTimer);
    if (video) {
      video.onended = video.onerror = video.ontimeupdate = null;
      video.pause();
      video.removeAttribute('src');
      video.load();
      video.remove();
      video = null;
    }
    finish(false);
    transitionPromise = null;
    document.querySelector('#loginPanel')?.classList.remove('login-entering');
    document.querySelector('#app')?.classList.remove('login-arrived');
    document.querySelectorAll('#loginPanel > .intro, #loginPanel > .auth-card').forEach(element => { element.inert = false; });
  }
  function show() {}
  function enter() {
    if (transitionPromise) return transitionPromise;
    const panel = document.querySelector('#loginPanel');
    if (!panel || panel.classList.contains('hidden') || reducedMotion()) return Promise.resolve(true);
    transitionPromise = new Promise(resolve => { resolveTransition = resolve; });
    video = document.createElement('video');
    video.className = 'login-transition-video';
    video.src = '/media/login-transition-clean.mp4';
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.setAttribute('aria-hidden', 'true');
    const currentVideo = video;
    const watchProgress = () => {
      clearTimeout(stallTimer);
      if (resolveTransition) stallTimer = setTimeout(() => finish(true), 20000);
    };
    video.onended = () => finish(true);
    video.onerror = () => finish(true);
    video.ontimeupdate = watchProgress;
    panel.prepend(video);
    panel.classList.add('login-entering');
    document.querySelectorAll('#loginPanel > .intro, #loginPanel > .auth-card').forEach(element => { element.inert = true; });
    watchProgress();
    fadeTimer = setTimeout(() => {
      if (video !== currentVideo || !resolveTransition) return;
      currentVideo.classList.add('is-playing');
      currentVideo.play().catch(() => { if (video === currentVideo) finish(true); });
    }, 450);
    return transitionPromise;
  }
  function reveal() {
    document.querySelector('#app')?.classList.add('login-arrived');
  }
  return {show, enter, stop, reveal};
})();
