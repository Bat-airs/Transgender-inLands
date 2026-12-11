"""本地冒烟：需先 wrangler dev（DEV_MODE=1）。验证码从 D1 里取不到明文，所以直接改库写入已知哈希。"""
import json, subprocess, hashlib, urllib.request, sys, random, secrets, time, re

BASE = 'http://127.0.0.1:8787'
SALT = 'local-dev-salt'

def sql(q):
    subprocess.run(f'npx wrangler d1 execute transgender-inlands --local --command "{q}"', shell=True, capture_output=True)

def call(method, path, body=None, cookie=None):
    req = urllib.request.Request(BASE + path, method=method, data=json.dumps(body).encode() if body is not None else None)
    req.add_header('content-type', 'application/json')
    # 测试专用假 IP，避免本机 10 次/小时发码配额干扰
    req.add_header('cf-connecting-ip', '198.51.100.%d' % random.randint(1, 200))
    if cookie: req.add_header('cookie', cookie)
    try:
        r = urllib.request.urlopen(req)
    except urllib.error.HTTPError as e:
        r = e
    data = json.loads(r.read() or b'{}')
    return r.status, data, r.headers.get('set-cookie')

def mint_admin():
    """后台现在是独立账号：建一条 admins + 一条 admin_sessions，返回 asid cookie。"""
    out = subprocess.run('npx wrangler d1 execute transgender-inlands --local --json --command "SELECT id FROM admins LIMIT 1"',
                         shell=True, capture_output=True, text=True)
    rows = json.loads(out.stdout)[0]['results']
    t = int(time.time())
    if rows:
        aid = rows[0]['id']
    else:
        aid = 'smoke-admin'
        sql(f"INSERT INTO admins (id, username, pass_hash, disabled, created_at) VALUES ('{aid}', 'smoke', 'x', 0, {t})")
    token = secrets.token_hex(32)
    h = hashlib.sha256(token.encode()).hexdigest()
    sql(f"INSERT OR REPLACE INTO admin_sessions (token_hash, admin_id, expires_at, created_at, last_seen_at) VALUES ('{h}', '{aid}', {t + 86400}, {t}, {t})")
    return 'asid=' + token

def make_invite(n=2):
    s, d, _ = call('POST', '/admin/api/invites/create', {'max_uses': n, 'days': 1, 'note': 'smoke'}, cookie=ADMIN)
    assert s == 200, d
    return d['code']

def login(email, invite):
    s, d, _ = call('POST', '/api/auth/request-code', {'email': email})
    assert s == 200, d
    assert d.get('devCode'), 'DEV_MODE 下 request-code 应直接返回 devCode'
    body = {'email': email, 'code': d['devCode'], 'handle': 'u' + re.sub(r'[^A-Za-z0-9]', '', email)[:18]}
    if invite: body['invite'] = invite
    s, d, c = call('POST', '/api/auth/verify-code', body)
    assert s == 200, d
    return c.split(';')[0]

def gate(cookie):
    """过注册准入测试：题目从库里取，按库里的 answer 反推正确选项文本。"""
    s, d, _ = call('GET', '/api/quiz/gate', cookie=cookie)
    assert s == 200, d
    ids = [q['id'] for q in d['questions']]
    out = subprocess.run(
        'npx wrangler d1 execute transgender-inlands --local --json --command "SELECT id,type,answer,opts FROM quiz_questions WHERE id IN (%s)"'
        % ','.join("'%s'" % i for i in ids),
        shell=True, capture_output=True, text=True)
    rows = {r['id']: r for r in json.loads(out.stdout)[0]['results']}
    answers = {}
    for q in d['questions']:
        r = rows[q['id']]
        ans = json.loads(r['answer']) if isinstance(r['answer'], str) else r['answer']
        opts = json.loads(r['opts']) if isinstance(r['opts'], str) else r['opts']
        if r['type'] in ('fill', 'sub'):
            answers[q['id']] = str(ans[0]) if ans else '__unknown__'
        elif r['type'] == 'multi':
            answers[q['id']] = [opts[i] for i in ans]
        else:
            answers[q['id']] = opts[ans[0]]
    s, d, _ = call('POST', '/api/quiz/gate', {'answers': answers, 'paper': d['paper']}, cookie=cookie)
    assert s == 200 and d.get('passed'), d
    return d['token']

