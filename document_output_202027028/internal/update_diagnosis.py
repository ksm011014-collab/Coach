from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED
from copy import deepcopy
from lxml import etree

base = Path(__file__).resolve().parent.parent
source = base / '202027028_김승민_12주차.docx'
target = base / '202027028_김승민_12주차_진단반영.docx'
namespace = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
tag = '{' + namespace + '}'
with ZipFile(source) as archive:
    parts = {name: archive.read(name) for name in archive.namelist()}
root = etree.fromstring(parts['word/document.xml'])
body = root.find(tag + 'body')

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

for paragraph in root.iter(tag + 'p'):
    text = ''.join(paragraph.itertext())
    if text.startswith('④ 직무능력진단'):
        replace(paragraph, '④ 직무능력진단  (영역별 결과 미제공: 점수 합·평균 공란)')
    elif text.startswith('⑤ 4주 격차표 갱신'):
        replace(paragraph, '⑤ 4주 격차표 갱신  (영역별 결과 미제공: 현재 수준·격차 공란)')
    elif '진단 전 관심 능력단위' in text:
        replace(paragraph, '소형 멀티콥터 개발\n(진로 탐구에서 선택한 관심 능력단위)')
    elif '진단 후 우선순위 조정' in text:
        replace(paragraph, '디지털: 비행 데이터를 정리하고 해석하는 능력\n(학습 목표 기준으로 선택)')

tables = body.findall(tag + 'tbl')
summary = deepcopy(body.findall(tag + 'p')[8])
replace(summary, '진단 결과: 소형무인기비행체개발 [4수준] 동력계통 엔지니어 — 통과\n직업기초능력(A) 116점 / 직무수행능력(B) 415점 / 화면 표시값 (A+B)/2 = 265.5\n영역별 세부 점수가 없어 총점을 임의로 배분하지 않고 해당 칸은 비워 둠.')
body.insert(body.index(tables[7]) + 1, summary)
for row in tables[6].findall(tag + 'tr')[1:]:
    for cell in row.findall(tag + 'tc')[2:4]:
        assert not ''.join(cell.itertext()).strip()
for row in tables[8].findall(tag + 'tr')[1:]:
    for column in [1, 3]:
        assert not ''.join(row.findall(tag + 'tc')[column].itertext()).strip()
parts['word/document.xml'] = etree.tostring(root, encoding='UTF-8', xml_declaration=True, standalone=True)
with ZipFile(target, 'w', ZIP_DEFLATED) as archive:
    for name, data in parts.items():
        archive.writestr(name, data)
print(target)
