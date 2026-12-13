from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED
from lxml import etree

base = Path(__file__).resolve().parent.parent
sources = {12: '202027028_김승민_12주차_진단반영.docx', 13: '202027028_김승민_13주차.docx', 14: '202027028_김승민_14주차.docx'}
namespace = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
tag = '{' + namespace + '}'

def replace(paragraph, value):
    runs = paragraph.findall(tag + 'r')
    run = runs[0] if runs else etree.SubElement(paragraph, tag + 'r')
    for current in runs:
        for child in list(current):
            if child.tag != tag + 'rPr':
                current.remove(child)
    for index, line in enumerate(value.split('\n')):
        if index:
            etree.SubElement(run, tag + 'br')
        etree.SubElement(run, tag + 't').text = line

for week, filename in sources.items():
    with ZipFile(base / filename) as archive:
        parts = {name: archive.read(name) for name in archive.namelist()}
    root = etree.fromstring(parts['word/document.xml'])
    body = root.find(tag + 'body')
    title = f'{week}주차_202027028_김승민'
    for paragraph in list(root.iter(tag + 'p')):
        text = ''.join(paragraph.itertext())
        if text.startswith('202027028 김승민'):
            replace(paragraph, title)
        elif text.startswith(('[교수 확인 필요]', '9~12주 활동 자료', 'if-then 예:', '제출 안내', '도움이 필요하면', '※ 점수는')):
            paragraph.getparent().remove(paragraph)
        elif text.startswith('④ 직무능력진단'):
            replace(paragraph, '④ 직무능력진단')
        elif text.startswith('⑤ 4주 격차표 갱신'):
            replace(paragraph, '⑤ 4주 격차표 갱신')
        elif text.startswith('① 내가 해 본 영역 찾기'):
            replace(paragraph, '① 내가 해 본 영역 찾기')
        elif text.startswith('진단 결과:'):
            replace(paragraph, '진단 결과: 소형무인기비행체개발 [4수준] 동력계통 엔지니어 - 통과\n직업기초능력(A) 116점 / 직무수행능력(B) 415점 / (A+B)/2 = 265.5')
        elif '비교 예정' in text and '특강 기록' in text:
            replace(paragraph, '')
        elif '진로 탐구에서 선택한 관심 능력단위' in text:
            replace(paragraph, '소형 멀티콥터 개발')
        elif '학습 목표 기준으로 선택' in text:
            replace(paragraph, '디지털: 비행 데이터를 정리하고 해석하는 능력')
        elif text.startswith('④ 나의 스트레스 돌봄 계획'):
            replace(paragraph, '④ 나의 스트레스 돌봄 계획')
        elif '예시 기준, 수정 가능' in text:
            replace(paragraph, '기간')
        elif '(이름이 바뀜)' in text:
            replace(paragraph, text.replace('  (이름이 바뀜)', '').replace('(이름이 바뀜)', ''))
    parts['word/document.xml'] = etree.tostring(root, encoding='UTF-8', xml_declaration=True, standalone=True)
    core = etree.fromstring(parts['docProps/core.xml'])
    core.find('{http://purl.org/dc/elements/1.1/}title').text = title
    parts['docProps/core.xml'] = etree.tostring(core, encoding='UTF-8', xml_declaration=True, standalone=True)
    target = base / (title + '.docx')
    with ZipFile(target, 'w', ZIP_DEFLATED) as archive:
        for name, data in parts.items():
            archive.writestr(name, data)
    document_text = ''.join(root.itertext())
    for prohibited in ['미제공', '공란', '비워 둠', '교수 확인 필요', '확인 후', '비교 예정', '진단 후', '기준으로 선택']:
        assert prohibited not in document_text, (week, prohibited)
    print(target)
