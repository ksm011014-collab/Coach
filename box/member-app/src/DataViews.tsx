import { useEffect, useState } from 'react';
import { api, messageOf } from './api';
import type { Me, Operations, Pass, Product, Tab, Workout } from './types';
import { Card, Contact, Dialog, Empty, Icon, dateTime, duration, label, money, passStatus } from './ui';

function PassCard({ pass, data }: { pass: Pass; data: Operations }) {
  const status = passStatus(pass, data.referenceDate);
  const days = Math.max(0, Math.ceil((Date.parse(`${pass.end_on}T00:00:00Z`) - Date.parse(`${data.referenceDate}T00:00:00Z`)) / 86400000));
  return <article className={`member-pass ${status === 'ACTIVE' ? 'is-active' : ''}`}><div className="member-row"><span>MY MEMBERSHIP</span><span className="member-chip">{label(status)}</span></div><h3>{data.products.find(product => product.id === pass.product_id)?.name || '회원권'}</h3><strong>{status === 'ACTIVE' ? pass.remaining == null ? days === 0 ? '오늘까지 이용 가능' : `${days}일 남았어요` : `${pass.remaining}회 남았어요` : label(status)}</strong><p>{pass.start_on} — {pass.end_on}</p></article>;
}

function WorkoutList({ rows, select }: { rows: Workout[]; select: (row: Workout) => void }) {
  return rows.length ? rows.map(row => <button key={row.id} className="member-list-row" onClick={() => select(row)}><span className="member-record-icon"><Icon kind="workouts" /></span><span><strong>복싱 트레이닝</strong><small>{dateTime(row.started_at)}</small></span><span>{duration(row)} ›</span></button>) : <Empty>아직 운동 기록이 없어요. 센터에서 시작한 운동이 여기에 모입니다.</Empty>;
}

function WorkoutDetail({ row, close }: { row: Workout; close: () => void }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  async function download() {
    setBusy(true);
    try {
      const { downloadWorkoutReport } = await import('../../web/scripts/workout-export.mjs');
      await downloadWorkoutReport(row.id, 'html', api, (blob: Blob, filename: string) => {
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = filename;
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      });
      setMessage('리포트를 다운로드했습니다.');
    } catch (error) { setMessage(messageOf(error)); }
    finally { setBusy(false); }
  }
  return <Dialog title="운동 기록 상세" close={close}><h3>복싱 트레이닝 · {duration(row)}</h3><p>시작: {dateTime(row.started_at)}</p><p>종료: {row.ended_at ? dateTime(row.ended_at) : '진행 중'}</p><p>녹화는 운동한 장치에 보관됩니다.</p><button disabled={busy} onClick={download}>{busy ? '다운로드 중…' : '운동 리포트 다운로드'}</button><p role="status">{message}</p></Dialog>;
}

function Attendance({ data }: { data: Operations }) {
  const [month, setMonth] = useState(data.referenceDate.slice(0, 7));
  const [year, selectedMonth] = month.split('-').map(Number);
  const visits = data.attendance.filter(row => row.status === 'PRESENT' && row.visited_on.startsWith(month));
  const days = new Set(visits.map(row => row.visited_on));
  function move(amount: number) {
    const date = new Date(year, selectedMonth - 1 + amount, 1);
    setMonth(`${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`);
  }
  return <><Card title="매일 쌓이는 나의 꾸준함"><div className="member-row"><button aria-label="이전 달" onClick={() => move(-1)}>‹</button><h3>{year}년 {selectedMonth}월</h3><button aria-label="다음 달" disabled={month >= data.referenceDate.slice(0, 7)} onClick={() => move(1)}>›</button></div><div className="member-calendar">{['일', '월', '화', '수', '목', '금', '토'].map(day => <span className="member-weekday" key={day}>{day}</span>)}{Array.from({ length: new Date(year, selectedMonth - 1, 1).getDay() }, (_, index) => <span key={`blank-${index}`} aria-hidden="true" />)}{Array.from({ length: new Date(year, selectedMonth, 0).getDate() }, (_, index) => {
    const day = index + 1;
    const date = `${month}-${String(day).padStart(2, '0')}`;
    return <span key={day} className={`member-day ${days.has(date) ? 'attended' : ''} ${date === data.referenceDate ? 'today' : ''}`} aria-label={`${date}${days.has(date) ? ' 출석' : ''}`} aria-current={date === data.referenceDate ? 'date' : undefined}>{day}</span>;
  })}</div><p className="member-caption">● 출석 완료 · 테두리: 오늘</p><p>이번 달 <strong>{days.size}일</strong> 함께했어요.</p></Card><Card title="출석 내역">{visits.length ? visits.slice().sort((left, right) => right.visited_on.localeCompare(left.visited_on)).map(row => <div className="member-list-row" key={row.id}><strong>{row.visited_on}</strong><span className="member-chip">출석 완료</span></div>) : <Empty>이 달의 출석 기록이 없습니다.</Empty>}</Card><Card title="출석 안내"><p>방문 출석은 센터에서 확인 후 등록하며 운동 기록과 별도로 집계됩니다. 누락된 출석은 데스크에 문의해 주세요.</p><Contact phone={data.center?.phone} /></Card></>;
}

