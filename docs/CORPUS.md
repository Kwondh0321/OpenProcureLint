# 대규모 실문서 코퍼스

OpenProcureLint는 문서 수를 성능 수치로 오해하지 않습니다. 대규모 코퍼스는 표현과 형식의 범위를 넓히는 용도이고, 실제 정확도 주장은 독립 검수한 정답 라벨에서만 계산합니다.

## 구성

| 계층 | 목적 | 기본 규모 | 공개 원칙 |
| --- | --- | ---: | --- |
| 메타데이터 인벤토리 | 공고·첨부 후보의 모집단 파악 | 수만 건 이상 | 공식 URL, 공고번호, 비식별 메타데이터 |
| 로컬 원문 코퍼스 | 파서·규칙의 대규모 회귀 분석 | 5,000건, 설정으로 확장 | 원문은 Git 밖에 저장 |
| 층화 검수 표본 | 실제 문서 Precision/Recall 평가 | 400건(개발 200 + 봉인 테스트 200) | 재배포 조건 확인 후 라벨·파생 통계 공개 |
| 기존 합성 정답셋 | 빠른 규칙 단위 회귀 검사 | 52건 | CC0-1.0 |

`data/corpus-config.json`의 수치는 실행 기본값일 뿐 상한이 아니다. 종료일 `today`는 실행일로 해석되며, `--target`으로 규모를 늘릴 수 있고 모든 단계는 중단 후 재실행해 이어받는다.

## 공식 데이터 소스와 범위

수집기는 공공데이터포털의 `조달청_나라장터 입찰공고정보서비스`를 사용한다. 용역·물품·공사·외자·기타 공고의 `ntceSpecFileNm1..10`과 `ntceSpecDocUrl1..10`만 선택하고, API가 반환하는 담당자 이름·전화·전자우편은 저장하지 않는다. 원문 다운로드는 HTTPS `*.g2b.go.kr`만 허용한다.

API 메타데이터의 이용허락과 개별 첨부문서의 재배포 가능성은 같지 않을 수 있다. 그래서 원문은 기본적으로 `work/corpus/raw`에만 두고, 저장소에는 스키마·수집 코드·검증 방법만 넣는다.

## 준비

