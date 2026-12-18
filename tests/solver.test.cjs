const assert=require('node:assert/strict');
const {solve,validate}=require('../docs/js/solver.js');
const auditCases=require('./audit-cases.json');
function cost(matrix,p) {
    return p.slice(1).reduce((s,j,k)=>s+Math.round(matrix[p[k]][j]*1000),0)/1000;
}
function brute(input,prefix=[input.mode==='path'?input.start:0]) {
    const {n,matrix,mode,end=0}=input,tour=mode!=='path';
    const target=tour?0:end;
    if (!tour && prefix.length===n) return cost(matrix,prefix);
    const rest=Array.from({length:n},(_,i)=>i).filter(i=>!prefix.includes(i)&&i!==target);
    let best=Infinity;
    function walk(path,left) {
        if(!left.length) {best=Math.min(best,cost(matrix,[...path,target]));return;}
        left.forEach((v,i)=>walk([...path,v],[...left.slice(0,i),...left.slice(i+1)]));
    }
    walk(prefix,rest);return best;
}
function verify(input,result) {
    const {n,matrix,mode,start,end}=input, tour=mode!=='path';
    assert.equal(result.path.length,tour?n+1:n);
    assert.equal(new Set(result.path).size,n);
    assert.equal(result.path[0],tour?0:start);
    assert.equal(result.path.at(-1),tour?0:end);
    assert(result.path.every(i=>Number.isInteger(i)&&i>=0&&i<n));
    assert.equal(cost(matrix,result.path),result.cost);
    assert(result.rootBound<=result.cost);
}
let partialBounds=0;
function verifyTrace(input,result) {
    assert.equal(result.trace[0].bound,result.rootBound);
    for (const step of result.trace) {
        const path=step.path;
        const isPath=input.mode==='path';
        assert.equal(path[0],isPath?input.start:0);
        assert.equal(new Set(path).size,path.length);
        assert(path.every(i=>Number.isInteger(i)&&i>=0&&i<input.n));
        if (isPath) assert.equal(path.includes(input.end),path.length===input.n);
        assert.equal(step.cost,cost(input.matrix,path));
        const bestCompletion=brute(input,path);
        if (path.length===input.n) assert.equal(step.bound,bestCompletion);
        else {
            assert(step.cost<=step.bound && step.bound<=bestCompletion,JSON.stringify({input,step,bestCompletion}));
            if (path.length>1) partialBounds++;
        }
    }
}
const observedDecisions=new Set();
let checkedTreeNodes=0;
function verifyTree(input,result) {
    const {nodes,displayedNodes,totalVisited,truncated}=result.tree;
    const {matrix,n}=input;
    const tour=input.mode!=='path';
    const start=tour?0:input.start;
    const children=new Map();
    for (const node of nodes) children.set(node.parentId,[...(children.get(node.parentId)??[]),node]);
    assert.equal(totalVisited,result.visited);
    assert.equal(displayedNodes,Math.min(result.visited,300));
    assert.equal(nodes.length,displayedNodes);
    assert.equal(truncated,result.visited>300);
    let upper=result.initialCost;
    for (const [index,node] of nodes.entries()) {
        const {path,id,parentId,depth,cost:prefixCost,bound}=node;
        assert.equal(node.visit,index+1);
        assert.equal(id,node.visit);
        assert.equal(depth,path.length-1);
        assert.equal(path[0],start);
        assert.equal(new Set(path).size,path.length);
        assert.equal(node.upperBound,upper);
        assert.equal(prefixCost,cost(matrix,path));
        if (parentId===null) {
            assert.equal(id,1);
            assert.equal(depth,0);
            assert.equal(bound,result.rootBound);
        } else {
            assert(parentId<id);
            const parent=nodes[parentId-1];
            assert.deepEqual(path.slice(0,-1),parent.path);
            assert.equal(parent.decision,'branch');
        }
        const current=path.at(-1);
        const remaining=Array.from({length:n},(_,i)=>i).filter(i=>!path.includes(i));
        const descendants=children.get(id)??[];
        if (remaining.length===0) {
            const returnCost=tour?matrix[current][start]:null;
            const total=cost(matrix,tour?[...path,start]:path);
            const improves=total<upper;
            assert.equal(node.returnCost,returnCost);
            assert.equal(node.totalCost,total);
            assert.equal(bound,total);
            assert.equal(node.decision,improves?'improved':'completed');
            assert.equal(node.reason,improves?'complete-cost-below-upper-bound':'complete-cost-at-least-upper-bound');
            if (!tour) assert.equal(current,input.end);
            if (improves) upper=total;
        } else {
            const needed=[current,...remaining.filter(i=>tour||i!==input.end)];
            const candidates=remaining.filter(i=>tour||remaining.length===1||i!==input.end);
            const expected=needed.reduce((sum,i)=>{
                const targets=i===current ? candidates : remaining.filter(j=>j!==i);
                const admissible=tour && i!==current ? [...targets,start] : targets;
                return sum+Math.min(...admissible.map(j=>Math.round(matrix[i][j]*1000)));
            },Math.round(prefixCost*1000))/1000;
            assert.equal(bound,expected);
            assert.equal(node.returnCost,null);
            assert.equal(node.totalCost,null);
            const pruned=bound>=upper;
            assert.equal(node.decision,pruned?'pruned':'branch');
            assert.equal(node.reason,pruned?'lower-bound-at-least-upper-bound':'lower-bound-below-upper-bound');
            if (!pruned) {
                candidates.sort((a,b)=>matrix[current][a]-matrix[current][b]||a-b);
                assert.deepEqual(descendants.map(child=>child.path.at(-1)),candidates.slice(0,descendants.length));
                assert.equal(node.unshownChildren,candidates.length-descendants.length);
            }
        }
        if (node.decision!=='branch') {
            assert.equal(descendants.length,0);
            assert.equal(node.unshownChildren,0);
        }
        observedDecisions.add(node.decision);
    }
    if (!truncated) assert.equal(upper,result.cost);
    if (!truncated && !result.timedOut) assert(nodes.every(node=>node.unshownChildren===0));
    checkedTreeNodes+=nodes.length;
}
function verifyCollectionNeutral(input,result) {
    const {tree,time,...withTree}=result;
    const {tree:disabled,time:disabledTime,...withoutTree}=solve({...input,collectTree:false});
    assert.equal(disabled,null);
    assert.deepEqual(withTree,withoutTree);
}
let seed=337, cases=0;
function rand(max){seed=(Math.imul(1664525,seed)+1013904223)>>>0;return seed%max;}
for(let n=3;n<=9;n++) for(let k=0;k<12;k++) {
    const matrix=Array.from({length:n},(_,i)=>Array.from({length:n},(_,j)=>i===j?0:rand(3210)/1000));
    if(k%2===0) for(let i=0;i<n;i++) for(let j=i+1;j<n;j++)matrix[j][i]=matrix[i][j];
    const start=rand(n),end=(start+1+rand(n-1))%n;
    for(const mode of ['tour','path']) {
        const input={n,matrix,mode,start,end};
        const exact=solve(input);
        verify(input,exact);assert(exact.isOptimal);
        assert.equal(exact.cost,brute(input));
        verifyTrace(input,exact);
        verifyTree(input,exact);
        cases++;
    }
}
for (const fixture of auditCases) {
    const {name,input}=fixture;
    const exact=solve(input);
    verify(input,exact);
    verifyTrace(input,exact);
    verifyTree(input,exact);
    verifyCollectionNeutral(input,exact);
    assert(exact.isOptimal,name);
    assert.equal(exact.cost,fixture.cost,name);
    assert.equal(exact.cost,brute(input),name);
    const initial=solve(input,()=>{},{nodes:0});
    verify(input,initial);
    assert.equal(initial.cost,fixture.initialCost,name);
    assert.equal(exact.initialCost,initial.cost,name);
    if (fixture.initialCost>fixture.cost) assert(exact.improved>0 && exact.pruned>0,name);
    if (fixture.optimalRoutes) {
        for (const path of fixture.optimalRoutes) verify(input,{...exact,path});
        assert.equal(exact.visited,1,name);
        assert.equal(exact.pruned,1,name);
        assert.equal(exact.tree.nodes[0].decision,'pruned',name);
    }
    cases++;
}
const demo={n:4,matrix:[[0,10,15,20],[10,0,35,25],[15,35,0,30],[20,25,30,0]],mode:'tour'};
assert.equal(solve(demo).cost,80);
const stopped=solve(demo,()=>{},{nodes:1});
verify(demo,stopped);assert(stopped.timedOut&&!stopped.isOptimal);
verifyTree(demo,stopped);
assert.equal(stopped.tree.nodes[0].unshownChildren,3);
const expired=solve(demo,()=>{},{ms:0});
verify(demo,expired);
assert(expired.timedOut&&!expired.isOptimal);
assert.equal(expired.visited,0);
verifyTree(demo,expired);
// Two clusters with free internal edges keep the lower bound below the tour cost.
const clustered={n:11,mode:'tour',matrix:Array.from({length:11},(_,i)=>
    Array.from({length:11},(_,j)=>Number((i<2)!==(j<2))))};
