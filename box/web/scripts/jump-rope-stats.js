window.JumpRopeStats = (() => {
  const duration = milliseconds => `${Math.floor(milliseconds / 60000)}:${String(Math.floor(milliseconds / 1000) % 60).padStart(2, '0')}`;
  const dayOf = value => new Intl.DateTimeFormat('sv-SE', {timeZone:'Asia/Seoul'}).format(new Date(value));
  class PaceSeries {
    constructor() { this.count = 0; this.buckets = new Map(); this.samples = []; this.second = 0; }
    update(seconds, count) {
      const second = Math.floor(seconds);
      if (count > this.count) this.buckets.set(second, (this.buckets.get(second) || 0) + count - this.count);
      this.count = count;
      while (this.second < second) {
        this.samples.push({second: ++this.second, pace:(this.buckets.get(this.second - 1) || 0) * 60});
        this.buckets.delete(this.second - 1);
      }
      this.samples = this.samples.slice(-60);
      return this.samples;
    }
  }
  function liveChart(samples) {
    const maximum = Math.max(60, ...samples.map(sample => sample.pace));
    const points = samples.map((sample, index) => `${30 + index / 59 * 260},${105 - sample.pace / maximum * 85}`).join(' ');
    return `<svg viewBox="0 0 310 135" role="img" aria-label="최근 60초 페이스 변화, 세로축 회/분"><path d="M30 15V105H295" fill="none" stroke="currentColor" opacity=".4"/><text x="0" y="22">${maximum}</text><text x="12" y="108">0</text><polyline points="${points}" fill="none" stroke="var(--accent)" stroke-width="2"/>${samples.length === 1 ? `<circle cx="30" cy="${105 - samples[0].pace / maximum * 85}" r="3" fill="var(--accent)"/>` : ''}<text x="30" y="128">${samples[0]?.second || 0}초</text><text x="255" y="128">${(samples[0]?.second || 0) + 59}초</text></svg>`;
  }
  function history(rows, metric = 'count') {
    const daily = new Map();
    for (const row of rows) {
      const day = dayOf(row.started_at);
      const total = daily.get(day) || {count:0, seconds:0};
      total.count += row.jump_count;
      total.seconds += row.duration_ms / 1000;
      daily.set(day, total);
    }
    const days = [...daily].sort(([first], [second]) => first.localeCompare(second)).map(([day, total]) => ({day,...total,pace:total.seconds ? total.count * 60 / total.seconds : 0}));
    if (!days.length) return '<p>저장된 줄넘기 기록이 없습니다.</p>';
    const visible = days.slice(-30);
    const maximum = Math.max(1,...visible.map(day => day[metric]));
    const unit = {count:'회',seconds:'초',pace:'회/분'}[metric];
    return `<p>최근 운동일 30일 · 한국 시간 · ${unit}</p><div class="jump-rope-chart" role="img" aria-label="날짜별 ${unit} 그래프. 상세 수치는 아래 표에 있습니다.">${visible.map(day => `<div><span>${day[metric].toFixed(metric === 'pace' ? 1 : 0)}</span><i style="height:${Math.max(1,day[metric] / maximum * 120)}px"></i><small>${day.day.slice(5)}</small></div>`).join('')}</div>${OperationsUI.table(['날짜','횟수','진행 시간','평균 페이스'],days.reverse().map(day => [day.day,`${day.count}회`,duration(day.seconds * 1000),`${day.pace.toFixed(1)}회/분`]))}`;
  }
  return {PaceSeries,liveChart,history,duration};
})();