ok = 0
def check(name, cond):
    global ok
    print(('PASS ' if cond else 'FAIL ') + name)
    ok += cond
    if not cond: sys.exit(1)

for t in ['contact_requests','reports','blocks']: sql(f'DELETE FROM {t}')
sql("DELETE FROM users WHERE email IN ('alice@example.com','bob@example.com')")
sql('DELETE FROM otp_codes')
s, d, _ = call('POST', '/api/auth/request-code', {'email': 'newbie@example.com'})
check('没邀请码不能注册', call('POST', '/api/auth/verify-code', {'email': 'newbie@example.com', 'code': d['devCode']})[0] == 400)
sql("DELETE FROM otp_codes")
ADMIN = mint_admin()
inv = make_invite(2)
a = login('alice@example.com', inv)
b = login('bob@example.com', inv)
ga, gb = gate(a), gate(b)
check('登录拿到 cookie', a.startswith('sid='))
s, d, _ = call('POST', '/api/auth/request-code', {'email': 'cool@example.com'})
check('DEV_MODE 直接回显验证码（本地不限流，线上才限）', s == 200 and bool(d.get('devCode')))

prof = {'nickname': '小林', 'city': '上海', 'contact_type': 'qq', 'contact_value': '10001', 'bio': '喜欢猫', 'intent': ['meal'], 'consent': True}
check('关键词拦截', call('PUT', '/api/me/profile', {**prof, 'bio': '激素代购', 'gate': ga}, a)[0] == 400)
check('通过准入后不带令牌也能保存资料（服务端记得）', call('PUT', '/api/me/profile', prof, a)[0] == 200)
check('保存资料', call('PUT', '/api/me/profile', {**prof, 'gate': ga}, a)[0] == 200)
call('PUT', '/api/me/profile', {**prof, 'nickname': '阿青', 'contact_value': 'bob_tg', 'contact_type': 'tg', 'gate': gb}, b)
check('未审核不出现在名录', all(p['nickname'] != '小林' for p in call('GET', '/api/profiles')[1]['list']))

sql("UPDATE users SET reviewed=1, created_at=created_at-700000")
s, d, _ = call('GET', '/api/profiles?city=上海'.replace('上海', '%E4%B8%8A%E6%B5%B7'))
check('未登录看不到简介', d['list'] and d['list'][0]['bio'] is None)
aid = call('GET', '/api/me', cookie=a)[1]['id']
check('申请制：未申请时 need_request', call('POST', f'/api/profiles/{aid}/reveal', cookie=b)[1]['state'] == 'need_request')
check('发申请', call('POST', '/api/contact-requests', {'target_id': aid, 'message': '你好'}, b)[0] == 200)
rid = call('GET', '/api/contact-requests', cookie=a)[1]['incoming'][0]['id']
check('批准', call('POST', f'/api/contact-requests/{rid}/decide', {'approve': True}, a)[0] == 200)
r = call('POST', f'/api/profiles/{aid}/reveal', cookie=b)[1]
check('批准后能看到联系方式', r.get('contact_value') == '10001')
bid = call('GET', '/api/me', cookie=b)[1]['id']
check('双方互见', call('POST', f'/api/profiles/{bid}/reveal', cookie=a)[1].get('contact_value') == 'bob_tg')
call('POST', '/api/me/panic', {'on': True}, a)
check('紧急下线', call('POST', f'/api/profiles/{aid}/reveal', cookie=b)[1]['state'] == 'offline')
check('举报', call('POST', '/api/reports', {'target_id': aid, 'reason': 'spam'}, b)[0] == 200)
check('后台队列', len(call('GET', '/admin/api/queue', cookie=ADMIN)[1]['reports']) >= 1)
check('删除账号', call('DELETE', '/api/me', cookie=a)[0] == 200)
check('删除后会话失效', call('GET', '/api/me', cookie=a)[0] == 401)
print(f'{ok} 项通过')
