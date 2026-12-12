# 한글 시험 파일

공개 샘플(Apache License 2.0)을 바탕으로 만든 시험용 파일입니다.

| 파일 | 원본 | 바꾼 점 |
|---|---|---|
| `hidden.hwp` | [neolord0/hwplib](https://github.com/neolord0/hwplib) `sample_hwp/basic/표.hwp` (db5269f) | 표 칸 "ABC" 흰 글씨, "DEF" 0.5pt 글씨, "GHI" 흰 글씨 + 진한 글자 음영(보이는 글자) |
| `hidden.hwpx` | [neolord0/hwpxlib](https://github.com/neolord0/hwpxlib) `testFile/tool/textextractor/Table.hwpx` (5c41a49) | "칠득이" 흰 글씨, "팔푼이" 0.5pt 글씨, "육손이" 흰 글씨 + 진한 칸 배경(보이는 글자) |
| `hidden-comment.hwp` | hwplib `sample_hwp/basic/숨은설명.hwp` | 그대로(숨은 설명 2개) |
| `distribution.hwp` | hwplib `sample_hwp/distribution.hwp` | 그대로(배포용 문서 → 안내 문구) |

# 수식 시험 파일

| 파일 | 만든 방법 |
|---|---|
| `math-paper.pdf` | `math-paper.typ`(아인슈타인 1905년 논문 「물체의 관성은 에너지에 달려 있는가」 영어 번역을 본뜬 글)을 Typst 0.15로 만든 PDF. 번호 붙은 식 8개(분수·제곱근·중괄호·적분과 합의 위아래 첨자), 문장 속 아래첨자(𝐸₀)와 작은 분수(½) |
