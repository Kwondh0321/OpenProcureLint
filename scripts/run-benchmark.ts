import { createHash } from 'node:crypto';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { analyzeText, ENGINE_VERSION, RULE_PACK_VERSION } from '../lib/analyzer.ts';

const documents = [
  {
    id: 'koreaexim-operations',
    textFile: '01_export_import_bank_it_operations.txt',
    title: '정보시스템·IT장비 통합 운영 및 유지관리',
    institution: '한국수출입은행',
    date: '2026-04-23',
    bidNumber: 'R26BK01483251',
    pages: 158,
    fileName: '01_export_import_bank_it_operations.pdf',
    sourceUrl: 'https://www.g2b.go.kr/pn/pnp/pnpe/UntyAtchFile/downloadFile.do?bidPbancNo=R26BK01483251&bidPbancOrd=000&fileSeq=4&fileType=&prcmBsneSeCd=03',
    noticeUrl: 'https://www.g2b.go.kr/link/PNPE027_01/single/?bidPbancNo=R26BK01483251&bidPbancOrd=000',
  },
  {
    id: 'insurance-security',
    textFile: '02_insurance_access_control_spec.txt',
    title: '보안 소프트웨어 업그레이드 및 라이선스 증설',
    institution: '보험개발원',
    date: '2026-01-13',
    bidNumber: 'R26BK01272416',
    pages: 3,
    fileName: '02_insurance_access_control_spec.pdf',
    sourceUrl: 'https://www.g2b.go.kr/pn/pnp/pnpe/UntyAtchFile/downloadFile.do?bidPbancNo=R26BK01272416&bidPbancOrd=000&fileSeq=2&fileType=&prcmBsneSeCd=01',
    noticeUrl: 'https://www.g2b.go.kr/link/PNPE027_01/single/?bidPbancNo=R26BK01272416&bidPbancOrd=000',
  },
  {
    id: 'uos-antivirus',
    textFile: '03_university_antivirus_spec.txt',
    title: '2025년 보안 소프트웨어 라이선스 구매(갱신)',
    institution: '서울시립대학교',
    date: '2025-02-24',
    bidNumber: 'R25BK00667478',
    pages: 5,
    fileName: '03_university_antivirus_spec.pdf',
    sourceUrl: 'https://www.g2b.go.kr/pn/pnp/pnpe/UntyAtchFile/downloadFile.do?bidPbancNo=R25BK00667478&bidPbancOrd=000&fileSeq=2&fileType=',
    noticeUrl: 'https://www.g2b.go.kr/link/PNPE027_01/single/?bidPbancNo=R25BK00667478&bidPbancOrd=000',
  },
  {
    id: 'changshin-virtualization',
    textFile: '04_groupware_virtualization_spec.txt',
    title: '그룹웨어 시스템 운영을 위한 가상화 인프라 증설',
    institution: '창신대학교',
    date: '2026-01-26',
    bidNumber: 'R26BK01294280',
    pages: 16,
    fileName: '04_groupware_virtualization_spec.pdf',
    sourceUrl: 'https://www.g2b.go.kr/pn/pnp/pnpe/UntyAtchFile/downloadFile.do?bidPbancNo=R26BK01294280&bidPbancOrd=000&fileSeq=2&fileType=&prcmBsneSeCd=01',
    noticeUrl: 'https://www.g2b.go.kr/link/PNPE027_01/single/?bidPbancNo=R26BK01294280&bidPbancOrd=001',
  },
  {
    id: 'kornu-vmware',
    textFile: '05_vmware_program_spec.txt',
    title: '가상화 솔루션 라이선스 구매 및 구축',
    institution: '나사렛대학교',
    date: '2025-11-12',
    bidNumber: 'R25BK01148136',
    pages: 2,
    fileName: '05_vmware_program_spec.pdf',
    sourceUrl: 'https://www.g2b.go.kr/pn/pnp/pnpe/UntyAtchFile/downloadFile.do?bidPbancNo=R25BK01148136&bidPbancOrd=000&fileSeq=3&fileType=',
    noticeUrl: 'https://www.g2b.go.kr/link/PNPE027_01/single/?bidPbancNo=R25BK01148136&bidPbancOrd=000',
  },
  {
    id: 'kari-db-security',
    textFile: '06_satellite_db_security_spec.txt',
    title: '협의체 위성정보 DB 보안 SW',
    institution: '한국항공우주연구원',
    date: '2025-07-16',
    bidNumber: 'R25BK00977493',
    pages: 2,
    fileName: '06_satellite_db_security_spec.pdf',
    sourceUrl: 'https://www.g2b.go.kr/pn/pnp/pnpe/UntyAtchFile/downloadFile.do?bidPbancNo=R25BK00977493&bidPbancOrd=000&fileSeq=2&fileType=',
    noticeUrl: 'https://www.g2b.go.kr/link/PNPE027_01/single/?bidPbancNo=R25BK00977493&bidPbancOrd=000',
  },
  {
    id: 'kornu-backup',
    textFile: '07_storage_backup_spec.txt',
    title: '백업시스템 개선 사업',
    institution: '나사렛대학교',
    date: '2025-06-20',
    bidNumber: 'R25BK00917733',
    pages: 3,
    fileName: '07_storage_backup_spec.pdf',
    sourceUrl: 'https://www.g2b.go.kr/pn/pnp/pnpe/UntyAtchFile/downloadFile.do?bidPbancNo=R25BK00917733&bidPbancOrd=000&fileSeq=3&fileType=',
    noticeUrl: 'https://www.g2b.go.kr/link/PNPE027_01/single/?bidPbancNo=R25BK00917733&bidPbancOrd=000',
  },
  {
    id: 'kftc-ai-infra',
    textFile: '08_control_room_server_spec.txt',
    title: '전원적 AI 통합 인프라 구축 관련 전산기기 도입',
    institution: '금융결제원',
    date: '2025-07-04',
    bidNumber: 'R25BK00943387',
    pages: 33,
    fileName: '08_control_room_server_spec.pdf',
    sourceUrl: 'https://www.g2b.go.kr/pn/pnp/pnpe/UntyAtchFile/downloadFile.do?bidPbancNo=R25BK00943387&bidPbancOrd=000&fileSeq=2&fileType=',
    noticeUrl: 'https://www.g2b.go.kr/link/PNPE027_01/single/?bidPbancNo=R25BK00943387&bidPbancOrd=000',
  },
  {
    id: 'daegu-cadence',
    textFile: '09_ic_design_tool_spec.txt',
    title: '교육운영을 위한 Cadence 라이선스 구매',
    institution: '대구대학교 산학협력단',
    date: '2025-03-07',
    bidNumber: 'R25BK00692797',
    pages: 2,
    fileName: '09_ic_design_tool_spec.pdf',
    sourceUrl: 'https://www.g2b.go.kr/pn/pnp/pnpe/UntyAtchFile/downloadFile.do?bidPbancNo=R25BK00692797&bidPbancOrd=000&fileSeq=3&fileType=',
    noticeUrl: 'https://www.g2b.go.kr/link/PNPE027_01/single/?bidPbancNo=R25BK00692797&bidPbancOrd=000',
  },
  {
    id: 'chungcheong-maintenance',
    textFile: '10_it_maintenance_scope.txt',
    title: '2026학년도 전산장비 통합유지보수',
    institution: '충청대학교',
    date: '2026-02-06',
    bidNumber: 'R26BK01322761',
    pages: 35,
    fileName: '10_it_maintenance_scope.pdf',
    sourceUrl: 'https://www.g2b.go.kr/pn/pnp/pnpe/UntyAtchFile/downloadFile.do?bidPbancNo=R26BK01322761&bidPbancOrd=000&fileSeq=2&fileType=&prcmBsneSeCd=03',
    noticeUrl: 'https://www.g2b.go.kr/link/PNPE027_01/single/?bidPbancNo=R26BK01322761&bidPbancOrd=000',
  },
] as const;

const projectRoot = resolve(import.meta.dirname, '..');
const textRoot = resolve(projectRoot, '..', 'extracted_text');
const sourceDocumentRoot = resolve(projectRoot, '..', 'source_docs');
const outputDir = resolve(projectRoot, 'data');
mkdirSync(outputDir, { recursive: true });

const results = documents.map(({ textFile, ...document }) => {
  const text = readFileSync(resolve(textRoot, textFile), 'utf8');
  return {
    ...document,
    sha256: createHash('sha256').update(readFileSync(resolve(sourceDocumentRoot, document.fileName))).digest('hex'),
    format: 'PDF' as const,
    analysis: analyzeText(text),
  };
});

const payload = {
  generatedAt: new Date().toISOString(),
  engineVersion: ENGINE_VERSION,
  rulePackVersion: RULE_PACK_VERSION,
  source: '나라장터 공개 첨부문서',
  documents: results,
};

writeFileSync(resolve(outputDir, 'benchmark-results.json'), `${JSON.stringify(payload, null, 2)}\n`);

for (const result of results) {
  console.log(`${String(result.analysis.score).padStart(3)}  ${result.institution}  ${result.title}`);
}
