// 실행: npx tsx src/lib/seo-name.test.ts
import assert from 'node:assert/strict';
import { seoName, displayName } from './seo-name';

assert.equal(
  seoName('1초 퀵폴딩] 항공 등급 초경량 합금 휴대용 의자 카본티타늄 접이식 의자 초경량 휴대용 간이의자 낚시 등산 캠핑 의자'),
  '항공 등급 초경량 합금 휴대용 의자',
);
assert.equal(seoName('[TV홈쇼핑1위] 항공 등급 초경량 의자 1+1'), '항공 등급 초경량 의자');
assert.equal(seoName('[로켓프레시] 청정원 고단백 두부, 300g, 2개'), '청정원 고단백 두부');
assert.equal(seoName('[JMD 커피팩토리] 맛있는 스페셜티 원두'), 'JMD 커피팩토리 맛있는 스페셜티 원두');
assert.equal(seoName('KitKat F1 초콜릿 3p'), 'KitKat F1 초콜릿 3p');
assert.equal(seoName('피지 모락셀라 냄새제거 세탁세제 코튼향, 2.5L, 1개'), '피지 모락셀라 냄새제거 세탁세제 코튼향');
assert.equal(seoName('[1+1]'), '[1+1]'); // 다 지워지면 원래 이름
assert.ok(seoName('삼성전자 갤럭시 버즈3 프로 블루투스 이어폰 노이즈캔슬링 화이트').length <= 24);
assert.equal(seoName('1초 퀵폴딩] 항공 등급 초경량 합금 휴대용 의자 카본티타늄 접이식 의자 초경량', 40), '항공 등급 초경량 합금 휴대용 의자 카본티타늄 접이식');
console.log('seo-name ok');

// displayName: 짝 잃은 괄호 조각만
assert.equal(displayName('1초 퀵폴딩] 항공 등급 초경량 합금 휴대용 의자'), '항공 등급 초경량 합금 휴대용 의자');
assert.equal(displayName('[JMD 커피팩토리] 콜드브루 1+1'), '[JMD 커피팩토리] 콜드브루 1+1');
assert.equal(displayName('곰곰 히비스커스 차 [20개입'), '곰곰 히비스커스 차');
assert.equal(displayName('KitKat F1 초콜릿 3p'), 'KitKat F1 초콜릿 3p');
assert.equal(displayName('맛] [특'), '맛] [특');
console.log('displayName ok');