function Membership({ data }: { data: Operations }) {
  const [selected, setSelected] = useState<Product | null>(null);
  return <>{data.passes.length ? data.passes.map(pass => <PassCard key={pass.id} pass={pass} data={data} />) : <Card title="내 회원권"><Empty>등록된 회원권이 없습니다.</Empty></Card>}<Card title="회원권 연장 · 상품 안내"><p>원하는 상품을 확인하고 센터에 문의하세요. 결제와 이용 시작일은 센터 확인 후 확정됩니다.</p>{data.products.filter(row => row.active !== false).map(row => <article className="member-product" key={row.id}><div className="member-row"><h4>{row.name}</h4><strong>{money(row.price)}</strong></div><p>{row.days}일 · {row.kind === 'PERIOD' ? '기간권' : `${row.count}회`}</p><button onClick={() => setSelected(row)}>이 상품으로 연장 문의</button></article>)}{!data.products.length && <Empty>등록된 상품이 없습니다.</Empty>}</Card><Card title="결제 내역">{data.payments.length ? data.payments.slice().sort((left, right) => (right.paid_on || '').localeCompare(left.paid_on || '')).map(row => <details className="member-payment" key={row.id}><summary><span>{data.products.find(product => product.id === row.product_id)?.name || '회원권'}<small>{row.paid_on || '결제일 미정'}</small></span><strong>{money(row.amount)}</strong></summary><p>{label(row.status)} · {label(row.method)}</p>{row.adjustments?.map((adjustment, index) => <p key={index}>{label(adjustment.action)} · {money(adjustment.amount)} · {adjustment.reason}</p>)}</details>) : <Empty>결제 내역이 없습니다.</Empty>}</Card>{selected && <Dialog title="회원권 연장 문의" close={() => setSelected(null)}><h3>{selected.name}</h3><p>{money(selected.price)} · {selected.days}일</p><p>센터에 상품명과 희망 시작일을 알려 주세요. 앱에서 자동 결제하거나 연장 신청을 접수하지 않습니다.</p><Contact phone={data.center?.phone} title="센터에 연장 문의하기" /></Dialog>}</>;
}

