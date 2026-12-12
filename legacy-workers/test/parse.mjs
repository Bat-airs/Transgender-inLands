// jsonList 的容错测试：坏数据不能把接口带崩，也不能吞掉正常数据。
import { jsonList } from '../src/lib.js';

const cases = [
  ['正常数组', '["chat","meal"]', ['chat', 'meal']],
  ['历史脏数据（引号前多了反斜杠）', '[\\"chat\\",\\"meal\\"]', ['chat', 'meal']],
  ['被字符串化了两层', JSON.stringify(JSON.stringify(['help'])), ['help']],
  ['空值', null, []],
  ['空串', '', []],
  ['彻底坏掉', '{oops', []],
  ['JSON 但对象', '{"a":1}', []],
  ['已经是数组', ['love'], ['love']],
];

let fail = 0;
for (const [name, input, want] of cases) {
  let got;
  try {
    got = jsonList(input);
  } catch (e) {
    console.log(`FAIL ${name}：抛异常了 ${e.message}`);
    fail++;
    continue;
  }
  const ok = JSON.stringify(got) === JSON.stringify(want);
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name} -> ${JSON.stringify(got)}`);
  if (!ok) fail++;
}
console.log(fail ? `${fail} 项失败` : `${cases.length} 项通过`);
process.exit(fail ? 1 : 0);
