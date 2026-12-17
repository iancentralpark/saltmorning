'use strict';

const { units } = require('./curriculum.json');

// The three columns are concept_check (recall), basic (guided use) and
// advanced (transfer). A grammatical topic alone doesn't determine the task:
// e.g. passive formation, passivizability and perfect passive need different work.
const STAGES = ['concept_check', 'basic', 'advanced'];
const FORMATS = {
  form: ['4지선다 객관식과 한 칸 빈칸', '단어 배열과 문장 전환', '오류 수정과 짧은 영작'],
  morphology: ['형태 분류와 한 칸 빈칸', '주어진 말의 형태 바꾸기와 문장 완성', '잘못된 형태 수정과 조건에 맞춘 다시 쓰기'],
  analysis: ['밑줄의 역할을 묻는 객관식과 단답형', '범위 표시와 문장 분석', '잘못된 분석 수정과 새 문장의 구조 설명'],
  contrast: ['두 쓰임을 구별하는 객관식과 괄호 안 고르기', '문맥 빈칸과 짝문장 비교', '오류 수정과 두 표현의 차이를 드러내는 다시 쓰기'],
  meaning: ['상황별 의미 선택과 핵심 표현 빈칸', '문맥 단서 찾기와 문장 완성', '상황을 바꾼 영작과 잘못된 해석 수정'],
  transform: ['바르게 바꾼 문장을 찾는 객관식과 핵심 형태 빈칸', '문장 전환과 단어 배열', '조건에 맞는 문장 전환과 전환 오류 수정'],
  error: ['바른 표현 고르기와 오류 위치 찾기', '틀린 곳 하나 고치기와 근거가 되는 말 찾기', '오류 수정과 잘못 적용한 규칙 설명'],
  review: ['핵심 개념을 회상하는 객관식과 한 칸 빈칸', '문장 분석과 문장 완성 또는 전환', '오류 수정과 새 문맥에서의 문장 재구성'],
  preview: ['표시된 표현 찾기와 같은 모양 짝짓기', '표시된 덩어리 옮겨 쓰기와 나란히 놓고 관찰하기', '닮은 부분 표시와 낯선 표현 수집']
};

