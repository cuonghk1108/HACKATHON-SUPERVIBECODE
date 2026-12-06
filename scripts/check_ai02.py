import sys,os,json,csv,collections,random
from pathlib import Path
from datetime import date,timedelta
sys.path.insert(0,str(Path.cwd()))
from backend.app.main import app
from fastapi.testclient import TestClient
os.environ['AI02_MODE']='local'
rng=random.Random(61026)
rows=[]
def run(i,g,msg,d,b,expected=None,mask=None):
    res=client.post('/api/promises/extract',json=dict(message=msg,invoice_id='INV-001',sent_at=f'{d}T09:00:00+07:00',remaining_vnd=b))
    res.raise_for_status()
    out=res.json()
    actual=[[p['amount_vnd'],p['expected_on'],p['status'],p['needs_review']] for p in out['promises']]
    err=(out['error'] or {}).get('code','')
    got=err or actual
    ok=(mask==out['sanitized_message']) if mask!=None else (got==expected and (not err or not actual))
    rows.append([i,g,d,b,msg,'AI01' if mask!=None else 'AI02',mask if mask!=None else json.dumps(expected),out['sanitized_message'],json.dumps(actual),err,'Đạt' if ok else 'Lệch'])
def draft(a,d,review=False):
    return [a,str(d) if d else None,'pending_review' if review else 'draft',review]
with TestClient(app) as client:
    for line in Path('fixtures/ai01/pii_1536.jsonl').read_text('utf8').splitlines():
        x=json.loads(line)
        run(x['id'],x['family'],x['raw'],date(2026,12,10),45000000,mask=x['expected_masked'])
    for n in range(100):
        d=date(2026,12,1)+timedelta(days=n)
        t=d+timedelta(days=1)
        f=d+timedelta(days=rng.randrange(2,26))
        a=rng.randint(1,160)*250000
        b=a+rng.randint(1,150)*250000
        m=[str(a),f'{a:,}đ'.replace(',','.'),f'{a/1e6:g} triệu'.replace('.',','),f'{a/1e6:g}tr'][n%4]
        day=f.strftime('%d/%m/%Y')
        cases=[
        ('Ngày mai',f'Mai trả {m}',[draft(a,t)]),
        ('Ngày cụ thể',f'Ngày {day} chuyển {m}',[draft(a,f)]),
        ('Trả hết','Mai trả hết công nợ',[draft(b,t)]),
        ('Hai đợt',f'Mai trả {m}, ngày {day} trả phần còn lại',[draft(a,t),draft(b-a,f)]),
        ('Mơ hồ',f'Tuần sau gửi {m}',[draft(a,None,True)]),
        ('Điều kiện',f'Nếu khách trả thì ngày {day} gửi {m}',[draft(a,f,True)]),
        ('Hủy',f'Xin hủy hẹn trả {m} ngày {day}',[]),
        ('Đã trả',f'Đã chuyển {m} qua QR',[]),
        ('Vượt nợ',f'Mai trả {b+10000} đồng','OUT_OF_BALANCE'),
        ('Sai mã',f'Mai chuyển {m} cho hóa đơn KHAC-{n+1}','INVOICE_MISMATCH'),
        ('Ngoại tệ',f'Mai trả {n+1} USD','CURRENCY'),
        ('Hôm nay',f'Chiều nay trả {m}',[draft(a,d)]),
        ('Đổi ngày',f'Dời khoản {m} từ {t:%d/%m/%Y} sang {day}',[draft(a,f)]),
        ('Vừa gửi',f'Vừa gửi {m}, kiểm tra giúp',[]),
        ('Ngày đã qua',f'Hẹn trả {m} ngày {d-timedelta(days=2):%d/%m/%Y}',[draft(a,d-timedelta(days=2),True)]),
        ('Chưa rõ đợt sau',f'Mai trả trước {m}, phần còn lại tuần sau',[draft(a,t),draft(b-a,None,True)])]
        for g,msg,expected in cases:
            run(f'AI02-{len(rows)-1535:04}',g,msg,d,b,expected)
with open('AI02_3136.csv','w',encoding='utf-8-sig',newline='') as file:
    w=csv.writer(file)
    w.writerow(['Mã','Nhóm','Ngày gửi','Dư nợ VND','Tin giả lập','Chấm theo','Đáp án','Tin đã che','Kết quả [VND, ngày, trạng thái, cần duyệt]','Mã lỗi','Đánh giá'])
    w.writerows(rows)
print(collections.Counter((r[5],r[-1]) for r in rows))
print(collections.Counter(r[1] for r in rows if r[-1]=='Lệch'))
print(len(set(tuple(r[2:5]) for r in rows)))

if len(rows) != 3136 or any(row[-1] != 'Đạt' for row in rows):
    raise SystemExit(1)
