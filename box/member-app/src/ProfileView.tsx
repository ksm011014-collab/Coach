import { useState, type FormEvent } from 'react';
import { api, messageOf } from './api';
import type { Me, Profile } from './types';
import { Card, Dialog } from './ui';

export function ProfileView({ me, update, logout }: { me: Me; update: (me: Me) => void; logout: () => void }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [settings, setSettings] = useState(false);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const body = { ...Object.fromEntries(form), height_cm: Number(form.get('height_cm') || 0), weight_kg: Number(form.get('weight_kg') || 0) };
    setBusy(true);
    setMessage('');
    try {
      const result = await api<{ member: Profile }>(`/members/${encodeURIComponent(me.profile.id)}`, { method: 'PATCH', body: JSON.stringify(body) });
      update({ ...me, profile: result.member, user: { ...me.user, name: result.member.name || me.user.name } });
      setMessage('정보를 저장했습니다.');
    } catch (error) { setMessage(messageOf(error)); }
    finally { setBusy(false); }
  }
  return <div className="member-mobile"><Card title={`${me.user.name}님`}><span className="member-avatar">{me.user.name.slice(0, 1)}</span><p>{me.user.center_name || '소속 센터'} · {me.user.username}</p><div className="member-shortcuts"><button onClick={() => setSettings(true)}>앱 설정</button><button onClick={logout}>로그아웃</button></div></Card><Card title="내 프로필"><form className="profile-form" onSubmit={save}><label>이름<input name="name" defaultValue={me.profile.name || me.user.name} required maxLength={100} /></label><label>연락처<input name="phone" type="tel" defaultValue={me.profile.phone} maxLength={40} /></label><label>생년월일<input name="birthdate" type="date" defaultValue={me.profile.birthdate} /></label><label>성별<select name="gender" defaultValue={me.profile.gender || ''}><option value="">선택 안 함</option><option value="male">남성</option><option value="female">여성</option><option value="other">기타</option></select></label><label>키 (cm)<input name="height_cm" type="number" min={0} max={250} defaultValue={me.profile.height_cm || ''} /></label><label>체중 (kg)<input name="weight_kg" type="number" min={0} max={300} defaultValue={me.profile.weight_kg || ''} /></label><p>리치 {me.profile.reach_cm ? `${me.profile.reach_cm}cm` : '—'} · LV {me.profile.training_level || 1} (코치 관리)</p><label>스탠스<select name="stance" defaultValue={me.profile.stance || 'orthodox'}><option value="orthodox">오소독스</option><option value="southpaw">사우스포</option></select></label><label>부상·주의 사항<textarea name="injury_note" defaultValue={me.profile.injury_note} maxLength={2000} rows={4} /></label><p role="status">{message}</p><button disabled={busy}>{busy ? '저장 중…' : '정보 저장'}</button></form></Card><Card title="자주 묻는 질문"><details className="member-payment"><summary>출석 기록이 보이지 않아요</summary><p>센터에서 등록한 방문 출석이 표시됩니다. 데스크에 확인하고 출석 화면을 새로고침해 주세요.</p></details><details className="member-payment"><summary>회원권 연장·휴회는 어떻게 하나요?</summary><p>회원권 탭에서 상품을 확인하고 센터에 문의해 주세요.</p></details><details className="member-payment"><summary>운동과 녹화 영상은 어디에서 보나요?</summary><p>운동은 센터 장치에서 진행하며 녹화도 해당 장치에 저장됩니다. 휴대폰에서는 기록과 리포트를 확인할 수 있습니다.</p></details></Card>{settings && <Dialog title="앱 설정" close={() => setSettings(false)}><label>화면 테마<select defaultValue={document.documentElement.dataset.theme || 'dark'} onChange={event => { document.documentElement.dataset.theme = event.target.value; }}><option value="dark">다크</option><option value="light">라이트</option></select></label><p>같은 탭에서는 새로고침 후에도 로그인 상태를 확인해 복원합니다. 공용 기기에서는 사용 후 로그아웃해 주세요.</p></Dialog>}</div>;
}