const limited=solve(clustered);
verify(clustered,limited);
assert.equal(limited.visited,1_000_000);
assert.equal(limited.cost,2);
assert(limited.timedOut&&!limited.isOptimal);
verifyTree(clustered,limited);
verifyCollectionNeutral(clustered,limited);
assert(limited.tree.nodes.some(node=>node.unshownChildren>0));
const smallClusters={...clustered,n:7,matrix:clustered.matrix.slice(0,7).map(row=>row.slice(0,7))};
const exhaustive=solve(smallClusters);
verifyTree(smallClusters,exhaustive);
assert(exhaustive.isOptimal && exhaustive.tree.truncated);
const blank={n:20,matrix:Array.from({length:20},()=>Array(20).fill(0)),mode:'tour'};
const zeroTour=solve(blank);
verify(blank,zeroTour);
assert.equal(zeroTour.cost,0);assert(zeroTour.isOptimal);
const maxWeights={n:20,mode:'path',start:19,end:0,matrix:Array.from({length:20},(_,i)=>
    Array.from({length:20},(_,j)=>i===j?0:1e9))};
const maxPath=solve(maxWeights);
verify(maxWeights,maxPath);
assert.equal(maxPath.cost,19e9);assert(maxPath.isOptimal);
assert.throws(()=>solve({n:21,matrix:Array.from({length:21},()=>Array(21).fill(0))}),/от 3 до 20/);
for(const input of [{...demo,n:3.5},{...demo,matrix:'bad'},{...demo,mode:'bad'},{...demo,method:'bad'},{...demo,method:'heuristic'},{...demo,mode:'path',start:0,end:0}]) {
    assert.throws(()=>validate(input));
}
for(const v of [null,-1,Infinity,1e10,0.0005,'4']) {
    const input=structuredClone(demo);input.matrix[0][1]=v;assert.throws(()=>validate(input));
}
assert(partialBounds>0);
// With one remaining city, the parent's bound equals the complete route cost.
// Every reachable leaf improves U; the other leaves are pruned at their parents.
assert.deepEqual([...observedDecisions].sort(),['branch','improved','pruned']);
console.log(`OK: ${cases} exact cases, ${partialBounds} intermediate bounds, ${checkedTreeNodes} tree nodes, both limits and dimensions 20/21.`);
