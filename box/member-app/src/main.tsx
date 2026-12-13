import { useEffect, useRef, useState, type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { hasSession, loadMe, login, logout, messageOf } from './api';
import { DataViews } from './DataViews';
import { ProfileView } from './ProfileView';
import { Icon } from './ui';
import type { Me, Tab } from './types';
import './styles.css';

const tabs: { key: Tab; label: string; title: string }[] = [{ key: 'home', label: '홈', title: '오늘도, 한 걸음 더' }, { key: 'attendance', label: '출석', title: '나의 출석' }, { key: 'workouts', label: '운동 기록', title: '운동 기록' }, { key: 'membership', label: '회원권', title: '나의 회원권' }, { key: 'profile', label: '마이', title: '마이페이지' }];

function App() {
  const [me, setMe] = useState<Me | null>(null);
  const [tab, setTab] = useState<Tab>('home');
  const [busy, setBusy] = useState(hasSession);
  const [message, setMessage] = useState('');
  const workspace = useRef<HTMLElement>(null);
  useEffect(() => {
    let current = true;
    const ended = () => { setMe(null); setTab('home'); };
    window.addEventListener('member-session-ended', ended);
    if (hasSession()) loadMe().then(value => { if (current) setMe(value); }).catch(error => { if (current) setMessage(messageOf(error)); }).finally(() => { if (current) setBusy(false); });
    return () => { current = false; window.removeEventListener('member-session-ended', ended); };
  }, []);
  useEffect(() => { workspace.current?.scrollTo(0, 0); }, [tab]);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const values = new FormData(form);
    setBusy(true);
    setMessage('');
    try { setMe(await login(String(values.get('username')), String(values.get('password')))); form.reset(); }
    catch (error) { setMessage(messageOf(error)); }
    finally { setBusy(false); }
  }
  async function signOut() {
    setMessage('');
    try { await logout(); } catch (error) { setMessage(messageOf(error)); }
  }
  if (!me) return <section className="member-login"><div className="member-login-brand">JDC <span>MEMBERS</span></div><p className="member-login-kicker">나의 운동, 나의 페이스</p><h1>꾸준한 오늘이<br />더 강한 내일로.</h1><p>출석부터 운동 기록, 회원권까지.<br />내 운동 생활을 한곳에서 확인하세요.</p><form onSubmit={submit}><h2>회원 로그인</h2><label>아이디<input name="username" required autoComplete="username" autoCapitalize="none" maxLength={100} /></label><label>비밀번호<input name="password" type="password" required autoComplete="current-password" maxLength={200} /></label><p role="alert">{message}</p><button disabled={busy}>{busy ? '로그인 확인 중…' : '로그인'}</button><small>센터에 등록된 회원 계정으로 로그인하세요.<br />가입과 계정 문의는 소속 센터에서 안내받을 수 있어요.</small></form></section>;
  return <div className="shell member-shell"><aside className="sidebar"><nav id="nav" aria-label="회원 앱 메뉴">{tabs.map(item => <button key={item.key} className={`nav-item ${tab === item.key ? 'active' : ''}`} aria-current={tab === item.key ? 'page' : undefined} onClick={() => setTab(item.key)}><Icon kind={item.key} /><span className="nav-label">{item.label}</span></button>)}</nav></aside><main className="stage"><section ref={workspace} className="workspace"><div className="workspace-content"><div className="workspace-heading"><h2>{tabs.find(item => item.key === tab)?.title}</h2></div>{tab === 'profile' ? <ProfileView key={me.user.id} me={me} update={setMe} logout={signOut} /> : <DataViews key={me.user.id} tab={tab} me={me} navigate={setTab} />}</div></section></main></div>;
}

createRoot(document.getElementById('root')!).render(<App />);