export function DataViews({ tab, me, navigate }: { tab: Tab; me: Me; navigate: (tab: Tab) => void }) {
  const [data, setData] = useState<Operations | null>(null);
  const [workouts, setWorkouts] = useState<Workout[]>([]);
  const [operationsError, setOperationsError] = useState('');
  const [workoutsError, setWorkoutsError] = useState('');
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Workout | null>(null);
  useEffect(() => {
    let current = true;
    setLoading(true);
    const controller = new AbortController();
    Promise.allSettled([api<Operations>('/operations', { signal: controller.signal }), api<{ sessions: Workout[] }>('/sessions', { signal: controller.signal })]).then(([operations, sessions]) => {
      if (!current) return;
      setData(null);
      setWorkouts([]);
      setOperationsError('');
      setWorkoutsError('');
      if (operations.status === 'fulfilled' && operations.value && /^\d{4}-\d{2}-\d{2}$/.test(operations.value.referenceDate) && ['products', 'passes', 'attendance', 'payments'].every(key => Array.isArray(operations.value[key as keyof Operations]))) {
        const result = operations.value;
        setData({ ...result, passes: result.passes.filter(row => row.member_id === me.user.id), attendance: result.attendance.filter(row => row.member_id === me.user.id), payments: result.payments.filter(row => row.member_id === me.user.id) });
      } else setOperationsError(operations.status === 'rejected' ? messageOf(operations.reason) : '회원 이용 정보를 확인할 수 없습니다.');
      if (sessions.status === 'fulfilled' && Array.isArray(sessions.value?.sessions)) setWorkouts(sessions.value.sessions.filter(row => row.user_id === me.user.id).sort((left, right) => right.started_at - left.started_at));
      else setWorkoutsError(sessions.status === 'rejected' ? messageOf(sessions.reason) : '운동 기록을 확인할 수 없습니다.');
      setPage(1);
      setLoading(false);
    });
    return () => { current = false; controller.abort(); };
  }, [me.user.id, revision]);
  const retry = () => setRevision(value => value + 1);
  const failure = (message: string) => <Card title="연결을 확인해 주세요"><p role="alert">{message}</p><button onClick={retry}>다시 불러오기</button></Card>;
  if (loading) return <Card title="내 기록"><p role="status" aria-busy="true">내 기록을 불러오고 있어요…</p></Card>;
  const activePass = data?.passes.find(row => passStatus(row, data.referenceDate) === 'ACTIVE');
  const visits = data?.attendance.filter(row => row.status === 'PRESENT') || [];
  const pages = Math.max(1, Math.ceil(workouts.length / 10));
  return <div className="member-mobile">
    {tab === 'home' && <><header className="member-welcome"><span>{me.user.center_name || 'MY BOXING CLUB'}</span><h2>{me.user.name}님,<br />오늘도 나를 위한 한 라운드.</h2><p>꾸준한 오늘이 더 강한 내일을 만들어요.</p></header>{operationsError ? failure(operationsError) : activePass && data ? <PassCard pass={activePass} data={data} /> : <Card title="내 회원권"><Empty>현재 이용 가능한 회원권이 없습니다.</Empty><button onClick={() => navigate('membership')}>회원권 알아보기</button></Card>}<div className="member-stats"><div><strong>{operationsError ? '—' : new Set(visits.filter(row => row.visited_on.startsWith(data!.referenceDate.slice(0, 7))).map(row => row.visited_on)).size}</strong><span>이번 달 출석</span></div><div><strong>{workoutsError ? '—' : workouts.length}</strong><span>누적 운동</span></div><div><strong>{operationsError ? '—' : visits.some(row => row.visited_on === data?.referenceDate) ? '완료' : '미등록'}</strong><span>오늘 출석</span></div></div><div className="member-shortcuts"><button onClick={() => navigate('attendance')}><Icon kind="attendance" />출석 확인</button><button onClick={() => navigate('membership')}><Icon kind="membership" />회원권 연장</button><button onClick={() => navigate('profile')}><Icon kind="profile" />내 정보</button></div>{workoutsError ? failure(workoutsError) : <Card title="최근 운동"><WorkoutList rows={workouts.slice(0, 3)} select={setSelected} /><button onClick={() => navigate('workouts')}>운동 기록 모두 보기</button></Card>}{data?.payments.some(row => row.status === 'UNPAID') && <Card title="확인이 필요한 결제"><p>아직 수납되지 않은 내역이 있어요.</p><button onClick={() => navigate('membership')}>결제 내역 확인</button></Card>}{data && <Card title={me.user.center_name || '우리 센터'}><dl className="member-center"><dt>주소</dt><dd>{data.center?.address || '센터 등록 대기'}</dd><dt>평일</dt><dd>{data.center?.weekday_hours || '센터에 문의'}</dd><dt>주말</dt><dd>{data.center?.weekend_hours || '센터에 문의'}</dd></dl><Contact phone={data.center?.phone} /></Card>}</>}
    {tab === 'attendance' && (operationsError ? failure(operationsError) : data && <Attendance data={data} />)}
    {tab === 'membership' && (operationsError ? failure(operationsError) : data && <Membership data={data} />)}
    {tab === 'workouts' && (workoutsError ? failure(workoutsError) : <Card title={`나의 운동 ${workouts.length}회`}><WorkoutList rows={workouts.slice((page - 1) * 10, page * 10)} select={setSelected} /><div className="member-row"><button disabled={page === 1} onClick={() => setPage(value => value - 1)}>이전</button><span>{page} / {pages}</span><button disabled={page === pages} onClick={() => setPage(value => value + 1)}>다음</button></div></Card>)}
    <footer className="member-sync">센터 기록 기준 · <button onClick={retry}>새로고침</button></footer>
    {selected && <WorkoutDetail row={selected} close={() => setSelected(null)} />}
  </div>;
}
