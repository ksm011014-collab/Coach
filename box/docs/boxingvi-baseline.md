# BoxingVI 실험 모델

2026-10-30에 공식 저장소의 공개 Google Drive에서 관절 좌표와 라벨 파일 20개(51,640,309 bytes)를 다운로드하고 첫 펀치 분류 모델을 학습했다. 원본 RGB 영상은 다운로드하지 않았다.

- 출처: https://github.com/Bikudebug/BoxingVI
- 공개 폴더: https://drive.google.com/drive/folders/1Vyl8twJQ1qkqEPwhvfsrJsJ8nLQ92uoy
- 논문: https://arxiv.org/abs/2511.16524

## 데이터 검증

논문은 20개 영상과 6,915개 클립을 설명하지만 다운로드한 폴더에는 V1–V10이 있다. 공식 S1–S15/S16–S20 분할은 재현하지 않았다.

9개 파일은 `(clips, 25, 17, 2)` 형태이며 엑셀의 유효 라벨 행 수와 클립 수가 일치했다. 파일별 행 순서가 클립 순서와 대응한다고 가정했다. RGB 영상을 통한 대응 검수는 하지 않았다. 라벨 대소문자와 앞뒤 공백을 정규화했다.

V6는 `(46497, 1, 17, 3)` 형태이며 라벨은 685개다. 프레임 인덱스 대응을 확인하지 못했으므로 제외했다. 나머지 4,766개 클립 중 유효 프레임이 2개 미만인 9개를 제외해 총 4,757개를 사용했다.

## 학습과 평가

모델은 CPU에서 학습한 ExtraTrees 200개 트리다. 골반 중심 이동, 몸통 길이 정규화, 16개 시점 보간 후 관절 위치와 속도 요약값을 사용한다. GPU 딥러닝 모델은 아직 학습하지 않았다.

영상 하나를 통째로 검증용으로 남기는 9회 교차검증을 수행했다. 같은 영상의 클립을 학습과 검증에 섞지 않았다. 영상 간 동일 클립 해시도 검사했으며 중복 제거 대상은 없었다. 선수 식별 정보가 없으므로 사람 단위 분리 검증이라고 주장할 수 없다. 검증 결과에 따른 하이퍼파라미터 탐색은 하지 않았다.

| 지표 | 결과 |
| --- | --- |
| 전체 교차검증 정확도 | 60.14% |
| Macro F1 | 0.5156 |
| 학습 폴드 최빈 클래스만 예측하는 기준 정확도 | 24.01% |
| 영상별 정확도 범위 | 4.46%–87.90% |

V4의 정확도는 4.46%로 특히 낮다. 시점·자세 차이 또는 라벨/좌표 대응 문제를 포함한 원인 조사가 필요하며, 현재 결과만으로 원인을 확정할 수 없다. 실서비스 적용을 승인하는 성능 검증 결과가 아니다.

최종 저장 모델은 전체 유효 데이터로 다시 학습했다. 보고된 수치는 최종 모델의 학습 데이터 점수가 아닌 교차검증 예측에서 계산했다. 모델 저장 후 재로딩한 예측이 원본과 동일한지도 확인했다.

## 파일과 재실행

`box/`에서 실행한다. 패키지는 애플리케이션 가상환경을 변경하지 않고 `.tools/boxingvi-packages`에 설치한다.

```powershell
.venv/Scripts/python.exe -m pip install --target .tools/boxingvi-packages gdown==6.5.1 scikit-learn==1.9.1 openpyxl==3.1.5 numpy==2.5.4
$env:PYTHONPATH = Join-Path (Get-Location) '.tools/boxingvi-packages'
.venv/Scripts/python.exe tools/download_boxingvi.py
.venv/Scripts/python.exe tools/train_boxingvi.py
```

- `artifacts/boxingvi/data/`: 원본 좌표와 라벨
- `artifacts/boxingvi/download-manifest.json`: 출처, 파일 크기, SHA-256
- `artifacts/boxingvi/baseline/model.joblib`: 최종 모델, 클래스 목록, 특징 버전
- `artifacts/boxingvi/baseline/report.json`: 클래스별 지표, 혼동행렬, 폴드 결과, 제외 내역
- `artifacts/boxingvi/baseline/predictions.json`: 클립별 교차검증 예측
- `tools/train_boxingvi.py`: 입력 전처리를 포함한 학습 코드

추론에는 `features_for_clip`으로 원본 COCO XY 클립을 변환한 뒤 저장 객체의 `model.predict`를 사용한다. 원본 입력은 최대 25프레임의 COCO 17관절 XY이며 0으로 채운 프레임을 제거한다. 학습 시 사용한 NumPy/scikit-learn 버전을 유지한다. Joblib 파일은 신뢰할 수 있는 자체 생성 파일만 로드한다.

## 적용 한계

- 잘라낸 펀치의 6종 분류만 다룬다. 대기/비펀치 검출, 펀치 시작·종료 감지, 자세 오류 평가는 포함하지 않는다.
- 현재 앱의 MediaPipe 입력과 AlphaPose 좌표 간 변환 및 실제 카메라 평가가 필요하다.
- 공개 접근과 상업적 사용 허용은 별개다. 상업 이용 조건은 아직 확인하지 못했다.
- 기존 앱, 실행 파일, 데이터베이스, Supabase 설정은 이 실험으로 변경하지 않았다. 운영 배포와 마이그레이션은 수행하지 않았다.