1. [공공데이터포털 API 페이지](https://www.data.go.kr/data/15129394/openapi.do)에서 활용신청한다. 개발·운영 계정은 자동승인으로 안내되어 있다.
2. 셸에 키를 설정한다. 값은 로그나 manifest에 기록되지 않는다.

```bash
export DATA_GO_KR_SERVICE_KEY='발급받은-일반-인증키'
```

프로젝트에 Node/pnpm이 설치되지 않은 Mac이라면 먼저 Node.js LTS를 설치한 다음 `corepack enable`을 실행하거나 `npm install -g pnpm`을 사용할 수 있다.

## 실행

현재 10건으로 전체 흐름을 빠르게 검증한다.

```bash
pnpm corpus:verify-seed
```

공식 API에서 메타데이터와 원문을 수집하고 분석한다. 기본 목표는 5,000건이며 `--target` 값으로 확장한다.

```bash
pnpm corpus:collect --target 5000
pnpm corpus:analyze --concurrency 2
pnpm corpus:profile --target 5000
pnpm corpus:sample --size 400
```

메타데이터만 먼저 모을 수도 있다.

```bash
pnpm corpus:collect --metadata-only
```

API 호출 상한에 도달하거나 실행을 중단해도 `work/corpus/state`의 날짜 구간 체크포인트와 후보 인벤토리에서 재개한다. 명시적으로 다시 탐색할 때만 `--refresh`를 사용한다.

검수 CSV가 이미 있으면 `corpus:sample`은 사람이 입력한 라벨을 보호하기 위해 중단한다. 기존 파일에 입력이 전혀 없음을 확인한 경우에만 `--force`로 새 표본을 생성한다.

다른 디스크에 코퍼스를 두려면 모든 명령에 `--root /absolute/path`를 붙이거나 `OPENPROCURELINT_CORPUS_ROOT`를 설정한다.

## 표본 설계

- 75%는 소프트웨어·정보시스템·클라우드·보안·라이선스 등 위험 풍부(risk-enriched) 층에서 뽑는다.
- 25%는 해당 키워드가 없는 일반 조달 문서 대조군에서 뽑아 오탐을 확인한다.
- 연도·업무구분·기관을 분산하고, 최신 공고 차수만 남긴다.
- 공고당 최대 2개 첨부, 기관당 기본 최대 100개를 허용한다.
- 파일 내용 SHA-256으로 다른 URL의 동일 원문을 제거한다.
- 검수 표본은 점수대·형식·연도·위험/대조군 층에서 결정적으로 추출하며 포함확률 역수 가중치를 CSV에 기록한다.

## 독립 검수와 성능 산출

두 검수자는 [실문서 라벨링 가이드](./LABELING_GUIDE.md)를 먼저 읽는다. `work/corpus/review/labels-development.csv`와 별도로 보관한 `labels-test.csv`에서 서로의 판정을 보지 않고 다음을 입력한다. 통합 인덱스 `labels.csv`도 함께 생성되지만 규칙 개발 중에는 test 파일을 열지 않는다.

- 검수자는 엔진 점수·탐지 규칙·점수대가 제거된 블라인드 CSV만 본다.
- `reviewer_a_lockin`, `reviewer_b_lockin`: `yes` 또는 `no`
- `reviewer_a_rule_ids`, `reviewer_b_rule_ids`: 해당 규칙 ID를 세미콜론으로 구분
- 합의 후 `adjudicated_lockin`, `adjudicated_rule_ids`, `adjudicated_notes`

`evaluation_split=development` 행만 보고 규칙과 점수 임계값을 개선한다. 개선을 끝낸 뒤 `test` 행의 라벨을 확정하고 한 번 평가한다.

```bash
pnpm corpus:evaluate-labeled --split development --threshold 35
pnpm corpus:evaluate-labeled --split test --threshold 35
```

결과는 `work/corpus/review/evaluation-test.json`에 문서 단위 Precision, Recall, F1, specificity, AUROC, 근사 95% 신뢰구간, 규칙 단위 지표, 두 검수자의 Cohen's kappa와 함께 기록한다. 봉인 test 200건의 이중 검수·합의 라벨과 kappa 0.6 이상을 충족하기 전에는 결과가 `internal-validation-only`로 표시된다. Vendor Lock-in Score는 확률이 아니므로 확률 예측용 Brier score로 평가하지 않는다.

## 품질 게이트

`corpus:profile`은 다음을 자동 검사한다.

- grain: 한 행은 내려받은 조달 첨부문서 하나
- primary key: `documentId`
- 공고번호·제목·기관·일자·출처·해시 완전성 98% 이상
- SHA-256 파일 유일성 98% 이상
- 파싱·규칙 분석 성공률 95% 이상
- 단일 기관 비중 10% 이하
- PDF와 HWP/HWPX 형식 범위
- 연도·업무구분·위험/대조군 분포

스캔 PDF처럼 Node 일괄 실행에서 OCR이 필요한 문서는 실패로 숨기지 않고 `needsOcr` 큐로 분리한다. 웹 업로드 분석은 브라우저 OCR을 계속 사용한다.

## 생성물

```text
work/corpus/
├── manifests/documents.jsonl       # 공고·출처·해시·로컬 경로
├── raw/<year>/<category>/...       # 원문, Git 제외
├── processed/analysis.jsonl        # 파싱·탐지 결과
├── processed/quality-profile.json  # 자동 품질 게이트
├── review/labels-development.csv   # 규칙 개선용 독립 검수표
├── review/labels-test.csv          # 봉인된 최종 평가표
├── review/evaluation-test.json     # 실문서 성능·신뢰구간
└── state/                           # 재개 체크포인트와 실패 기록
```
