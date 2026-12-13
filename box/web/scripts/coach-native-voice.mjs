export async function createNativeVoice(bridge, settings) {
  if (!bridge) return null;
  const voices = await bridge.request('speech.voices');
  let generation = 0;
  let audio = null;
  let cancelPlayback = null;
  let audioContext = null;
  let levelFrame = null;
  let resetLevel = () => {};
  const stop = () => {
    generation++;
    globalThis.cancelAnimationFrame?.(levelFrame);
    levelFrame = null;
    resetLevel();
    if (audioContext) { audioContext.close().catch(() => {}); audioContext = null; }
    cancelPlayback?.();
    cancelPlayback = null;
    if (audio) { audio.pause(); audio.removeAttribute('src'); audio.load(); audio = null; }
    bridge.request('speech.stop').catch(() => {});
  };
  return {
    voices,
    stop,
    async speak({ text, language, signal, onStart, onLevel = () => {} }) {
      stop();
      if (!settings.enabled) return;
      if (!voices.some(voice => voice.language.toLowerCase().startsWith(language + '-'))) throw new Error('speech_voice_missing');
      const current = generation;
      const abort = () => { if (current === generation) stop(); };
      signal.addEventListener('abort', abort, { once: true });
      try {
        const sentences = text.match(/[^.!?。！？\n]+[.!?。！？]*/g) || [text];
        for (const sentence of sentences) {
          for (let offset = 0; offset < sentence.length; offset += 500) {
            if (signal.aborted || current !== generation || !settings.enabled) return;
            const result = await bridge.request('speech.synthesize', { text: sentence.slice(offset, offset + 500), language });
            if (signal.aborted || current !== generation || !settings.enabled) return;
            const player = new Audio(`data:${result.contentType};base64,${result.audio}`);
            audio = player;
            player.volume = settings.volume;
            player.playbackRate = settings.rate;
            resetLevel = () => onLevel(0);
            try {
              const Context = globalThis.AudioContext || globalThis.webkitAudioContext;
              if (Context) {
                audioContext = new Context();
                const analyser = audioContext.createAnalyser();
                analyser.fftSize = 1024;
                audioContext.createMediaElementSource(player).connect(analyser);
                analyser.connect(audioContext.destination);
                await audioContext.resume();
                if (signal.aborted || current !== generation) return;
                const samples = new Uint8Array(analyser.fftSize);
                let envelope = 0;
                let previousTime = null;
                const measure = timestamp => {
                  if (signal.aborted || current !== generation) return;
                  analyser.getByteTimeDomainData(samples);
                  const energy = samples.reduce((sum, sample) => sum + ((sample - 128) / 128) ** 2, 0) / samples.length;
                  const decibels = 20 * Math.log10(Math.max(Math.sqrt(energy), 0.000001));
                  const target = Math.max(0, Math.min(1, (decibels + 48) / 36));
                  const elapsed = previousTime === null ? 16 : Math.max(0, Math.min(100, timestamp - previousTime));
                  previousTime = timestamp;
                  envelope += (target - envelope) * (1 - Math.exp(-elapsed / (target > envelope ? 25 : 90)));
                  onLevel(envelope < 0.005 ? 0 : envelope);
                  levelFrame = requestAnimationFrame(measure);
                };
                levelFrame = requestAnimationFrame(measure);
              }
            } catch (_) {}
            if (signal.aborted || current !== generation || !settings.enabled) return;
            await new Promise((resolve, reject) => {
              cancelPlayback = resolve;
              player.onended = resolve;
              player.onerror = () => reject(new Error('speech_playback_failed'));
              player.onplaying = onStart;
              player.play().catch(reject);
            });
            if (current !== generation) return;
            cancelPlayback = null;
            globalThis.cancelAnimationFrame?.(levelFrame);
            onLevel(0);
            if (audioContext) { audioContext.close().catch(() => {}); audioContext = null; }
            player.pause();
            player.removeAttribute('src');
            player.load();
            if (audio === player) audio = null;
          }
        }
      } finally { signal.removeEventListener('abort', abort); if (current === generation) stop(); }
    },
  };
}

