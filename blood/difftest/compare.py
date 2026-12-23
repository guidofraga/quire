import sys,subprocess,os,time
from concurrent.futures import ThreadPoolExecutor
# usage (from blood/difftest): QUIRE=<original quire> DIFFTEST=<built quire.difftest.main> python3 compare.py
# rewrites cases.tsv from the original and lists the differences in diffs.tsv
OUT=os.path.dirname(os.path.abspath(__file__))
QUIRE=os.environ['QUIRE']; DIFFTEST=os.environ['DIFFTEST']
sys.path.insert(0,OUT)
from gen import CASES
def esc(s): return s.replace('\\','\\\\').replace('\n','\\n')
def oracle(c):
    e,u,d=c
    args=[QUIRE,'calc',e]
    if u: args+=['--in',u]
    if d: args+=['--decimals',d]
    try: p=subprocess.run(args,capture_output=True,timeout=40,text=True)
    except subprocess.TimeoutExpired: return 'timeout\t'
    out=p.stdout.rstrip('\n'); err=p.stderr.rstrip('\n')
    if p.returncode==0: return ('ok\t'+esc(out)) if out else 'none\t'
    if err.startswith('✗ '): return 'err\t'+esc(err[2:])
    return 'crash\t'+esc(err or str(p.returncode))
def ours():
    res=[]; i=0
    lines=['\t'.join(c) for c in CASES]
    while i<len(lines):
        try:
            p=subprocess.run([DIFFTEST],input='\n'.join(lines[i:])+'\n',capture_output=True,timeout=40,text=True)
            got=p.stdout.split('\n')[:-1]; rc=p.returncode; why=(p.stderr.strip().split('\n') or [''])[0]
        except subprocess.TimeoutExpired as x:
            o=x.stdout or b''
            got=(o.decode() if isinstance(o,bytes) else o).split('\n')[:-1]; rc=-1; why='timeout'
        res+=got; i+=len(got)
        if i<len(lines): res.append('crash\t%s %s'%(rc,why[:200])); i+=1
    return res
t=time.time()
cache=OUT+'/cases.tsv'
old={}
if os.path.exists(cache):
    for l in open(cache).read().split('\n')[:-1]:
        f=l.split('\t'); old[(f[0],f[1],f[2])]='\t'.join(f[3:])
todo=[c for c in CASES if c not in old]
with ThreadPoolExecutor(16) as ex:
    for c,r in zip(todo,ex.map(oracle,todo)): old[c]=r
open(cache,'w').write(''.join('\t'.join(c)+'\t'+old[c]+'\n' for c in CASES))
t1=time.time()
mine=ours()
diffs=[(c,old[c],m) for c,m in zip(CASES,mine) if old[c]!=m]
open(OUT+'/diffs.tsv','w').write(''.join('%s | %s | %s\n  O %s\n  B %s\n'%(c[0],c[1],c[2],o,m) for c,o,m in diffs))
print('cases',len(CASES),'identical',len(CASES)-len(diffs),'diff',len(diffs),'oracle %.1fs ours %.1fs'%(t1-t,time.time()-t1))