// Keep each prompt about the decision the learner has to make in THIS stage.
// Keys are curriculum IDs, not positions in a generated exercise set.
const TASKS = {
  1: ['form',
    'I, you, he/she/it, we/they와 단수·복수 주어에 맞는 am/is/are를 고루 묻는다.',
    '긍정문을 부정문과 의문문으로 각각 바꾼다. not의 위치와 be동사·주어의 어순을 확인한다. Yes/No를 주고 짧은 대답도 완성시킨다.',
    '주어와 be동사의 일치, 의문문 어순, 짧은 대답의 인칭 전환을 점검한다. 긍정의 짧은 대답 끝에서는 be동사를 줄이지 않는다.'],
  2: ['form',
    '3인칭 단수 현재형의 -s, -es, -ies를 모두 다루고 play와 study처럼 y 앞의 모음·자음을 대조한다.',
    '주어를 바꾸어 현재형을 다시 쓰고 do/does로 부정문과 의문문을 만든다.',
    'does/does not 뒤에 동사원형 대신 3인칭 단수형을 또 쓴 오류와 주어에 맞지 않는 do/does를 구별한다.'],
  3: ['morphology',
    '규칙·불규칙 복수형과 인칭대명사의 주격·목적격·소유격을 각각 확인한다.',
    '수를 나타내는 말에 맞춰 복수형을 만들고, 지시 대상이 분명한 명사를 주어 자리·동사 뒤·명사 앞에서 대명사로 바꾼다.',
    '단수 주어를 복수로 바꿀 때 동사와 대명사도 맞춘다. 목적격과 명사 앞 소유격을 혼동한 오류를 넣는다.'],
  4: ['analysis',
    '명사·대명사·동사·형용사·부사·전치사·접속사·감탄사를 문맥 속 쓰임으로 분류한다.',
    '짧은 구의 경계를 묶고 그 안의 지정된 단어 하나의 품사를 밝힌다. 품사와 구 전체를 답하는 발문을 구분한다.',
    '어색하게 끊은 단어 덩어리를 고치고 같은 낱말이 두 문장에서 서로 다른 품사로 쓰인 근거를 찾는다. 문장성분 기호는 쓰지 않는다.'],
  5: ['analysis',
    '품사 이름 대신 문장성분 S·V·O·C·M을 고르게 한다. C는 be동사 뒤 주격 보어로 제한하고 문장 형식 이름이나 두 개의 목적어는 쓰지 않는다.',
    '주어·동사는 물론 목적어·보어·수식어의 범위를 덩어리째 표시한다. 같은 동사 뒤에서도 목적어(O)와 수식어(M)를 구별시킨다.',
    '주어를 설명하는 C와 동작의 대상인 O, 덧붙인 M을 혼동한 분석을 고친다. O·C·M 구별을 새 문장에서 다시 묻는다.'],
  6: ['contrast',
    '형용사는 명사를 수식하거나 문장에서 보어로 쓰인다. 명사 앞과 be동사 뒤의 두 쓰임을 구별한다.',
    '형용사와 부사를 선택하고 부사의 수식 대상이 동사·형용사·다른 부사·문장 전체 중 무엇인지 찾는다.',
    '형용사와 부사의 자리를 바로잡고 형용사 또는 부사 하나를 넣어 완성하는 짧은 기본 문장을 쓴다. 품사를 바꿔 문장을 다시 쓰는 전환은 내지 않는다.'],
  7: ['analysis',
    '1형식(SV)과 2형식(SVC)을 구별하고 주격 보어가 주어를 어떻게 설명하는지 확인한다.',
    'be동사 뒤 명사·형용사 보어와 감각동사 look/sound/taste/feel 뒤 형용사 보어를 찾아 주어와 연결한다.',
    '1형식의 수식어와 2형식의 보어를 혼동한 분석을 바로잡고 감각동사 뒤에서 주어의 상태를 나타내는 형용사가 필요한 근거를 밝힌다.'],
  8: ['review',
    'be동사와 일반동사, 명사의 수와 대명사의 격, 품사와 문장성분 등 서로 혼동하기 쉬운 개념을 진단한다.',
    '동사의 부정·의문 전환, 명사·대명사의 형태, 구의 경계, S·V·O·C·M, 수식 대상과 주격 보어를 해당 목표에 맞게 확인한다. 모든 문장은 현재시제로만 쓴다.',
    '일치·어순·격·수식 관계·1형식과 2형식 중 어디서 혼동했는지 드러나는 오류를 낸다. 문장 자체와 성분 분석의 오류를 구분한다.'],

  9: ['form', 'was/were와 규칙·불규칙 과거형을 구분한다.', '시간 표현을 바꾸어 현재 문장을 과거 문장으로 쓴다.', 'be동사의 과거형과 일반동사의 과거 부정·의문문에서 did 뒤 원형을 대조한다.'],
  10: ['morphology', '원형·과거형·과거분사형 중 지정한 칸을 채운다.', '3단 변화와 단순과거 문장을 연결한다. p.p.는 형태로만 묻는다.', '어형표에서 과거형과 p.p.를 뒤바꾼 오류를 고치고 과거 사실을 쓴다. 완료·수동 구문은 쓰지 않는다.'],
  11: ['contrast', 'be + V-ing와 단순시제의 형태를 가른다.', '현재·과거의 특정 순간과 평소 습관을 비교한다.', '상태와 진행 중인 동작을 구별한다. 상태동사는 진행형이 어색한 뜻으로 한정한다.'],
  12: ['meaning', 'will·be going to·현재진행형의 대표 미래 의미를 연결한다.', '즉석 결정·사전 계획·확정 일정의 단서를 제시한다.', '자연스러운 표현이 여럿이면 쓸 미래 표현을 지정하고 발화 의도를 해석시킨다.'],
  13: ['meaning', 'can/could/may/might의 어순과 뜻을 묻는다.', '능력·허가·가능성·추측을 구분할 상황을 준다.', '의미가 겹치면 조동사를 지정하고 동사원형과 문맥상 의미를 확인한다.'],
  14: ['contrast', '의무·충고·선호·금지에 해당하는 표현을 구분한다.', 'must not과 do not have to를 금지와 불필요의 상황에 대입한다.', 'had better, would rather, ought to의 뒤 형태와 부정 의미를 점검한다.'],
  15: ['morphology', '가산·불가산의 뜻이 분명한 명사만 분류한다.', '단수·복수와 many/much 등 기본 수량 표현을 연결한다.', '불가산 명사에 붙인 복수 표지를 고치고 단위 표현으로 수량을 나타낸다.'],
  16: ['review', '기본 문장에 시제·조동사·명사의 수를 연결한다.', '시간이나 주어를 바꿔 필요한 동사 형태를 진단한다.', '시제 선택과 동사 형태의 오류를 구분하고 수량 표현을 새 문맥에 적용한다.'],

  17: ['contrast', '첫소리로 a/an을 가르고 무관사는 별도 기호를 정해 둔다.', '첫 언급·재언급과 특정성의 단서를 제공한다.', '일반적 의미와 특정한 대상을 대조해 관사 유무를 설명한다.'],
  18: ['form', 'There 뒤의 동사를 뒤따르는 명사의 수에 맞춘다.', '장소 표현은 통째로 주고 There is/are 문장을 만든다.', '수량을 바꾸어 명사와 be동사를 맞추되 전치사 선택은 묻지 않는다.'],
  19: ['contrast', '지시대명사의 거리·수와 some/any 계열의 뜻을 구분한다.', '재귀대명사의 지시 대상과 소유대명사가 대신하는 말을 찾는다.', '명사 앞 소유격과 단독 소유대명사, 목적격과 재귀대명사를 대조한다.'],
  20: ['error', '어미 -ly만으로 품사를 판단한 오류를 찾는다.', '꾸밈을 받는 말을 근거로 형용사와 부사의 위치를 바로잡는다.', 'hard/hardly처럼 형태에 따라 뜻이 달라지는 쌍에 의도한 의미를 제시한다.'],
  21: ['transform', '빈도부사의 기본 위치와 How/What 뒤 형태를 구분한다.', 'be동사·일반동사와 빈도부사를 배열하고 평서문을 감탄문으로 바꾼다.', '정도부사의 수식 대상과 감탄문 명사구의 수·관사를 점검한다.'],
  22: ['transform', '의문사와 부가의문문의 동사·극성을 확인한다.', '답이 되는 부분을 주고 직접의문문을 만들거나 명령문을 배열한다.', '주어를 묻는 질문의 어순과 부가의문문의 동사·대명사를 고친다.'],
  23: ['morphology', '원급·비교급·최상급과 불규칙 형태를 가른다.', 'as…as, than과 비교 범위에 맞춰 형태를 쓴다.', '비교 대상이 대응하지 않는 문장과 비교 표지가 겹친 문장을 고친다.'],
  24: ['review', '수·관사·대명사와 수식어의 결합을 회상한다.', '명사구를 완성하고 의문문과 비교문의 구조를 점검한다.', '비교 대상이나 질문 대상이 바뀌어도 수와 수식 관계를 유지시킨다.'],

  25: ['analysis', '주어와 동사를 기준으로 구와 절을 가른다.', 'and/but/or/so 양쪽의 연결 범위와 기능을 표시한다.', '병렬이 깨진 연결을 고치고 단어·구·절 중 무엇이 연결되는지 밝힌다.'],
  26: ['analysis', '장소·시간·방향을 나타내는 전치사를 구분한다.', '전치사와 뒤 명사구를 묶어 수식 대상을 찾는다.', '전치사구의 경계를 고치고 시간·위치·이동 관계를 설명한다.'],
  27: ['transform', 'to부정사가 차지하는 주어·목적어·보어 자리를 찾는다.', 'to부정사 주어를 It is…to V 구문으로 바꾼다.', '명사적 용법에 한해 가주어와 진주어의 위치를 복원한다.'],
  28: ['analysis', '명사 역할의 V-ing와 진행형을 구분한다.', '동명사구 전체를 묶어 주어·목적어·보어를 판별한다.', '동명사구 하나가 주어일 때 구 안의 복수명사에 동사를 잘못 맞춘 이유를 밝힌다.'],
  29: ['error', '전치사 뒤에 올 수 있는 명사와 동명사를 구별한다.', '전치사 뒤의 동사원형을 V-ing로 고친다.', '주어진 전치사와 동명사의 결합을 근거로 설명한다. 전치사 to의 특수 예는 제외한다.'],
  30: ['preview', '수동태·완료·관계사·가정법이 등장하는 예문에서 표시된 모양에 눈을 익힌다.', '뜻이 제공된 예문에서 이미 아는 낱말과 처음 보는 덩어리를 비교한다.', '표시된 표현을 모아 앞으로 배울 내용의 관찰 기록을 만든다.'],
  31: ['analysis', '목적어의 상태나 신분을 설명하는 목적격 보어를 찾는다.', 'SVOO의 두 목적어와 SVOC의 목적어·보어 관계를 구분한다.', '명사·형용사 보어만 써서 O와 C의 관계를 짧은 be동사 문장으로 확인한다.'],
  32: ['review', '기본 문형·시제·조동사·명사구를 골고루 확인한다.', '구와 절, 준동사의 명사 역할과 목적격 보어를 구별한다.', '기본 문장 속 형태 오류와 구조 분석 오류를 가르고 보충할 기능을 짚는다.'],

  33: ['transform', '간접목적어·직접목적어와 수여동사를 짝짓는다.', '4형식을 3형식으로 바꾸며 give/send, buy, ask의 대표 to/for/of 결합을 구분한다.', '전환 가능 여부와 동사별 전치사 오류를 점검한다.'],
  34: ['analysis', 'want/ask/tell/allow/expect 뒤 O와 to V를 찾는다.', '목적어와 to부정사구를 나누고 행동의 주체를 밝힌다.', '목적어가 to V의 동작을 한다는 관계를 복원한다.'],
  35: ['contrast', 'make/let/have와 get 뒤 보어 형태를 대조한다.', '지각한 동작의 전체와 진행 장면을 대조한다.', '사역과 지각을 구분하고 지각동사는 의도한 장면을 주어 원형과 V-ing를 구별한다.'],
  36: ['contrast', 'help 뒤 원형과 to V 모두 가능한 점을 확인한다.', 'get + O + to V와 have/get + O + p.p.의 동작 주체를 대조한다.', '대상이 직접 하는 일인지 다른 사람이 해 주는 일인지 명시한다.'],
  37: ['transform', '능동문의 목적어와 수동문의 주어, be + p.p.를 대응시킨다.', '단순시제의 타동사 문장을 능동·수동으로 바꾸고 by 행위자를 배열한다.', '원문의 시제, 새 주어의 수와 대명사의 격을 유지하고 목적어 없는 문장은 전환하지 않는다.'],
  38: ['transform', '시제·조동사별 수동태의 be 형태를 가른다.', '진행·미래·조동사가 있는 능동문을 각각 수동문으로 전환한다.', '원문 시점을 유지하면서 빠진 being이나 잘못된 조동사 뒤 형태를 고친다.'],
  39: ['error', '자동사와 타동사의 목적어 유무를 묻는다.', 'lie/lay, rise/raise의 뜻과 목적어를 근거로 어형을 바로잡는다.', '목적어가 없는 문장을 수동태로 잘못 만든 이유를 밝힌다.'],
  40: ['review', '주격·목적격 보어와 두 목적어를 구분한다.', '수여동사의 어순과 수동 전환 가능성을 확인한다.', '문형을 바꾼 뒤 남는 목적어·보어·전치사와 시제 오류를 찾아낸다.'],

  41: ['meaning', 'have/has + p.p.의 형태와 경험·계속을 연결한다.', '경험의 범위와 since/for가 가리키는 시작점·기간을 확인한다.', '지금까지 이어지는 상태와 과거 경험을 구체적인 시간 단서로 나눈다.'],
  42: ['meaning', '완료와 현재 남은 결과의 의미를 가른다.', 'just/already/yet과 상황 단서를 함께 준다.', '경험·계속과 대조하되 완료와 결과 해석이 모두 자연스러운 사례는 피한다.'],
  43: ['contrast', '끝난 과거 시점과 현재까지의 기간을 구분한다.', '같은 사건에 시간 단서만 바꾸어 현재완료와 과거를 고른다.', '명확한 과거 시점과 충돌하는 현재완료를 고치고 시제 선택의 근거를 찾는다.'],
  44: ['analysis', '과거 기준 시점과 그보다 앞선 사건을 찾는다.', '두 사건의 순서를 표시하고 had + p.p.가 가리키는 사건을 밝힌다.', '문장에 제시된 순서와 실제 발생 순서가 다른 예에서 시간 관계를 복원한다.'],
  45: ['contrast', '과거의 지속 상태와 반복 동작을 구분한다.', 'used to와 would의 가능 범위를 두 상황에 대입한다.', '둘 다 가능한 반복 동작을 오답 처리하지 말고 과거 상태와의 차이를 설명한다.'],
  46: ['transform', '의문사와 whether/if의 필요 여부를 가른다.', '직접의문문을 평서문 어순의 간접의문문으로 바꾼다.', '의문사가 주어인지 확인하고 불필요한 do/does/did와 도치 어순을 바로잡는다.'],
  47: ['contrast', 'will be V-ing와 will have p.p.를 구별한다.', '미래 기준 시점의 진행과 그때까지의 완료를 비교한다.', '시점과 기한을 바꾸어 미래진행과 미래완료의 뜻을 드러낸다.'],
  48: ['review', '동사 변화와 시간 표현의 연결을 회상한다.', '기준 시점을 찾고 완료시제와 간접의문문 어순을 확인한다.', '시간 관계를 바꾸어 다시 쓰거나 직접의문문의 어순을 잘못 유지한 문장을 고친다.'],

  49: ['analysis', 'to부정사가 뒤에서 꾸미는 명사를 찾는다.', '수식 구간을 묶고 명사가 to V의 행위자인지 대상인지 밝힌다.', '명사적 용법으로 잘못 본 사례를 고치고 수식 관계를 복원한다.'],
  50: ['contrast', '목적·감정의 원인·결과를 문맥으로 가른다.', 'too/enough의 위치와 so/such 뒤 명사 유무를 대조한다.', '같은 의미가 유지되도록 형용사와 명사구에 맞춰 구조를 바꾼다.'],
  51: ['morphology', 'enjoy/finish와 want/decide 뒤 목적어 형태를 분류한다.', '주어진 동사를 목적어 자리에서 V-ing나 to V로 바꾼다.', '두 형태가 모두 가능한 동사는 피하고 앞 동사가 요구하는 형태로 고친다.'],
  52: ['contrast', 'remember/forget 뒤 행동의 선후를 가른다.', 'try의 시도와 시험 삼아 해 보는 상황을 비교한다.', 'stop -ing의 중단과 stop to V의 목적을 대조한다. 후자를 목적어로 설명하지 않는다.'],
  53: ['analysis', 'V-ing가 명사 역할인지 분사인지 구분한다.', '동명사구의 성분과 현재분사의 수식 대상·보어 역할을 밝힌다.', '겉모양이 같은 V-ing를 문장 내 기능으로 다시 분류한다.'],
  54: ['contrast', '수식받는 명사와 동작의 능동·수동 관계를 가른다.', '같은 동사의 현재분사와 과거분사를 명사에 맞춰 대조한다.', '수식 대상의 역할을 바꾸어 분사 형태를 고치고 관계를 설명한다.'],
  55: ['error', '감정을 일으키는 대상과 느끼는 주체를 찾는다.', '흥미·놀람 등의 원인과 경험자를 보고 -ing/-ed를 바로잡는다.', '사람도 감정을 일으킬 수 있는 문맥을 넣어 사람·사물만으로 판단한 오류를 고친다.'],
  56: ['analysis', 'to V의 행위 주체와 for/of 뒤 목적격을 확인한다.', '행동의 난도와 사람의 성품 중 형용사가 평가하는 대상을 찾는다.', '형용사의 판단 대상을 근거로 의미상 주어의 전치사를 설명한다.'],
  57: ['review', '준동사의 형태와 명사·형용사·부사 기능을 구별한다.', '동사의 목적어, 수식 대상과 의미상 주어를 분석한다.', '동작의 주체나 의미가 달라질 때 알맞은 준동사로 다시 쓴다.'],

  58: ['error', '비교급 강조어와 최상급의 범위를 확인한다.', '생략되거나 대용된 비교 대상을 복원한다.', '비교 대상 불일치와 잘못된 강조어를 고치고 근거를 밝힌다.'],
  59: ['transform', '배수 표현과 the 비교급 구문의 짝을 찾는다.', '수치를 주어 배수 구문을 만들고 두 변화를 the 비교급 구문으로 잇는다.', '기준 대상과 증감 방향이 유지되도록 다시 쓴다.'],
  60: ['analysis', '시간·이유·조건·양보·목적·결과를 나타내는 접속사를 가른다.', '부사절의 경계와 주절을 나눈다.', '절의 순서를 바꾸어도 유지되는 논리 관계를 설명한다.'],
  61: ['contrast', '일반적 사실과 실현 가능한 미래 조건을 가른다.', '시간·조건 부사절과 주절의 시제를 대조한다.', '미래 의미의 부사절에 불필요한 will을 고치고 현실 조건문으로 다시 쓴다.'],
  62: ['contrast', '접속사 뒤 절과 전치사 뒤 명사구를 구분한다.', 'because/because of, although/despite 뒤의 구조를 비교한다.', '이유·양보 의미가 유지되도록 절과 명사구를 바꿔 쓴다.'],
  63: ['analysis', '명사절 that의 시작과 끝을 찾는다.', 'that절 전체가 주어·목적어·보어·동격 중 어느 역할인지 밝힌다.', '절 안의 성분과 절 전체의 역할을 혼동한 분석을 바로잡는다.'],
  64: ['analysis', '선행사와 관계절 속 주격·목적격·소유격을 대응시킨다.', '관계절 경계를 묶고 절 안에서 선행사가 차지할 자리를 복원한다.', '목적격 생략 여부와 불필요한 중복 대명사의 근거를 설명한다.'],
  65: ['error', '관계대명사 that 사용 가능 여부를 묻는다.', '전치사 바로 뒤와 계속적 용법의 쉼표 뒤에서 that을 고친다.', '다른 관계대명사도 가능한 문장에서 that만 맞다고 단정한 오류를 짚는다.'],
  66: ['review', '기초 형태와 문형·시제·준동사·절의 기능을 연결한다.', '비교 대상과 절 경계처럼 문장 구조를 바꾸는 단서를 찾는다.', '복합 문장에서도 근거가 되는 구조를 복원하고 약점별 재학습 단서를 남긴다.'],

  67: ['analysis', '선행사를 포함한 what의 뜻을 확인한다.', 'what절의 문장성분과 what 자체의 절 내 자리를 나눈다.', 'the thing(s) that으로 풀어 불필요한 선행사가 있는지 설명한다.'],
  68: ['contrast', 'that절의 완전성과 what의 절 안 역할을 확인한다.', '관계대명사 what과 의문사 what은 주절의 뜻과 질문 여부로 가른다.', '빈자리만 보고 두 what을 구별한 오류를 고치고 의미가 분명하게 다시 쓴다.'],
  69: ['transform', '선행사의 장소·시간·이유와 관계부사를 연결한다.', '원래의 전치사를 복원해 where/when 등을 전치사 + which로 바꾼다.', '관계절에 필요한 성분을 복원하고 the way와 how의 중복을 고친다.'],
  70: ['contrast', '필수 한정과 부가 설명을 구분한다.', '쉼표 유무가 가리키는 대상 범위에 어떤 차이를 만드는지 비교한다.', '의도한 지시 범위에 맞춰 쉼표와 관계대명사를 고친다.'],
  71: ['analysis', '복합관계사의 명사절·부사절 용법을 가른다.', 'whoever/whatever/whichever와 wherever/whenever가 이끄는 절의 범위를 묶는다.', '주절에 필요한 성분인지 양보·장소·시간을 더하는지 설명한다.'],
  72: ['error', '상관접속사의 짝과 병렬 단위를 찾는다.', '양쪽 표현의 형태와 주어·동사의 수일치를 바로잡는다.', 'both…and와 either…or의 일치 기준을 구별한다. 문두 도치는 제외한다.'],
  73: ['analysis', '생략·동격·삽입을 구분한다.', '동격어의 범위를 표시하거나 삽입어를 제외한 주절을 찾는다.', '반복되어 생략된 말을 복원하고 수식과 동격을 구별한다.'],
  74: ['review', '명사절·관계절·부사절의 기능을 대조한다.', '주절과 종속절의 경계·빈자리·병렬 단위를 찾는다.', '생략된 요소를 복원하거나 복합 문장을 나누고 다시 잇는다.'],

  75: ['contrast', 'have been 뒤 V-ing와 p.p.를 구별한다.', '지속된 동작과 동작을 받은 대상의 상태를 대조한다.', '주어의 역할과 시간 단서를 바꿔 완료진행과 완료수동태를 다시 쓴다.'],
  76: ['meaning', '조동사 + have p.p.의 추측·후회·비판 의미를 가른다.', '과거 사실 여부와 확신의 정도를 보여 주는 단서를 찾는다.', '뜻이 겹치는 조동사는 지정하고 화자의 판단을 드러내게 한다.'],
  77: ['error', '요구·제안의 that절에서 should 유무와 동사원형을 확인한다.', '당위의 뜻이 분명한 예에서 지정한 원형 구문으로 고친다.', 'insist가 사실을 주장하는 경우와 요구하는 경우를 구분한다.'],
  78: ['transform', '두 목적어 중 수동태의 주어가 될 수 있는 말을 찾는다.', '주어가 될 대상을 지정하고 남은 목적어와 전치사의 위치를 정한다.', '동사마다 허용하는 수동 구조가 다름을 반영해 부자연스러운 전환을 고친다.'],
  79: ['transform', '목적어가 수동문의 주어로 바뀐 뒤 남는 보어를 찾는다.', 'make/see/hear + O + 원형의 수동 전환에서 to를 회복한다.', '원형 보어와 V-ing 보어를 구분해 to를 잘못 더하거나 빠뜨린 사례를 고친다.'],
  80: ['transform', '구동사의 전치사·부사와 수동 가능 여부를 확인한다.', '구동사를 유지해 수동문을 만들고 have/get + O + p.p.를 배열한다.', '사역과 예기치 않은 경험을 문맥으로 구분하고 빠진 구동사 요소를 복원한다.'],
  81: ['error', '전치사와 접속부사의 연결 단위를 가른다.', 'however/therefore/moreover와 앞뒤 논리 관계를 대조한다.', '독립절을 쉼표 하나로 이은 오류를 지정한 문장부호로 바로잡는다.'],
  82: ['review', '기초 개념과 심화 구조에서 공통으로 필요한 판단을 진단한다.', '시점·태·주어의 역할과 절 연결을 함께 살핀다.', '낯선 문맥의 오류를 해당 성취 기준 하나로 설명하고 보충할 기초 기능을 짚는다.'],

  83: ['transform', '부사절과 주절의 주어가 같은지 확인한다.', '능동의 부사절을 분사구문으로 줄이거나 접속사를 지정해 복원한다.', '생략된 주어가 맞지 않는 분사구문을 원래 절로 고친다.'],
  84: ['transform', '능동·수동과 주절보다 앞선 동작을 구분한다.', '태와 사건 순서에 맞게 p.p. 또는 Having p.p. 형태로 바꾼다.', '부사절로 복원해 잘못된 태나 완료 관계를 고친다.'],
  85: ['analysis', '독립분사구문의 의미상 주어를 찾는다.', 'with + O + 분사에서 목적어와 분사의 능동·수동 관계를 표시한다.', '주절의 주어와 분사의 주체를 같다고 본 분석을 고친다.'],
  86: ['contrast', '동명사의 행위 주체와 주절 주어를 구별한다.', '소유격·목적격의 문체 차이와 to부정사의 의미상 주어를 비교한다.', '격이나 문체를 지정해 다시 쓴다. 자연스러운 다른 격을 무조건 오류로 보지 않는다.'],
  87: ['analysis', '준동사의 완료·수동 형태를 가른다.', '주절과 준동사 사이의 시간 관계와 행위 주체를 밝힌다.', 'to have p.p.와 being p.p. 등을 시점·태의 두 기준으로 분석한다.'],
  88: ['error', '전치사 to와 부정사 표지 to를 구별한다.', 'to 뒤 명사 대입이 가능한지 확인하고 동명사·동사원형을 고친다.', 'be used to -ing와 used to V 등에서 뜻과 뒤따르는 형태를 연결한다.'],
  89: ['analysis', '대명사가 가리키는 선행 표현을 찾는다.', '동일한 대상과 같은 종류의 다른 대상을 구별하고 it/one/ones 등의 대용 범위를 표시한다.', '재귀·상호 관계나 that/those의 지시 대상을 잘못 짚은 분석을 고친다.'],
  90: ['contrast', '가산성·수와 결합할 수 있는 한정사를 구분한다.', 'few/a few, little/a little의 의미와 other/others 뒤 명사 유무를 대조한다.', '수량·대용 오류를 고치고 범주가 뚜렷한 형용사로 자연스러운 명사구를 다시 쓴다.'],
  91: ['review', '분사·준동사의 기능과 대명사의 지시 대상을 확인한다.', '복합 문장에서 수식 범위·의미상 주어·비교 대상을 찾는다.', '시간과 태, 대명사 지시 관계를 보존해 문장을 다시 쓴다.'],

  92: ['contrast', '일반적 사실·현실 가능성·현재 사실과 다른 가정을 가른다.', '조건절 시제와 주절 조동사를 문맥에 따라 대조한다.', '실현 가능성에 대한 전제를 바꾸어 현실 조건문과 가정법 과거를 다시 쓴다.'],
  93: ['transform', '과거의 가정과 결과 시점을 각각 찾는다.', '과거 사실을 반대로 가정하며 과거 결과와 현재 결과를 구분한다.', '시간 단서를 근거로 가정법 과거완료와 혼합 가정법을 바꿔 쓴다.'],
  94: ['meaning', 'wish/as if의 사실 관계와 가정 시점을 확인한다.', 'without/but for가 대신하는 조건과 결과의 관계를 밝힌다.', '현재 바람·과거 유감을 구별하고 as if의 사실성 단서를 제시한다.'],
  95: ['transform', '평서·의문·명령에 맞는 보고 구조를 찾는다.', '발화자·청자·보고 시점을 명시해 직접화법을 간접화법으로 전환한다.', '인칭·시간 표현과 의문문 어순을 고친다. 시제 이동을 강제할 수 없는 사례는 피한다.'],
  96: ['error', '긴 주어에서 동사의 수를 결정하는 말을 찾는다.', '관계절·수식어를 구분하고 주절 동사의 수를 고친다.', '수량어와 상관접속사의 일치 기준을 적용해 가까운 명사에 잘못 맞춘 동사를 고친다.'],
  97: ['transform', '강조 구문과 가주어 구문을 구별한다.', '지정된 성분을 It is/was…that으로 강조하고 원래 문장을 복원한다.', '강조 대상을 바꿔 누락·중복된 성분을 점검한다.'],
  98: ['transform', '부정어·장소 부사구·if 생략에 따른 도치 유형을 가른다.', '도치 문장을 정상 어순으로 돌리고 필요한 조동사를 배열한다.', '주어의 종류와 도치 조건에 맞춰 부분 도치와 전체 도치의 오류를 고친다.'],
  99: ['meaning', 'not all/not every와 none/neither의 부정 범위를 가른다.', '전체 수와 해당하는 수를 주고 부분·전체 부정의 뜻을 비교한다.', '부정대명사와 부정 범위를 바르게 써서 실제 수량과 어긋난 해석을 바로잡는다.'],
  100: ['review', '기본 형태부터 복합 구문까지 영역별 핵심 판단을 진단한다.', '낯선 문장에서 주절·수식 범위·시점·태 등 해당 목표의 근거를 찾는다.', '새 문맥의 오류를 수정하거나 의미를 보존해 다시 쓰고, 틀린 경우 처음 확인할 단서를 짚는다.']
};

