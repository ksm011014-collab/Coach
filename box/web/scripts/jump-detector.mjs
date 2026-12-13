export class JumpDetector {
  constructor() {
    this.count = 0;
    this.reset();
  }

  reset() {
    this.baseline = null;
    this.samples = [];
    this.airborne = null;
    this.last = null;
    this.landed = -Infinity;
  }

  update(result) {
    const timestamp = result.timestamp;
    if (!Number.isFinite(timestamp) || (this.last !== null && timestamp <= this.last)) return '추적 대기';
    if (this.last !== null && timestamp - this.last > 250) this.reset();
    this.last = timestamp;
    const points = result.poses?.[0]?.landmarks;
    const required = [11, 12, 23, 24, 27, 28];
    if (!result.multiplePeopleCheck || result.poses?.length !== 1 || !points || required.some(index => {
      const point = points[index];
      return !point || ![point.x, point.y, point.visibility].every(Number.isFinite) || point.visibility < 0.7 || (point.presence ?? 1) < 0.7 || point.x < 0 || point.x > 1 || point.y < 0 || point.y > 1;
    })) {
      this.reset();
      return '한 사람의 어깨부터 발까지 화면에 보여주세요';
    }
    const hip = (points[23].y + points[24].y) / 2;
    const feet = [points[27].y, points[28].y];
    const scale = (feet[0] + feet[1]) / 2 - (points[11].y + points[12].y) / 2;
    if (scale < 0.25) { this.reset(); return '카메라를 전신이 크게 보이도록 맞춰주세요'; }
    if (!this.baseline) {
      this.samples.push({ hip, feet, scale, timestamp });
      while (this.samples.length && timestamp - this.samples[0].timestamp > 800) this.samples.shift();
      if (this.samples.length >= 8 && timestamp - this.samples[0].timestamp >= 600) {
        if (Math.max(...this.samples.map(sample => sample.hip)) - Math.min(...this.samples.map(sample => sample.hip)) < scale * 0.025) {
          const average = getter => this.samples.reduce((sum, sample) => sum + getter(sample), 0) / this.samples.length;
          this.baseline = { hip: average(sample => sample.hip), feet: [0, 1].map(index => average(sample => sample.feet[index])), scale };
        }
      }
      return '준비: 1초 동안 양발을 바닥에 붙이고 서세요';
    }
    const base = this.baseline;
    const rise = (base.hip - hip) / base.scale;
    const footRise = Math.min(...feet.map((value, index) => (base.feet[index] - value) / base.scale));
    if (Math.abs(scale / base.scale - 1) > 0.2) { this.reset(); return '위치 변경 감지 · 다시 준비하세요'; }
    if (!this.airborne && timestamp - this.landed >= 180 && rise > 0.035 && footRise > 0.025) this.airborne = timestamp;
    if (this.airborne !== null) {
      const duration = timestamp - this.airborne;
      if (duration > 1000) { this.reset(); return '다시 양발을 바닥에 붙여주세요'; }
      if (rise < 0.018 && footRise < 0.018) {
        if (duration >= 70) this.count++;
        this.airborne = null;
        this.landed = timestamp;
      }
    } else if (Math.abs(rise) < 0.025 && Math.abs(footRise) < 0.025) {
      base.hip = base.hip * 0.98 + hip * 0.02;
      base.feet = base.feet.map((value, index) => value * 0.98 + feet[index] * 0.02);
    }
    return '점프 추적 중 · 양발 점프 후 착지하면 1회';
  }
}
