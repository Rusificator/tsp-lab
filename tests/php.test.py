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

def check_trace(result):
    assert result['trace'][0]['bound']==result['rootBound'],result
    assert len(result['trace'])==min(16,result['visited'])
    visits=[node for node in result['tree']['nodes'] if node['visit'] is not None]
    for step,node in zip(result['trace'],visits):
        assert step=={k:v for k,v in node.items() if k not in ('id','parentId','depth','visit','unshownChildren')}
        if step['bound'] is not None:
            assert round(step['bound']*1000)==sum(round(step[k]*1000) for k in ('baseBound','rowReduction','columnReduction')),step

comparisons=[]
def solve_php(body):
    status,result=post(body)
    assert status==200,result
    check_route(body,result)
    tree=result['tree']
    if body.get('collectTree') is False:
        assert tree is None
    else:
        assert tree['displayedNodes']==len(tree['nodes']),tree
        assert tree['recordedVisits']==sum(node['visit'] is not None for node in tree['nodes'])==min(300,result['visited']),tree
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
    rng=random.Random(42);cases=0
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
                check_trace(r)
                cases+=1
    for fixture in json.loads((ROOT/'tests'/'audit-cases.json').read_text(encoding='utf-8')):
        body=fixture['input']
        r=solve_php(body)
        start,end=(0,0) if body['mode']=='tour' else (body['start'],body['end'])
        assert r['isOptimal'] and r['cost']==fixture['cost']==brute(body['matrix'],start,end),fixture['name']
        assert r['initialCost']==fixture['initialCost'],fixture['name']
        if 'forcedSteps' in fixture:
            terminal=next(node for node in r['tree']['nodes'] if node['path'] is not None)
            assert r['forcedSteps']==fixture['forcedSteps'] and terminal['totalCost']==fixture['cost'],fixture['name']
        if fixture['initialCost']>fixture['cost']:
            assert r['improved']>0 and r['pruned']>0,fixture['name']
        for path in fixture.get('optimalRoutes',[]):
            check_route(body,{**r,'path':path})
            assert r['trace'][0]['reason']=='incumbent-branch-at-equal-bound',fixture['name']
        check_trace(r)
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
    assert r['cost']==80 and r['isOptimal'] and r['rootBound']==70,r
    assert r['trace'][0]['split']=={'from':0,'to':1,'penalty':5,'includeBound':80,'excludeBound':75},r
    control=solve_php(dict(n=3,matrix=[[0,25,43],[25,0,30],[43,30,0]],mode='tour'))
    assert control['isOptimal'] and control['rootBound']==85 and control['cost']==98,control
    assert control['visited']==3 and control['forcedSteps']==2,control
    forced=[node for node in control['tree']['nodes'] if node['visit'] is None]
    assert [node['reduced']['rows'] for node in forced]==[[2],[]],forced
    assert forced[-1]['path']==[0,1,2,0] and forced[-1]['totalCost']==98,forced
    without_tree=solve_php(dict(n=4,matrix=demo,mode='tour',collectTree=False))
    assert {k:v for k,v in r.items() if k not in ('tree','time')}=={k:v for k,v in without_tree.items() if k not in ('tree','time')}
    # Free pairs encourage subtours and overflow the tree recording limit.
    matrix=[[int(i//2!=j//2) for j in range(12)] for i in range(12)]
    r=solve_php(dict(n=12,matrix=matrix,mode='tour'))
    assert r['isOptimal'] and r['tree']['truncated'] and r['cost']==6,r
    assert any(node['unshownChildren']>0 for node in r['tree']['nodes'])
    chain=r['tree']['solutionChain']
    assert chain[-1]['path']==r['path'] and chain[-1]['totalCost']==6,chain
    assert all(child['parentId']==parent['id'] for parent,child in zip(chain,chain[1:])),chain
    check_js_parity()
    print(f'OK: {cases} exact PHP cases, {len(comparisons)} JS/PHP matches, truncated tree and dimensions 20/21.')
finally:
    proc.terminate();proc.wait(timeout=5)