function numberOf(unit) {
  return Number(unit && (unit.number || unit.code));
}

// Extra instructions that make a unit's level and scope unambiguous. They are
// part of the unit context, so every model call (drafting, rewriting, solving)
// sees them and changing one makes the saved manuscript stale.
const GUARDS = {
  4: '4강은 8품사와 단어 덩어리 개념을 함께 다룬다. STEP 03(basic)과 STEP 04(advanced)를 합쳐 단어 덩어리([the big dog], [in the park]처럼 경계 나누기·덩어리 찾기) 문항을 최소 4문항 필수 포함하라. 발문에 "다음 문장의 밑줄 친..."이라 쓰면 반드시 완전한 영어 문장을 제시하고(단어 나열 금지), 같은 품사만 두 번 묻는 무의미한 문항은 만들지 마라.',
  5: '5강은 문장성분 S·V·O·C·M의 뜻과 구별만 다룬다. 문장 형식 이름(몇 형식)과 SVO 같은 형식 기호, 목적어가 둘 이상 오는 문형은 설명·표·예문·문제 어디에도 쓰지 마라. 이를 다루지 않는다는 문구도 학생용 글에 쓰지 마라. 목적어(O)는 동사 뒤 동작의 대상, 보어(C)는 be동사 뒤에서 주어를 설명하는 말, 수식어(M)는 덧붙이는 말이다. 특히 O와 C와 M을 구별시키는 문항을 고루 넣어라. 수능 맛보기도 수 일치가 아니라 지문 속 밑줄 친 어구의 문장성분(S/V/O/C/M) 판별 또는 O/C/M 구별 문제로 낸다. 분석 오류를 고치는 문항은 문장 아래 분석 줄(예: We(S) – eat(V) – lunch(O) – at noon(C))을 주고 “분석 줄 전체를 바르게 고쳐 쓰시오”로 묻고, 정답에는 고친 분석 줄 전체를 적어라. 선택 괄호는 [ A / B / C ] 하나의 대괄호로만 묶는다. 이유를 말하게 하는 서술형은 내지 마라(정답이 하나로 정해지는 성분 분석·고쳐 쓰기만).',
  6: '초등 5학년 입문 수준이다. 형용사·부사의 자리와 형태를 구별하고 기본 문장을 완성하는 문제만 낸다. 품사를 바꿔 문장을 다시 쓰는 전환·바꿔 쓰기(예: Our neighbor is friendly.를 We have a friendly neighbor.로, She is a quick learner.를 She learns quickly.로)는 만들지 마라. 영작은 4~7단어의 짧은 문장에 형용사나 부사 하나를 넣는 정도로 제한한다. STEP 01의 두 번째 표("형용사에서 부사 만들기")는 기본(-ly) 행을 중복하지 말고 [기본(-ly) / 자음+y(-ily) / 형태가 같은 말(fast, early, late) / 불규칙(good→well)] 4가지 규칙을 각각 한 행씩 골고루 넣어라.',
  7: '유형을 고루 쓴다. 문장 형식 쓰기, 주격 보어 찾기, look 영작처럼 같은 모양의 문항이 STEP 03과 STEP 04에 되풀이되면 안 된다. 오류 수정, be동사 1형식(He is here.)과 2형식(He is tall.) 대조, 감각동사 look·sound·taste·feel 네 개만 골고루 사용하라(smell·seem·become 등 다른 동사는 쓰지 마라). 같은 type은 한 관문에서 되도록 2개, 최대 3개까지만 쓰고, 앞 관문에서 쓴 type은 뒤 관문에서 반복하지 마라. 수능 맛보기는 수 일치(looks/look)가 아니라 감각동사 뒤 형용사 보어 vs 부사(bright/brightly, good/well, happy/happily 등)와 1·2형식 보어 구별을 핵심으로 출제하라.',
  8: '1~7강 현재시제 범위 안에서만 출제한다. 과거시제(was, were, did, gave, went 등 모든 과거형과 yesterday, ago)와 3·4·5형식, 목적어가 둘 이상 오는 문형은 문항·지문·보기 어디에도 쓰지 마라. 이를 다루지 않는다는 문구도 쓰지 마라. 모든 문항과 수능 맛보기에 실제로 평가하는 강 번호 source_unit(1~7 정수)을 넣어라.'
};

