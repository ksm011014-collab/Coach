import { useEffect, useRef, type ReactNode } from 'react';
import type { Pass, Workout } from './types';

export const money = (value: number) => `${Number(value || 0).toLocaleString('ko-KR')}원`;
export const dateTime = (value: number) => new Date(value * 1000).toLocaleString('ko-KR', { month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' });
export const duration = (row: Workout) => row.ended_at == null ? '운동 중' : `${Math.max(0, Math.round((row.ended_at - row.started_at) / 60))}분`;
const labels: Record<string, string> = { ACTIVE: '유효', PAUSED: '휴회', CANCELLED: '취소', EXPIRED: '만료', UPCOMING: '시작 전', PAID: '수납', UNPAID: '미납', PARTIAL_REFUND: '부분 환불', REFUNDED: '환불', REFUND: '환불', CARD: '카드', CASH: '현금', TRANSFER: '계좌 이체', KAKAOPAY: '카카오페이', EASY_PAY: '간편결제' };
export const label = (value: string) => labels[value] || value;
export function passStatus(pass: Pass, today: string) {
  if (pass.status !== 'ACTIVE') return pass.status;
  if (pass.end_on < today || pass.remaining === 0) return 'EXPIRED';
  return pass.start_on > today ? 'UPCOMING' : 'ACTIVE';
}
export function Card({ title, children }: { title: string; children: ReactNode }) {
  return <section className="member-card"><h3>{title}</h3>{children}</section>;
}
export function Empty({ children }: { children: ReactNode }) { return <p className="member-empty">{children}</p>; }
export function Contact({ phone, title = '센터에 전화하기' }: { phone?: string; title?: string }) {
  const number = (phone || '').replace(/[^\d+]/g, '');
  return /^\+?\d{7,15}$/.test(number) ? <a className="member-primary" href={`tel:${number}`}>{title}</a> : <Empty>센터에 등록된 전화번호가 없습니다. 데스크에 문의해 주세요.</Empty>;
}
export function Icon({ kind }: { kind: string }) {
  const paths: Record<string, string> = { home: 'M3 11 12 3 21 11 M5 10v11h14V10 M9 21v-8h6v8', attendance: 'M8 2v4 M16 2v4 M3 10h18 M3 5h18v16H3z', workouts: 'M3 12h4l3-8 4 16 3-8h4', membership: 'M3 5h18v14H3z M3 10h18 M6 15h5', profile: 'M4 21v-3a4 4 0 0 1 4-4h8a4 4 0 0 1 4 4v3 M12 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8' };
  return <svg className="nav-icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={paths[kind] || paths.home} /></svg>;
}
export function Dialog({ title, children, close }: { title: string; children: ReactNode; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    ref.current?.showModal();
    return () => { if (previous?.isConnected) previous.focus(); };
  }, []);
  return <dialog ref={ref} className="member-dialog" aria-labelledby="member-dialog-title" onCancel={close} onClose={close}><header><h2 id="member-dialog-title">{title}</h2><button onClick={close} aria-label="닫기">×</button></header>{children}<button onClick={close}>닫기</button></dialog>;
}