export function createBrowserVoice(settings, runtime = globalThis) {
  const synthesis = runtime.speechSynthesis;
  const Utterance = runtime.SpeechSynthesisUtterance;
  if (!synthesis || typeof synthesis.speak !== 'function' || typeof Utterance !== 'function') return null;
  let active = null;
  const stop = () => {
    const previous = active;
    active = null;
    if (previous) {
      previous.finish?.();
      synthesis.cancel();
    }
  };
  return {
    requiresUserActivation: true,
    stop,
    async speak({text, language, signal, onStart, onLevel = () => {}}) {
      stop();
      if (signal.aborted || !settings.enabled) return;
      const current = {};
      active = current;
      const abort = () => { if (active === current) stop(); };
      signal.addEventListener('abort', abort, {once:true});
      try {
        const voices = synthesis.getVoices();
        const matching = voices.filter(voice => voice.lang.toLowerCase().replace('_', '-').split('-')[0] === language);
        const selected = matching.find(voice => voice.localService) || matching[0];
        if (voices.length && !selected) throw new Error('speech_voice_missing');
        const sentences = text.match(/[^.!?。！？\n]+[.!?。！？]*/g) || [text];
        for (const sentence of sentences) {
          for (let offset = 0; offset < sentence.length; offset += 240) {
            if (active !== current || signal.aborted) return;
            const utterance = new Utterance(sentence.slice(offset, offset + 240));
            current.utterance = utterance;
            utterance.lang = language === 'en' ? 'en-US' : 'ko-KR';
            if (selected) utterance.voice = selected;
            utterance.volume = settings.volume;
            utterance.rate = settings.rate;
            await new Promise((resolve, reject) => {
              let pulseTimer = null;
              let finished = false;
              const clearPulse = () => { clearTimeout(pulseTimer); onLevel(0); };
              const pulse = () => {
                if (finished || active !== current || signal.aborted) return;
                clearTimeout(pulseTimer);
                onLevel(settings.volume > 0 ? 0.55 : 0);
                pulseTimer = setTimeout(() => {
                  if (!finished && active === current && !signal.aborted) onLevel(0);
                }, 110);
              };
              const finish = error => {
                if (finished) return;
                finished = true;
                clearPulse();
                utterance.onstart = utterance.onend = utterance.onerror = utterance.onboundary = utterance.onpause = utterance.onresume = null;
                current.finish = null;
                if (error) reject(error); else resolve();
              };
              current.finish = () => finish();
              utterance.onstart = () => { if (!finished && active === current && !signal.aborted) { onStart(); pulse(); } };
              utterance.onboundary = pulse;
              utterance.onpause = () => { if (!finished && active === current) clearPulse(); };
              utterance.onresume = pulse;
              utterance.onend = () => finish();
              utterance.onerror = event => finish(new Error(event.error === 'not-allowed' ? 'speech_playback_denied' : ['voice-unavailable', 'language-unavailable'].includes(event.error) ? 'speech_voice_missing' : 'speech_playback_failed'));
              try { synthesis.resume(); synthesis.speak(utterance); } catch (error) { finish(error); }
            });
          }
        }
      } finally {
        signal.removeEventListener('abort', abort);
        if (active === current) stop();
      }
    },
  };
}

export function loadVoiceSettings(storage) {
  let saved = {};
  try { saved = JSON.parse(storage.getItem('boxing_voice_settings') || '{}') || {}; } catch (_) {}
  return { enabled: saved.enabled !== false, autoRead: saved.autoRead !== false,
    volume: Number.isFinite(saved.volume) ? Math.max(0, Math.min(1, saved.volume)) : 0.8,
    rate: Number.isFinite(saved.rate) ? Math.max(0.5, Math.min(2, saved.rate)) : 1 };
}