const PRESENT_ONLY = '이유·차이를 말로 서술하게 하는 문항은 내지 마라(이유는 explanation에 적고, 정답은 하나로 정해지게 한다). 모든 영어 문장(예문·문항·수능 지문 포함)은 현재시제로만 쓴다. was·were·did·과거형 동사, yesterday, last week/Sunday, ago, 과거 이야기체 지문은 쓰지 마라.';

function unitGuard(unit) {
  const n = numberOf(unit);
  const guard = GUARDS[n] || '';
  return n >= 1 && n <= 8 ? (guard ? guard + ' ' : '') + PRESENT_ONLY : guard;
}

const PAST = /\b(?:was|were|did|had|went|came|saw|took|made|ate|wrote|bought|sent|told|gave|said|got|found|knew|met|ran|sat|stood|felt|heard|thought|brought|taught|began|drank|spoke|swam|flew|drew|won)\b|\byesterday\b|\blast\s+(?:night|week|year|month|summer|winter|weekend)\b|\b\d+\s+(?:days?|weeks?|months?|years?|hours?)\s+ago\b|\b(?:a|an|two|three|few)\s+(?:days?|weeks?|months?|years?|hours?)\s+ago\b/i;
const DITRANSITIVE = /\b(?:give|gives|send|sends|show|shows|teach|teaches|buy|buys|tell|tells|bring|brings|lend|lends|cook|cooks|make|makes)\s+(?:me|you|him|her|us|them)\s+(?:a|an|the|some|any|my|your|his|her|our|their|\d+)\b/i;
const FORM_NAMES_EARLY = /[1-5]\s*형식|(?<![A-Za-z])SV(?:C|O|OO|OC)?(?![A-Za-z])/;
const FORM_NAMES_LATE = /[3-5]\s*형식|(?<![A-Za-z])SV(?:O|OO|OC)(?![A-Za-z])/;
const OBJECT_TERMS = /수여동사|간접\s*목적어|직접\s*목적어|두\s*(?:개의\s*)?목적어/;
const PARAPHRASE = /바꿔\s*쓰|바꾸어\s*쓰|같은\s*뜻|품사를?\s*바꿔|paraphrase/i;

