import itertools,json,os,random,subprocess,sys,time,urllib.request,urllib.error
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
php=os.environ.get('PHP_BIN','php')
proc=subprocess.Popen([php,'-n','-S','127.0.0.1:8712','-t',str(ROOT)],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
def post(body):
    req=urllib.request.Request('http://127.0.0.1:8712/api.php',data=json.dumps(body).encode(),headers={'Content-Type':'application/json'})
    try:
        with urllib.request.urlopen(req,timeout=15) as r:return r.status,json.load(r)
    except urllib.error.HTTPError as e:return e.code,json.load(e)
def weight(m,p):
    return sum(round(m[a][b]*1000) for a,b in zip(p,p[1:]))/1000
def brute(m,s,e,prefix=None):
    prefix=[s] if prefix is None else prefix
    if s!=e and len(prefix)==len(m):
        return weight(m,prefix)
    remaining=[i for i in range(len(m)) if i not in prefix and i!=e]
    return min(weight(m,[*prefix,*r,e]) for r in itertools.permutations(remaining))

def check_route(body,result):
    n,m=body['n'],body['matrix']
    start,end=(0,0) if body['mode']=='tour' else (body['start'],body['end'])
    path=result['path']
    assert len(path)==n+(start==end) and set(path)==set(range(n)),result
    assert path[0]==start and path[-1]==end,result
    assert weight(m,path)==result['cost'] and result['rootBound']<=result['cost'],result

def check_trace(body,result):
    n,m=body['n'],body['matrix']
    start,end=(0,0) if body['mode']=='tour' else (body['start'],body['end'])
    assert result['trace'][0]['bound']==result['rootBound'],result
    intermediate=0
    for step in result['trace']:
        path=step['path']
        assert path[0]==start and len(set(path))==len(path) and set(path)<=set(range(n)),step
        if start!=end:
            assert (end in path)==(len(path)==n),step
        assert step['cost']==weight(m,path),step
        best_completion=brute(m,start,end,path)
        if len(path)==n:
            assert step['bound']==best_completion,step
        else:
            assert step['cost']<=step['bound']<=best_completion,(body,step,best_completion)
            intermediate+=len(path)>1
    return intermediate

comparisons=[]
def solve_php(body):
    status,result=post(body)
    assert status==200,result
    check_route(body,result)
    tree=result['tree']
    if body.get('collectTree') is False:
        assert tree is None
    else:
        assert tree['displayedNodes']==len(tree['nodes'])==min(300,result['visited']),tree
        assert tree['totalVisited']==result['visited'] and tree['truncated']==(result['visited']>300),tree
    comparisons.append((body,result))
    return result

def check_js_parity():
    node=os.environ.get('NODE_BIN','node')
    script='''const fs = require('node:fs');
const {solve} = require('./docs/js/solver.js');
const inputs = JSON.parse(fs.readFileSync(0, 'utf8'));
process.stdout.write(JSON.stringify(inputs.map(input => solve(input))));'''
    output=subprocess.check_output([node,'-e',script],cwd=ROOT,text=True,
                                   input=json.dumps([body for body,_ in comparisons]),timeout=30)
    js_results=json.loads(output)
    assert len(js_results)==len(comparisons)
    for (body,php_result),js_result in zip(comparisons,js_results):
        # Elapsed time depends on the runtime. All search decisions must agree.
        assert {k:v for k,v in php_result.items() if k!='time'}=={k:v for k,v in js_result.items() if k!='time'},body

try:
    time.sleep(.5)
    rng=random.Random(42);cases=0;partial_bounds=0
    for n in range(3,9):
        for k in range(8):
            m=[[0 if i==j else rng.randrange(0,10001)/1000 for j in range(n)] for i in range(n)]
            if k%2==0:
                for i in range(n):
                    for j in range(i+1,n):m[j][i]=m[i][j]
            s,e=rng.sample(range(n),2)
            for mode,start,end in [('tour',0,0),('path',s,e)]:
                body=dict(n=n,matrix=m,mode=mode,start=start,end=end)
                r=solve_php(body)
                assert r['isOptimal'] and r['method']=='exact',r
                assert r['cost']==brute(m,start,end),r
                partial_bounds+=check_trace(body,r)
                cases+=1
    for fixture in json.loads((ROOT/'tests'/'audit-cases.json').read_text(encoding='utf-8')):
        body=fixture['input']
        r=solve_php(body)
        start,end=(0,0) if body['mode']=='tour' else (body['start'],body['end'])
        assert r['isOptimal'] and r['cost']==fixture['cost']==brute(body['matrix'],start,end),fixture['name']
        assert r['initialCost']==fixture['initialCost'],fixture['name']
        if fixture['initialCost']>fixture['cost']:
            assert r['improved']>0 and r['pruned']>0,fixture['name']
        for path in fixture.get('optimalRoutes',[]):
            check_route(body,{**r,'path':path})
            assert r['visited']==r['pruned']==1,fixture['name']
        partial_bounds+=check_trace(body,r)
        cases+=1
    for p in [dict(n=3,matrix=[[0]*3]*3,method='heuristic'),dict(n=3,matrix='bad'),dict(n=3.7,matrix=[[0]*3]*3),dict(n=3,matrix=[[0]*3]*3,mode='bad'),dict(n=3,matrix=[[0,None,2],[1,0,2],[1,2,0]]),dict(n=3,matrix=[[0]*3]*3,mode='path',start=1,end=1),dict(n=3,matrix=[[0,1e19,1e19],[1e19,0,1e19],[1e19,1e19,0]])]:
        status,r=post(p);assert status==400 and 'error' in r,(status,r)
    status,r=post(dict(n=21,matrix=[[0]*21 for _ in range(21)],mode='tour'))
    assert status==400 and 'от 3 до 20' in r['error'],r
    r=solve_php(dict(n=20,matrix=[[0]*20 for _ in range(20)],mode='tour'))
    assert r['cost']==0 and r['isOptimal'],r
    matrix=[[0 if i==j else 10**9 for j in range(20)] for i in range(20)]
    r=solve_php(dict(n=20,matrix=matrix,mode='path',start=19,end=0))
    assert r['cost']==19*10**9 and r['isOptimal'],r
    demo=[[0,10,15,20],[10,0,35,25],[15,35,0,30],[20,25,30,0]]
    r=solve_php(dict(n=4,matrix=demo,mode='tour'))
    assert r['cost']==80 and r['isOptimal'],r
    without_tree=solve_php(dict(n=4,matrix=demo,mode='tour',collectTree=False))
    assert {k:v for k,v in r.items() if k not in ('tree','time')}=={k:v for k,v in without_tree.items() if k not in ('tree','time')}
    # Free edges within each of two clusters keep the search busy past the node limit.
    matrix=[[int((i<2)!=(j<2)) for j in range(11)] for i in range(11)]
    r=solve_php(dict(n=11,matrix=matrix,mode='tour'))
    assert r['visited']==1_000_000 and r['timedOut'] and not r['isOptimal'] and r['cost']==2,r
    assert any(node['unshownChildren']>0 for node in r['tree']['nodes'])
    matrix=[row[:7] for row in matrix[:7]]
    r=solve_php(dict(n=7,matrix=matrix,mode='tour'))
    assert r['isOptimal'] and r['tree']['truncated'] and r['cost']==2,r
    assert partial_bounds>0
    check_js_parity()
    print(f'OK: {cases} exact PHP cases, {partial_bounds} intermediate bounds, {len(comparisons)} JS/PHP matches, node limit and dimensions 20/21.')
finally:
    proc.terminate();proc.wait(timeout=5)
