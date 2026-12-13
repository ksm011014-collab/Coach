from copy import deepcopy
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED
from hashlib import sha256
import json
from lxml import etree

BASE = Path(__file__).resolve().parent.parent
SOURCE = Path('C:/Users/ksm01/Downloads')
NS = {'w': 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'}
W = '{' + NS['w'] + '}'
FILES = {
    12: '12주차_학생용_활동지_최종본_F (1).docx',
    13: '13주차_별첨5_진로준비계획서.docx',
    14: '14주_학생용_활동지.docx',
}

def write_text(paragraph, text, size=None):
    runs = paragraph.findall(W + 'r')
    if runs:
        run = runs[0]
        for other in runs:
            for child in list(other):
                if child.tag != W + 'rPr':
                    other.remove(child)
    else:
        run = etree.SubElement(paragraph, W + 'r')
        pattern = paragraph.find('./' + W + 'pPr/' + W + 'rPr')
        if pattern is not None:
            run.append(deepcopy(pattern))
    if size is not None:
        properties = run.find(W + 'rPr')
        if properties is None:
            properties = etree.SubElement(run, W + 'rPr')
        font_size = properties.find(W + 'sz')
        if font_size is None:
            font_size = etree.SubElement(properties, W + 'sz')
        font_size.set(W + 'val', str(int(size * 2)))
    for index, line in enumerate(text.split('\n')):
        if index:
            etree.SubElement(run, W + 'br')
        node = etree.SubElement(run, W + 't')
        node.set('{http://www.w3.org/XML/1998/namespace}space', 'preserve')
        node.text = line

def prop(paragraph, name, value='1'):
    properties = paragraph.find(W + 'pPr')
    if properties is None:
        properties = etree.Element(W + 'pPr')
        paragraph.insert(0, properties)
    item = properties.find(W + name)
    if item is None:
        item = etree.SubElement(properties, W + name)
    item.set(W + 'val', value)

def fill(table, row_index, col_index, text):
    cell = table.findall(W + 'tr')[row_index].findall(W + 'tc')[col_index]
    paragraphs = cell.findall(W + 'p')
    write_text(paragraphs[0], text)
    for paragraph in paragraphs[1:]:
        write_text(paragraph, '')

def rows(table, contents, start=1):
    for row_index, values in enumerate(contents, start):
        for col_index, value in enumerate(values):
            if value is not None:
                fill(table, row_index, col_index, value)

def linked_note(paragraph, relations, labels):
    write_text(paragraph, '직무 탐구 참고: ', 8)
    for number, (label, url) in enumerate(labels):
        relationship_id = 'rIdCareerSource' + str(number)
        relationship = etree.SubElement(relations, '{http://schemas.openxmlformats.org/package/2006/relationships}Relationship')
        relationship.attrib.update({'Id': relationship_id, 'Type': 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink', 'Target': url, 'TargetMode': 'External'})
        link = etree.SubElement(paragraph, W + 'hyperlink')
        link.set('{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id', relationship_id)
        run = etree.SubElement(link, W + 'r')
        properties = etree.SubElement(run, W + 'rPr')
        etree.SubElement(properties, W + 'sz').set(W + 'val', '16')
        etree.SubElement(properties, W + 'color').set(W + 'val', '246DB0')
        etree.SubElement(properties, W + 'u').set(W + 'val', 'single')
        etree.SubElement(run, W + 't').text = label + ('  ' if number + 1 < len(labels) else '')

audit = []
for week, source_name in FILES.items():
    source_path = SOURCE / source_name
    with ZipFile(source_path) as archive:
        package = {info.filename: archive.read(info.filename) for info in archive.infolist()}
    original = dict(package)
    root = etree.fromstring(package['word/document.xml'])
    body = root.find(W + 'body')
    paragraphs = body.findall(W + 'p')
    tables = body.findall(W + 'tbl')
    for table in tables:
        first_row = table.findall(W + 'tr')[0]
        cells = first_row.findall(W + 'tc')
        if len(cells) == 4 and ''.join(cells[0].itertext()).strip() == '학번':
            fill(table, 0, 1, '202027028')
            fill(table, 0, 3, '김승민')
        for row in table.findall(W + 'tr'):
            properties = row.find(W + 'trPr')
            if properties is None:
                properties = etree.Element(W + 'trPr')
                row.insert(0, properties)
            if properties.find(W + 'cantSplit') is None:
                etree.SubElement(properties, W + 'cantSplit')
        first_paragraphs = first_row.findall('.//' + W + 'p')
        for paragraph in first_paragraphs:
            prop(paragraph, 'keepNext')
    if week == 12:
        write_text(paragraphs[0], '202027028 김승민', 17)
        write_text(paragraphs[1], '12주차 활동지  |  무인항공기학부 4학년  |  희망 직무: 드론엔지니어', 9)
        experiences = [
            '팀 과제에서 맡은 내용을 정리하고 진행 상황을 공유했다.',
            '전공 문제를 풀며 단위를 맞추고 계산 결과를 확인했다.',
            '과제 오류가 생기면 조건을 하나씩 확인하며 원인을 찾았다.',
            '과제 마감일을 기록하고 해야 할 일을 나누어 진행했다.',
            '조별 활동에서 다른 의견을 듣고 역할을 조율했다.',
            '전공 자료를 검색하고 표와 발표 자료로 정리했다.',
            '실습 안전수칙을 확인하고 참고한 자료의 출처를 표시했다.',
            '수리: 비행 데이터를 직접 계산하고 해석한 경험을 더 쌓고 싶다.',
        ]
        for row_index, value in enumerate(experiences, 1):
            fill(tables[1], row_index, 1, value)
        fill(tables[2], 1, 0, '세분류 1개')
        fill(tables[2], 1, 1, '소형무인기비행체개발 (15090105)')
        fill(tables[3], 0, 0, '분류번호\n(기본 코드)')
        rows(tables[3], [
            ['1509010505', '소형 멀티콥터 개발', '4'],
            ['1509010504', '소형무인기 계통 설계', '5'],
            ['1509010502', '소형무인기 성능분석', '6'],
        ])
        relations = etree.fromstring(package['word/_rels/document.xml.rels'])
        linked_note(paragraphs[4], relations, [
            ('NCS 직무 분류·능력단위', 'https://www.ncs.go.kr/blind/bl04/RecrtNotifDetail.do?recrtNo=20240508140011'),
            ('직무사전 수준 참고', 'https://job.asamaru.net/직무/소형무인기비행체개발/'),
        ])
        package['word/_rels/document.xml.rels'] = etree.tostring(relations, xml_declaration=True, encoding='UTF-8', standalone=True)
        rows(tables[4], [
            ['소형 멀티콥터 개발', '구성품의 관계를 이해하고 설계 문제를 해결하는 능력', '문제해결, 디지털'],
            ['소형무인기 계통 설계', '전원·제어 연결을 파악하고 계산 근거를 설명하는 능력', '수리, 문제해결, 의사소통'],
            ['소형무인기 성능분석', '비행 데이터를 정리하여 목표 성능과 비교하는 능력', '수리, 디지털, 문제해결'],
        ])
        fill(tables[5], 1, 1, '문제해결 3회, 수리·디지털 각 2회')
        fill(tables[5], 2, 1, '문제해결·디지털을 중심으로 비교 예정\n(특강 기록 확인 후 별표 표시)')
        write_text(paragraphs[7], '④ 직무능력진단  (점수 합·평균은 진단 후 직접 입력)', 11.5)
        fill(tables[6], 5, 4, '자기관리\n(시간·자원 배분)')
        fill(tables[6], 8, 4, '문제해결·디지털\n(기술 이해·활용)')
        fill(tables[7], 0, 0, '직무수행능력 문항 훑어보기')
        fill(tables[7], 2, 1, '소형 멀티콥터 개발\n(진단 전 관심 능력단위)')
        prop(tables[7].findall(W + 'tr')[0].findall(W + 'tc')[0].find(W + 'p'), 'pageBreakBefore')
        write_text(paragraphs[9], '⑤ 4주 격차표 갱신  (현재 수준·격차는 진단 후 입력)', 11.5)
        prop(paragraphs[9], 'pageBreakBefore', '0')
        rows(tables[8], [
            ['수리', '', '단위 변환과 성능 계산을 반복 연습할 필요가 있다.', '', '주 2회 30분씩 계산 문제를 풀고 오답 원인을 적는다.'],
            ['디지털', '', '자료 정리를 넘어 비행 로그 분석 경험을 쌓고 싶다.', '', '주 2회 40분씩 Python으로 데이터를 표·그래프로 만든다.'],
            ['문제해결', '', '추측보다 기록과 비교를 통해 원인을 찾는 연습이 필요하다.', '', '주 1회 오류 사례를 원인·조치·결과 순서로 정리한다.'],
        ])
        fill(tables[9], 1, 1, '디지털: 비행 데이터를 정리하고 해석하는 능력\n(진단 후 우선순위 조정)')
        fill(tables[9], 2, 1, '주 2회 Python 연습을 실천하고 4주 동안 분석 기록 4개를 남긴다.')
    elif week == 13:
        write_text(paragraphs[0], '202027028 김승민', 21)
        write_text(paragraphs[1], '13주차 진로 준비 계획서 — 드론엔지니어', 11)
        fill(tables[0], 1, 1, '무인항공기학부 4학년')
        fill(tables[0], 1, 3, '드론엔지니어')
        rows(tables[1], [
            [None, '졸업 후 5년 전후', '드론 설계·시험 과정에서 문제를 해결하는 엔지니어로 성장한다.', '전공지식을 실제 제품의 성능과 안전 향상에 활용하고 싶다.'],
            [None, '졸업 시점~졸업 후 1년', '드론 개발·시험 분야 취업에 도전한다.', '현장에서 설계와 검증 과정을 배우며 실무 역량을 쌓고 싶다.'],
            [None, '남은 재학 기간', '전공 복습과 프로젝트 정리로 포트폴리오 1개를 완성한다.', '내가 이해한 내용과 수행할 수 있는 일을 구체적으로 보여주고 싶다.'],
        ])
        rows(tables[2], [
            [None, '자기관리: 일정 관리', '과제 마감일을 기록하고 작업을 나누어 진행했다.'],
            [None, '대인관계: 협업 태도', '조별 활동에서 의견을 듣고 맡은 역할을 수행했다.'],
            [None, '직업윤리: 안전·정확성', '실습 안전수칙과 자료 출처를 확인하려고 노력했다.'],
            [None, '수리: 성능 계산', '공식의 의미와 단위를 연결해 계산하는 연습이 더 필요하다.'],
            [None, '디지털: 데이터 분석', 'Python으로 비행 데이터를 처리하고 해석하는 능력을 키우고 싶다.'],
            [None, '문제해결: 원인 분석', '오류 원인과 조치 결과를 기록하는 습관을 보완하고 싶다.'],
        ])
        prop(paragraphs[6], 'pageBreakBefore')
        rows(tables[3], [
            ['수리', '전공 계산 5문제와 오답 정리', '월·목 20:00\n30분, 도서관', '주 10문제\n단위까지 확인', '막히면 풀이 예제 1개를 다시 본다.'],
            ['디지털', 'Python으로 데이터 정리·그래프 작성', '화·금 20:00\n40분, 집', '주 1개 기록\n4주간 4개', '피곤하면 예제 수정 10분부터 한다.'],
            ['문제해결', '오류 사례를 원인·조치·결과로 기록', '토 10:00\n60분, 집', '주 1개 사례\n재발 방안 작성', '원인이 불명확하면 질문 목록을 만든다.'],
        ])
        write_text(paragraphs[8], '4. 졸업 전후 단계별 로드맵', 13.5)
        fill(tables[4], 0, 0, '시기 (4학년 기준)')
        rows(tables[4], [
            ['이번 학기', '전공 기초 정리', '비행 원리·제어 개념 복습, 과제 마무리'],
            ['졸업 전', '성과 정리', '기존 과제·실습 자료로 포트폴리오 1개 작성'],
            ['졸업 직후~3개월', '지원 준비', '관심 기업 5곳 조사, 이력서·자기소개서 개선'],
            ['졸업 후 3~6개월', '실무 경험 기회 확보', '개발·시험 분야 신입 및 인턴 공고 지원'],
            ['졸업 후 6개월~1년', '직무 기초 보완', '지원 결과를 분석하고 부족한 기술을 학습'],
            ['입사 후 1~2년', '현장 적응', '시험 절차 습득, 작업 기록과 피드백 축적'],
        ])
        rows(tables[5], [['매주 일요일 20:00\n월말 종합 점검', '학습 횟수·분석 결과·지원 준비 진도를 기록한다.', '2주 연속 실천율 70% 미만이면 분량을 줄이고 시간을 재배치한다.']])
        fill(tables[6], 0, 0, '작은 실습도 근거와 결과를 남기며, 안전과 신뢰를 지키는 드론엔지니어로 성장하겠다.')
    else:
        write_text(paragraphs[1], '202027028 김승민', 17)
        write_text(paragraphs[2], '14주차 활동지 1/2 — 동기·시간·방해 요인  |  무인항공기학부 4학년', 9)
        write_text(paragraphs[3], '나의 목표는: 졸업 전 드론 분야 포트폴리오 1개 완성하기', 11.5)
        for blank in [paragraphs[0], paragraphs[4]]:
            properties = blank.find(W + 'pPr')
            if properties is None:
                properties = etree.SubElement(blank, W + 'pPr')
            spacing = properties.find(W + 'spacing')
            if spacing is None:
                spacing = etree.SubElement(properties, W + 'spacing')
            spacing.attrib.update({W + 'before':'0', W + 'after':'0', W + 'line':'20', W + 'lineRule':'exact'})
            write_text(blank, '', 1)
        rows(tables[1], [
            [None, '☑', '□', '드론 설계·시험에 대한 관심을 구체적인 결과물로 만든다.'],
            [None, '□', '☑', '주간 목표를 작게 나누고 쉬운 분석 예제부터 완성한다.'],
            [None, '□', '☑', '지도교수나 동기에게 계획을 공유하고 피드백을 구한다.'],
        ])
        rows(tables[2], [
            ['마감이 가까운 전공 과제 정리', '1', '월 19:00~20:00'],
            ['전공 계산 문제와 오답 정리', '2', '월·목 20:00~20:30'],
            ['Python 데이터 분석 연습', '2', '화·금 20:00~20:40'],
            ['포트폴리오 자료 분류', '2', '수 19:00~20:00'],
            ['오류 사례 분석 기록', '2', '토 10:00~11:00'],
            ['진로 정보 확인·주간 점검', '2', '일 19:30~20:30'],
            ['급한 단체 채팅 일정 응답', '3', '매일 18:00~18:10'],
            ['목적 없는 영상·SNS 보기', '4', '할 일 후 20분 이내'],
        ])
        rows(tables[3], [
            ['휴대폰 알림', '공부 중 알림이 오면', '방해금지 모드로 바꾸고 쉬는 시간에 본다.'],
            ['어려운 내용에서 멈춤', '20분 이상 같은 문제에 막히면', '막힌 부분을 적고 예제를 확인한 뒤 질문한다.'],
            ['피로와 미루기', '계획한 시간에 시작하기 싫으면', '10분만 시작하고 남은 분량을 조정한다.'],
        ])
        write_text(paragraphs[10], '202027028 김승민 — 14주차 활동지 2/2', 17)
        fill(tables[5], 0, 1, '과제 마감과 취업 준비가 겹쳐 할 일이 많게 느껴질 때')
        fill(tables[5], 1, 1, '잠시 산책하거나 음악을 들으며 생각을 정리한다.')
        fill(tables[5], 2, 1, '잠들기 전 10분 스트레칭 후 내일 할 일 3개만 적는다.')
        fill(tables[5], 3, 1, '진로 고민은 지도교수·취업지원센터, 개인 고민은 교내 학생상담센터')
        rows(tables[6], [
            [None, '읽기만 하는 복습 대신 자료를 덮고 핵심 개념을 설명하는 인출 연습'],
            [None, '월~금 21:00~21:25, 비행 원리·제어 전공 내용\n복습 10분 → 설명 10분 → 틀린 부분 확인 5분'],
            [None, '5회 중 4회 이상 실천하고, 주말에 핵심 질문 5개 중 4개 이상 설명한다.'],
            [None, '어떤 개념이 계속 헷갈렸으며, 예제 풀이와 설명 중 무엇이 더 도움이 되었는가?'],
        ])
        for table_index in [1, 2, 3]:
            for row in tables[table_index].findall(W + 'tr')[1:]:
                height = row.find('./' + W + 'trPr/' + W + 'trHeight')
                if height is not None:
                    height.set(W + 'val', '360' if table_index == 2 else '560')
    if week == 14:
        write_text(paragraphs[9], '', 1)
        prop(paragraphs[9], 'pageBreakBefore', '0')
    if week in (13, 14):
        for paragraph in paragraphs:
            if paragraph not in paragraphs[:3]:
                properties = paragraph.find(W + 'pPr')
                if properties is None:
                    properties = etree.SubElement(paragraph, W + 'pPr')
                spacing = properties.find(W + 'spacing')
                if spacing is None:
                    spacing = etree.SubElement(properties, W + 'spacing')
                spacing.attrib.update({W + 'before': '80', W + 'after': '80'})
        if week == 13:
            for table_index, minimum in [(3, 720), (4, 440), (5, 640), (6, 480)]:
                for row in tables[table_index].findall(W + 'tr'):
                    height = row.find('./' + W + 'trPr/' + W + 'trHeight')
                    if height is not None:
                        height.set(W + 'val', str(minimum))
        for table in tables:
            for paragraph in table.findall('.//' + W + 'p'):
                prop(paragraph, 'snapToGrid', '0')
                properties = paragraph.find(W + 'pPr')
                spacing = properties.find(W + 'spacing')
                if spacing is None:
                    spacing = etree.SubElement(properties, W + 'spacing')
                spacing.attrib.update({W + 'line': '240', W + 'lineRule': 'auto'})
    package['word/document.xml'] = etree.tostring(root, xml_declaration=True, encoding='UTF-8', standalone=True)
    core = etree.fromstring(package['docProps/core.xml'])
    title = core.find('{http://purl.org/dc/elements/1.1/}title')
    if title is None:
        title = etree.SubElement(core, '{http://purl.org/dc/elements/1.1/}title')
    title.text = '202027028 김승민'
    package['docProps/core.xml'] = etree.tostring(core, xml_declaration=True, encoding='UTF-8', standalone=True)
    final = BASE / f'202027028_김승민_{week}주차.docx'
    with ZipFile(final, 'w', ZIP_DEFLATED) as archive:
        for name, data in package.items():
            archive.writestr(name, data)
    changed = [name for name in package if package[name] != original[name]]
    assert set(changed).issubset({'word/document.xml', 'docProps/core.xml', 'word/_rels/document.xml.rels'})
    assert all(not ''.join(cell.itertext()).strip() for row in tables[6].findall(W + 'tr')[1:] for cell in row.findall(W + 'tc')[2:4]) if week == 12 else True
    audit.append({'week': week, 'source_sha256': sha256(source_path.read_bytes()).hexdigest(), 'output': str(final), 'changed_parts': changed})
    print(final)
(BASE / 'internal' / 'package_audit.json').write_text(json.dumps(audit, ensure_ascii=False, indent=2), encoding='utf-8')
