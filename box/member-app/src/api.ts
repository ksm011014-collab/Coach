import type { Me } from './types';

interface Tokens { token: string; refresh_token?: string }
const storageKey = 'jdc.member.session.v1';
let tokens: Tokens | null = null;
let generation = 0;
let pendingRefresh: Promise<void> | null = null;
try {
  const stored = JSON.parse(sessionStorage.getItem(storageKey) || 'null');
  if (typeof stored?.token === 'string') tokens = stored;
} catch { tokens = null; }

export const hasSession = () => Boolean(tokens?.token);
export function clearSession() {
  generation++;
  tokens = null;
  pendingRefresh = null;
  try { sessionStorage.removeItem(storageKey); } catch {}
  window.dispatchEvent(new Event('member-session-ended'));
}
function saveTokens(value: Tokens) {
  tokens = value;
  try { sessionStorage.setItem(storageKey, JSON.stringify(value)); } catch {}
}
export async function api<Result>(path: string, options: RequestInit = {}, retry = true): Promise<Result> {
  const ticket = generation;
  const requestToken = tokens?.token;
  const headers = new Headers(options.headers);
  headers.set('Content-Type', 'application/json');
  if (requestToken) headers.set('Authorization', `Bearer ${requestToken}`);
  let response: Response;
  try {
    response = await fetch(`/api${path}`, { ...options, headers, cache: 'no-store' });
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') throw error;
    throw new Error('서버에 연결하지 못했습니다. 인터넷 연결을 확인하고 다시 시도해 주세요.');
  }
  const body = await response.json().catch(() => ({}));
  if (ticket !== generation) throw new Error('로그인 상태가 변경되었습니다.');
  if (response.status === 401 && retry && tokens?.refresh_token && !path.startsWith('/auth/')) {
    if (requestToken === tokens.token) {
      if (!pendingRefresh) {
        const refresh = api<Tokens>('/auth/refresh', { method: 'POST', body: JSON.stringify({ refresh_token: tokens.refresh_token }) }, false).then(value => {
          if (ticket !== generation) throw new Error('로그인 상태가 변경되었습니다.');
          if (!value.token) { clearSession(); throw new Error('다시 로그인해 주세요.'); }
          saveTokens({ ...value, refresh_token: value.refresh_token || tokens?.refresh_token });
        });
        pendingRefresh = refresh;
        void refresh.finally(() => { if (pendingRefresh === refresh) pendingRefresh = null; }).catch(() => {});
      }
      await pendingRefresh;
    }
    return api<Result>(path, options, false);
  }
  if (!response.ok) {
    if ((response.status === 401 && path !== '/auth/login') || (path === '/auth/refresh' && [400, 403].includes(response.status))) clearSession();
    throw new Error(typeof body.error === 'string' ? body.error : `요청을 처리하지 못했습니다. (${response.status})`);
  }
  return body as Result;
}
export async function loadMe(): Promise<Me> {
  const me = await api<Me>('/me');
  if (me.user?.role !== 'MEMBER' || !me.profile?.id) {
    await logout();
    throw new Error('회원 전용 앱입니다. 회원 계정으로 로그인해 주세요.');
  }
  return me;
}
export async function login(username: string, password: string) {
  clearSession();
  const value = await api<Tokens>('/auth/login', { method: 'POST', body: JSON.stringify({ username: username.trim().toLowerCase(), password }) });
  if (!value.token) throw new Error('로그인 응답을 확인하지 못했습니다.');
  saveTokens(value);
  return loadMe();
}
export async function logout() {
  const token = tokens?.token;
  clearSession();
  if (!token) return;
  try {
    const response = await fetch('/api/auth/logout', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: '{}' });
    if (!response.ok && response.status !== 401) throw new Error();
  } catch { throw new Error('이 앱에서 로그아웃했습니다. 서버 세션 종료는 연결 문제로 확인하지 못했습니다.'); }
}
export const messageOf = (error: unknown) => error instanceof Error ? error.message : '연결을 확인하고 다시 시도해 주세요.';
