const assert=require('node:assert/strict');
const {solve,validate}=require('../docs/js/solver.js');
const auditCases=require('./audit-cases.json');
function cost(matrix,p) {
    return p.slice(1).reduce((s,j,k)=>s+Math.round(matrix[p[k]][j]*1000),0)/1000;
}
function allTours(input) {
    const {n,matrix,mode,start=0,end=0}=input,tour=mode!=='path';
    const source=tour?0:start, target=tour?0:end;
    const rest=Array.from({length:n},(_,i)=>i).filter(i=>i!==source&&i!==target);
    const tours=[];
    function walk(path,left) {
        if(!left.length) {
            const full=[...path,target];
            const next=Array(n).fill(-1);
            for (let i=1;i<full.length;i++) next[full[i-1]]=full[i];
            tours.push({next,cost:cost(matrix,full)});
            return;
        }
        left.forEach((v,i)=>walk([...path,v],[...left.slice(0,i),...left.slice(i+1)]));
    }
    walk([source],rest);return tours;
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
let checkedBounds=0;
function verifyTrace(input,result) {
    assert.equal(result.trace.length,Math.min(result.visited,16));
    if (result.visited) assert.equal(result.trace[0].bound,result.rootBound);
    const visits=result.tree.nodes.filter(node=>node.visit!==null);
    result.trace.forEach((step,index)=>{
        const {id,parentId,depth,visit,unshownChildren,...node}=visits[index];
        assert.deepEqual(step,node);
    });
}
const observedDecisions=new Set();
let checkedTreeNodes=0;
function verifyTree(input,result,tours=null) {
    const {nodes,displayedNodes,recordedVisits,totalVisited,truncated,solutionChain}=result.tree;
    const pending=[{parentId:null,arc:null,bound:result.rootBound,tours}];
    const children=nodes.reduce((map,node)=>map.set(node.parentId,(map.get(node.parentId)??0)+1),new Map());
    assert.equal(totalVisited,result.visited);
    assert.equal(recordedVisits,Math.min(result.visited,300));
    assert.equal(nodes.filter(node=>node.visit!==null).length,recordedVisits);
    assert.equal(nodes.length,displayedNodes);
    assert.equal(truncated,result.visited>300);
    let upper=result.initialCost, visits=0;
    const byId=new Map();
    for (const node of nodes) {
        const {path,id,parentId,depth,arc,bound,baseBound,rowReduction,columnReduction,split}=node;
        const parent=byId.get(parentId);
        assert(!byId.has(id));
        byId.set(id,node);
        assert.equal(node.upperBound,upper);
        observedDecisions.add(node.decision);
        if (node.visit===null) {
            assert.equal(parent.decision,'forced');
            assert.equal(depth,parent.depth+1);
            assert.equal(baseBound,parent.bound);
            const {rows,cols,values}=parent.reduced;
            const variants=rows.length===2?[[0,1],[1,0]]:[[0]];
            const possible=variants.filter(p=>p.every((j,i)=>values[i*rows.length+j]!==null));
            assert.equal(possible.length,1);
            assert.deepEqual(arc,{from:rows[0],to:cols[possible[0][0]],choice:'include'});
            assert.equal(node.reduced.rows.length,rows.length-1);
            assert.equal(node.included.length,parent.included.length+1);
            if (path) {
                verify(input,{path,cost:node.totalCost,rootBound:bound});
                assert.equal(bound,node.totalCost);
                assert.equal(node.decision,bound<upper?'improved':'completed');
                upper=node.totalCost;
            }
            continue;
        }
        assert.equal(node.visit,++visits);
        assert.equal(id,node.visit);
        pending.sort((a,b)=>(a.bound??Infinity)-(b.bound??Infinity));
        const expected=pending.shift();
        assert.deepEqual({parentId,arc,bound},{parentId:expected.parentId,arc:expected.arc,bound:expected.bound});
        if (parentId===null) {
            assert.equal(id,1);
            assert.equal(depth,0);
            assert.equal(bound,result.rootBound);
            assert.equal(baseBound,0);
        } else {
            assert(parentId<id);
            assert.equal(depth,parent.depth+1);
            assert.equal(baseBound,parent.bound);
            assert.equal(parent.decision,'branch');
        }
        if (bound===null) {
            assert.equal(node.decision,'infeasible');
            assert(!expected.tours?.length);
        } else {
            assert.equal(Math.round(bound*1000),[baseBound,rowReduction,columnReduction].reduce((sum,x)=>sum+Math.round(x*1000),0));
            if (expected.tours) {
                assert(expected.tours.every(tour=>bound<=tour.cost));
                checkedBounds++;
            }
            if (bound>upper) assert.equal(node.decision,'pruned');
            else if (bound<upper) assert(['branch','forced'].includes(node.decision));
        }
        if (node.decision==='branch') {
            const {from,to,penalty,includeBound,excludeBound}=split;
            assert.notEqual(from,to);
            assert(penalty===null ? excludeBound===null : excludeBound===null || Math.round((excludeBound-bound)*1000)>=Math.round(penalty*1000));
            for (const [choice,childBound] of [['include',includeBound],['exclude',excludeBound]]) {
                pending.push({parentId:id,arc:{from,to,choice},bound:childBound,
                    tours:expected.tours?.filter(t=>(t.next[from]===to)===(choice==='include'))});
            }
            assert.equal(node.unshownChildren,2-(children.get(id)??0));
        } else assert.equal(node.unshownChildren,0);
    }
    if (!truncated) assert.equal(upper,result.cost);
    if (!truncated && !result.timedOut) assert.equal(pending.length,0);
    if (result.isOptimal) {
        const terminal=(truncated?solutionChain:nodes).find(node=>node.path);
        assert.deepEqual(terminal.path,result.path);
        assert.equal(terminal.totalCost,result.cost);
        assert(result.forcedSteps>=1 && result.forcedSteps<=2);
        if (truncated) solutionChain.slice(1).forEach((node,i)=>assert.equal(node.parentId,solutionChain[i].id));
    }
    checkedTreeNodes+=nodes.length;
}
function verifyCollectionNeutral(input,result) {
    const {tree,time,...withTree}=result;
    const {tree:disabled,time:disabledTime,...withoutTree}=solve({...input,collectTree:false});
    assert.equal(disabled,null);
    assert.deepEqual(withTree,withoutTree);
}
function verifyRootReduction(input,result) {
    const path=input.mode==='path';
    const cities=Array.from({length:input.n},(_,i)=>i);
    const rows=cities.filter(i=>!path||i!==input.end);
    const cols=cities.filter(j=>!path||j!==input.start);
    const matrix=rows.map(i=>cols.map(j=>i===j||path&&i===input.start&&j===input.end?Infinity:Math.round(input.matrix[i][j]*1000)));
    const rowMins=matrix.map(row=>Math.min(...row));
    const afterRows=matrix.map((row,i)=>row.map(value=>value-rowMins[i]));
    const colMins=cols.map((_,j)=>Math.min(...afterRows.map(row=>row[j])));
    const reduced=afterRows.map(row=>row.map((value,j)=>value-colMins[j]));
    const root=result.tree.nodes[0];
    const sum=values=>values.reduce((acc,x)=>acc+x,0)/1000;
    assert.equal(root.rowReduction,sum(rowMins));
    assert.equal(root.columnReduction,sum(colMins));
    if (!root.split) return;
    const zeros=reduced.flatMap((row,i)=>row.flatMap((value,j)=>value===0?[{
        from:rows[i],to:cols[j],penalty:Math.min(...row.filter((_,k)=>k!==j))+
            Math.min(...reduced.filter((_,k)=>k!==i).map(candidate=>candidate[j]))
    }]:[]));
    zeros.sort((a,b)=>b.penalty-a.penalty);
    const {from,to,penalty}=zeros[0];
    assert.deepEqual([root.split.from,root.split.to,root.split.penalty],[from,to,Number.isFinite(penalty)?penalty/1000:null]);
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
        const tours=allTours(input);
        assert.equal(exact.cost,tours.reduce((min,entry)=>Math.min(min,entry.cost),Infinity));
        verifyTrace(input,exact);
        verifyTree(input,exact,tours);
        verifyRootReduction(input,exact);
        cases++;
    }
}
for (const fixture of auditCases) {
    const {name,input}=fixture;
    const exact=solve(input);
    verify(input,exact);
    verifyTrace(input,exact);
    const tours=allTours(input);
    verifyTree(input,exact,tours);
    verifyRootReduction(input,exact);
    verifyCollectionNeutral(input,exact);
    assert(exact.isOptimal,name);
    assert.equal(exact.cost,fixture.cost,name);
    if (fixture.forcedSteps !== undefined) assert.equal(exact.forcedSteps,fixture.forcedSteps,name);
    assert.equal(exact.cost,tours.reduce((min,entry)=>Math.min(min,entry.cost),Infinity),name);
    const initial=solve(input,()=>{},{nodes:0});
    verify(input,initial);
    assert.equal(initial.cost,fixture.initialCost,name);
    assert.equal(exact.initialCost,initial.cost,name);
    if (fixture.initialCost>fixture.cost) assert(exact.improved>0 && exact.pruned>0,name);
    if (fixture.optimalRoutes) {
        for (const path of fixture.optimalRoutes) verify(input,{...exact,path});
        assert.equal(exact.tree.nodes[0].reason,'incumbent-branch-at-equal-bound',name);
        assert(exact.tree.nodes.some(node=>node.reason==='equal-bound-outside-incumbent'),name);
    }
    cases++;
}
const demo={n:4,matrix:[[0,10,15,20],[10,0,35,25],[15,35,0,30],[20,25,30,0]],mode:'tour'};
const demoResult=solve(demo);
assert.equal(demoResult.cost,80);
assert.equal(demoResult.rootBound,70);
assert.deepEqual(demoResult.tree.nodes[0].split,{from:0,to:1,penalty:5,includeBound:80,excludeBound:75});
assert.equal(demoResult.tree.nodes[1].arc.choice,'exclude');
const control={n:3,mode:'tour',matrix:[[0,25,43],[25,0,30],[43,30,0]]};
const controlResult=solve(control);
assert.equal(controlResult.rootBound,85);
assert.equal(controlResult.cost,98);
assert.equal(controlResult.visited,3);
assert.equal(controlResult.forcedSteps,2);
verifyTree(control,controlResult,allTours(control));
const controlTerminal=controlResult.tree.nodes.find(node=>node.path);
assert.deepEqual(controlTerminal.path,[0,1,2,0]);
assert.deepEqual(controlResult.tree.nodes.filter(node=>node.visit===null).map(node=>node.arc),[
    {from:1,to:2,choice:'include'},{from:2,to:0,choice:'include'}
]);
const beforeWitness=solve(control,()=>{},{nodes:1});
assert(!beforeWitness.isOptimal && beforeWitness.timedOut && beforeWitness.forcedSteps===0);
const afterWitness=solve(control,()=>{},{nodes:2});
assert(!afterWitness.isOptimal && afterWitness.timedOut && afterWitness.forcedSteps===2);
assert.equal(afterWitness.tree.nodes.at(-1).totalCost,98);
const stopped=solve(demo,()=>{},{nodes:1});
verify(demo,stopped);assert(stopped.timedOut&&!stopped.isOptimal);
verifyTree(demo,stopped);
assert.equal(stopped.tree.nodes[0].unshownChildren,2);
const expired=solve(demo,()=>{},{ms:0});
verify(demo,expired);
assert(expired.timedOut&&!expired.isOptimal);
assert.equal(expired.visited,0);
verifyTree(demo,expired);
// Each free pair forms a cheap subtour in the relaxation.
const clustered={n:10,mode:'tour',matrix:Array.from({length:10},(_,i)=>
    Array.from({length:10},(_,j)=>Number((i>>1)!==(j>>1))))};
const limited=solve(clustered,()=>{},{nodes:450});
verify(clustered,limited);
assert.equal(limited.visited,450);
assert.equal(limited.cost,5);
assert(limited.timedOut&&!limited.isOptimal);
verifyTree(clustered,limited);
assert(limited.tree.nodes.some(node=>node.unshownChildren>0));
const exhaustive=solve(clustered);
verifyTree(clustered,exhaustive);
verifyCollectionNeutral(clustered,exhaustive);
assert(exhaustive.isOptimal && exhaustive.tree.truncated);
const blank={n:20,matrix:Array.from({length:20},()=>Array(20).fill(0)),mode:'tour'};
const zeroTour=solve(blank);
verify(blank,zeroTour);
assert.equal(zeroTour.cost,0);assert(zeroTour.isOptimal);
assert(zeroTour.visited<=2*blank.n);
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
assert(checkedBounds>0);
assert.deepEqual([...observedDecisions].sort(),['branch','completed','forced','improved','infeasible','pruned']);
console.log(`OK: ${cases} exact cases, ${checkedBounds} admissible bounds, ${checkedTreeNodes} tree nodes, both limits and dimensions 20/21.`);