// Volume 1 precedes the past tense (9강) and the 3rd to 5th sentence patterns
// (31~33강). Report the first thing a learner could not have seen yet.
function scopeFaults(unit, texts) {
  const n = numberOf(unit);
  if (!(n >= 1 && n <= 8)) return [];
  const blob = [].concat(texts).filter((t) => t != null).map(String).join('\n');
  const hits = [];
  const test = (re, why) => { const m = blob.match(re); if (m) hits.push(why + ': ' + m[0].trim()); };
  test(PAST, '아직 배우지 않은 과거시제 표현');
  test(DITRANSITIVE, '아직 배우지 않은 4·5형식 문장');
  test(OBJECT_TERMS, '아직 배우지 않은 수여동사·목적어 용어');
  test(n <= 6 ? FORM_NAMES_EARLY : FORM_NAMES_LATE, '아직 배우지 않은 문장 형식 용어');
  if (n === 6) test(PARAPHRASE, '6강에서 금지한 문장 전환·바꿔 쓰기');
  return hits;
}

function chapterFocus(unit) {
  if (unit && unit.preview) return 'preview';
  if (unit && unit.kind === 'review') return 'review';
  const task = TASKS[numberOf(unit)];
  if (task) return task[0];
  const title = String((unit && unit.title) || '');
  if (/오류|틀린|어법/.test(title)) return 'error';
  if (/변환|전환|수동|간접의문|도치/.test(title)) return 'transform';
  if (/구별|대조|vs/i.test(title)) return 'contrast';
  return 'form';
}

