import json,os,sys,time,uuid,urllib.request,urllib.error
key=os.environ['HF_CREDENTIALS']
H={'Authorization':'Key '+key,'Content-Type':'application/json'}
def post(url,body,extra=None):
    h=dict(H); h.update(extra or {})
    r=urllib.request.Request(url,data=json.dumps(body).encode(),method='POST',headers=h)
    try: return json.load(urllib.request.urlopen(r,timeout=60))
    except urllib.error.HTTPError as e: print('HTTP',e.code,e.read().decode()[:600]); sys.exit(1)
endpoint,img,out,pfile=sys.argv[1:5]
extra=json.loads(sys.argv[5]) if len(sys.argv)>5 else {}
up=post('https://api.higgsfield.ai/files/generate-upload-url',{'content_type':'image/png'})
data=open(img,'rb').read()
r=urllib.request.Request(up['upload_url'],data=data,method='PUT',headers=up['upload_headers'])
urllib.request.urlopen(r,timeout=60); print('uploaded',up['public_url'])
body={'prompt':open(pfile).read().strip(),'image_url':up['public_url']}; body.update(extra)
r=post(endpoint,body,{'Idempotency-Key':str(uuid.uuid4())})
print('queued',r.get('request_id'),flush=True)
for i in range(120):
    time.sleep(8)
    d=json.load(urllib.request.urlopen(urllib.request.Request(r['status_url'],headers={'Authorization':'Key '+key}),timeout=60))
    print(i,d.get('status'),flush=True)
    if d.get('status')=='completed':
        v=d['video']['url']; urllib.request.urlretrieve(v,out); print('saved',out); break
    if d.get('status') in('failed','nsfw','canceled'): print(json.dumps(d)[:400]); sys.exit(1)