function formatPlan(unit, bucket) {
  const focus = chapterFocus(unit);
  const task = TASKS[numberOf(unit)];
  const stage = Math.max(0, STAGES.indexOf(bucket));
  const goal = task && task[0] === focus ? task[stage + 1] : '';
  const formats = FORMATS[focus][stage];
  if (focus === 'preview') {
    return `미리보기는 평가하지 않는 관찰 활동이다. 활동 유형: ${formats}. ${goal} 정의·규칙·정오 판단·채점·영작·오류 수정·수능 문항은 넣지 마라. answer에는 관찰 예시만 적는다.`;
  }
  return [
    `${stage + 1}차 관문: ${formats} 유형을 함께 쓴다.`,
    goal,
    bucket === 'advanced' ? '일반 문항에는 단순 객관식을 넣지 마라. 오류 수정은 문장이나 분석에서 틀린 곳 하나만 고치게 한다.' : '',
    focus === 'review' ? '지정된 강의의 성취 기준을 정답의 직접 근거로 삼고 wrong_note_guide에 오개념과 다시 확인할 단서를 적는다. 같은 목표가 반복되면 소재와 판단 단서를 바꾼다.' : ''
  ].filter(Boolean).join(' ');
}

// Review spiral is the explicit sample frame (e.g. "46, 60~73"). The draft
// context omits it, and monthUnits alone would miss earlier volumes.
function reviewTargets(ctx, bucket, count) {
  const unit = ctx && ctx.unit;
  const review = units[numberOf(unit) - 1];
  if (!review || review.kind !== 'review' || (unit.kind && unit.kind !== 'review') || !count) return [];
  const ranges = review.spiral.split(',').map((range) => range.split('~').map(Number));
  const month = new Set((ctx.monthUnits || []).map(numberOf));
  const current = [];
  const previous = new Map();
  for (const u of units) {
    if (u.kind !== 'concept' || u.preview || u.number >= review.number) continue;
    if (!ranges.some(([start, end = start]) => start <= u.number && u.number <= end)) continue;
    if (u.volume === review.volume) {
      current.push(u.number);
    } else {
      if (!previous.has(u.volume)) previous.set(u.volume, []);
      previous.get(u.volume).push(u.number);
    }
  }

  // Rotate thirds of each volume between stages; the larger basic bucket
  // absorbs the remainder. Mix task families rather than reteaching in order.
  const phase = Math.max(0, ['concept_check', 'advanced', 'basic'].indexOf(bucket));
  function rotate(list, shift = 0) {
    if (!list.length) return [];
    const offset = (Math.floor(list.length * phase / STAGES.length) + shift) % list.length;
    return list.slice(offset).concat(list.slice(0, offset));
  }
  const priority = ['form', 'analysis', 'morphology', 'error', 'transform', 'meaning', 'contrast'];
  function topics(numbers, shift = 0) {
    const rank = (n) => priority.indexOf(chapterFocus(units[n - 1]));
    return rotate(numbers.sort((a, b) => Number(month.has(b)) - Number(month.has(a)) || rank(a) - rank(b)), shift);
  }
  // Round-robin older volumes. Advance by one topic per intervening volume
  // so cumulative finals don't always sample the same early lessons.
  const groups = rotate([...previous].map(([volume, numbers]) => topics(numbers, review.volume - volume - 1)));
  const older = [];
  for (let i = 0; groups.some((group) => i < group.length); i++) {
    for (const group of groups) {
      if (i < group.length) older.push(group[i]);
    }
  }
  // Sample proportionally, but guarantee this stage's share of the current
  // volume even if it is a tiny fraction of the cumulative review.
  const recent = topics(current);
  const total = recent.length + older.length;
  if (!total) return [];
  const size = Math.min(count, total);
  const split = (k) => Math.floor(recent.length * k / STAGES.length);
  const quota = Math.max(split(phase + 1) - split(phase), Math.round(size * recent.length / total));
  const deck = [];
  let used = 0;
  for (let i = 0; i < size; i++) {
    deck.push(used * size < (i + 1) * quota ? recent[used++] : older[i - used]);
  }
  return Array.from({ length: count }, (_, i) => deck[i % deck.length]);
}

module.exports = { chapterFocus, formatPlan, reviewTargets, unitGuard, scopeFaults };
