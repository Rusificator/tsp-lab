/* TSP Lab: Little's branch-and-bound. A feasible initial route sets the upper bound.
   Costs are scaled by 1000 so pruning compares exact integers. */
'use strict';
(function (scope) {
    const MAX_N = 20, SCALE = 1000, MAX_WEIGHT = 1e9;
    const TRACE_LIMIT = 16, TREE_LIMIT = 300;
    const DECISION_REASONS = {
        branch: 'lower-bound-below-upper-bound',
        pruned: 'lower-bound-at-least-upper-bound',
        equalBranch: 'incumbent-branch-at-equal-bound',
        otherBranch: 'equal-bound-outside-incumbent',
        forced: 'unique-remaining-assignment',
        infeasible: 'empty-row-or-column',
        improved: 'complete-cost-below-upper-bound',
        completed: 'complete-cost-at-least-upper-bound'
    };
    function validate(p) {
        if (!p || !Number.isInteger(p.n) || p.n < 3 || p.n > MAX_N)
            throw new Error(`Размерность должна быть целым числом от 3 до ${MAX_N}.`);
        const {n, matrix, mode = 'tour'} = p;
        if (!['tour', 'path'].includes(mode) || (p.method !== undefined && p.method !== 'exact'))
            throw new Error('Неизвестный режим или метод.');
        if (!Array.isArray(matrix) || matrix.length !== n ||
            matrix.some(r => !Array.isArray(r) || r.length !== n))
            throw new Error('Требуется матрица N×N.');
        const w = matrix.map((row, i) => row.map((v, j) => {
            if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > MAX_WEIGHT ||
                Math.abs(v * SCALE - Math.round(v * SCALE)) > Math.max(1e-7, Number.EPSILON * v * SCALE))
                throw new Error('Введите числа от 0 до 10⁹, не более 3 знаков после точки.');
            if (i === j && v !== 0) throw new Error('Диагональ должна быть нулевой.');
            return Math.round(v * SCALE);
        }));
        const start = mode === 'tour' ? 0 : p.start;
        const end = mode === 'tour' ? 0 : p.end;
        if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < 0 ||
            start >= n || end >= n || (mode === 'path' && start === end))
            throw new Error('Для открытого пути выберите два разных города.');
        return {n, w, mode, start, end};
    }
    function costOf(w, route) {
        let sum = 0;
        for (let k = 1; k < route.length; k++) sum += w[route[k-1]][route[k]];
        return sum;
    }
    function nearest(w, first, end, tour) {
        const n = w.length, path = [first], used = new Set([first]);
        if (!tour) used.add(end);
        while (used.size < n) {
            const a = path[path.length-1];
            let best = -1;
            for (let j = 0; j < n; j++)
                if (!used.has(j) && (best < 0 || w[a][j] < w[a][best])) best = j;
            path.push(best); used.add(best);
        }
        path.push(tour ? first : end);
        return path;
    }
    function improve(w, path) {
        // Recompute all affected costs; reversing asymmetric arcs changes their weights.
        let cost = costOf(w, path);
        for (let pass = 0; pass < 24; pass++) {
            let best = cost, next = null;
            for (let i = 1; i < path.length-2; i++)
                for (let j = i+1; j < path.length-1; j++) {
                    const candidate = path.slice(0,i).concat(path.slice(i,j+1).reverse(), path.slice(j+1));
                    const c = costOf(w, candidate);
                    if (c < best) { best = c; next = candidate; }
                }
            if (!next) break;
            path = next; cost = best;
        }
        return {path, cost};
    }
    // A feasible route only supplies the initial upper bound; search always runs.
    function initialRoute(w, start, end, tour) {
        let best = nearest(w, start, end, tour);
        let c = costOf(w, best);
        if (tour) for (let first = 1; first < w.length; first++) {
            const r = nearest(w, first, first, true);
            r.pop();
            const i = r.indexOf(start);
            const p = r.slice(i).concat(r.slice(0,i), start);
            const v = costOf(w, p);
            if (v < c) { best = p; c = v; }
        }
        return improve(w, best);
    }
    // A negative entry denotes a forbidden arc. Finite reduced entries are nonnegative.
    function reduce(state) {
        const {matrix, rows, baseBound} = state;
        const n = rows.length;
        let rowReduction = 0, columnReduction = 0;
        for (let i = 0; i < n; i++) {
            let min = Infinity;
            for (let j = 0; j < n; j++) if (matrix[i*n+j] >= 0) min = Math.min(min,matrix[i*n+j]);
            if (!Number.isFinite(min)) return {...state,bound:null,rowReduction:null,columnReduction:null};
            rowReduction += min;
            if (min) for (let j = 0; j < n; j++) if (matrix[i*n+j] >= 0) matrix[i*n+j] -= min;
        }
        for (let j = 0; j < n; j++) {
            let min = Infinity;
            for (let i = 0; i < n; i++) if (matrix[i*n+j] >= 0) min = Math.min(min,matrix[i*n+j]);
            if (!Number.isFinite(min)) return {...state,bound:null,rowReduction:null,columnReduction:null};
            columnReduction += min;
            if (min) for (let i = 0; i < n; i++) if (matrix[i*n+j] >= 0) matrix[i*n+j] -= min;
        }
        return {...state,bound:baseBound+rowReduction+columnReduction,rowReduction,columnReduction};
    }

    function chooseZero(matrix, n) {
        let choice = null;
        for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
            if (matrix[i*n+j] !== 0) continue;
            let rowMin = Infinity, colMin = Infinity;
            for (let k = 0; k < n; k++) {
                if (k !== j && matrix[i*n+k] >= 0) rowMin = Math.min(rowMin,matrix[i*n+k]);
                if (k !== i && matrix[k*n+j] >= 0) colMin = Math.min(colMin,matrix[k*n+j]);
            }
            const penalty = rowMin + colMin;
            if (!choice || penalty > choice.penalty) choice = {i,j,penalty};
            if (!Number.isFinite(penalty)) return choice;
        }
        return choice;
    }

    function includeArc(state, i, j) {
        const size = state.rows.length;
        const from = state.rows[i], to = state.cols[j];
        const rows = state.rows.filter((_,index)=>i!==index);
        const cols = state.cols.filter((_,index)=>j!==index);
        const next = state.next.slice(), prev = state.prev.slice();
        next[from] = to;
        prev[to] = from;
        const matrix = new Float64Array(rows.length ** 2);
        let index = 0;
        for (let r = 0; r < size; r++) if (r !== i) {
            for (let c = 0; c < size; c++) if (c !== j) matrix[index++] = state.matrix[r*size+c];
        }
        // Until one chain spans all cities, its last city cannot link back to its first.
        if (rows.length > 1) {
            let head = from, tail = to;
            while (prev[head] !== -1) head = prev[head];
            while (next[tail] !== -1) tail = next[tail];
            matrix[rows.indexOf(tail)*cols.length+cols.indexOf(head)] = -1;
        }
        return {rows,cols,matrix,next,prev};
    }

    function restrictArc(state, i, j, include) {
        if (include) return reduce({...includeArc(state,i,j),baseBound:state.bound});
        const matrix = state.matrix.slice();
        matrix[i*state.rows.length+j] = -1;
        return reduce({rows:state.rows,cols:state.cols,matrix,next:state.next,prev:state.prev,baseBound:state.bound});
    }

    function forcedColumn({rows,matrix}) {
        if (rows.length === 1) return matrix[0] >= 0 ? 0 : null;
        if (rows.length !== 2) return null;
        const diagonal = matrix[0] >= 0 && matrix[3] >= 0;
        const cross = matrix[1] >= 0 && matrix[2] >= 0;
        return diagonal === cross ? null : diagonal ? 0 : 1;
    }

    function priorityQueue() {
        const heap = [];
        const before = (a,b) => a.bound === b.bound ? a.order < b.order : (a.bound ?? Infinity) < (b.bound ?? Infinity);
        return {
            get length() { return heap.length; },
            push(item) {
                let i = heap.length;
                heap.push(item);
                while (i > 0) {
                    const p = (i - 1) >> 1;
                    if (!before(item,heap[p])) break;
                    heap[i] = heap[p];
                    i = p;
                }
                heap[i] = item;
            },
            pop() {
                const first = heap[0], last = heap.pop();
                if (heap.length) {
                    let i = 0;
                    while (2*i+1 < heap.length) {
                        let child = 2*i+1;
                        if (child+1 < heap.length && before(heap[child+1],heap[child])) child++;
                        if (!before(heap[child],last)) break;
                        heap[i] = heap[child];
                        i = child;
                    }
                    heap[i] = last;
                }
                return first;
            }
        };
    }

    function solve(input, progress = () => {}, limits = {}) {
        const {n,w,mode,start,end} = validate(input);
        const began = performance.now(), tour = mode === 'tour';
        const deadline = began + (limits.ms ?? 10000);
        const nodeLimit = limits.nodes ?? 1_000_000;
        let best = initialRoute(w,start,end,tour);
        const initialCost = best.cost, trace = [], treeNodes = [];
        const treeLimit = input.collectTree === false ? 0 : TREE_LIMIT;
        const recordLimit = Math.max(TRACE_LIMIT, treeLimit);
        let visited = 0, pruned = 0, improved = 0, order = 0, forcedSteps = 0;
        let witness = null, interrupted = false;
        const cities = Array.from({length:n},(_,i)=>i);
        const rows = cities.filter(i=>tour || i!==end), cols = cities.filter(j=>tour || j!==start);
        const next = Array(n).fill(-1), prev = Array(n).fill(-1);
        // U can change only when the search first constructs a full route.
        // Until that happens, keep the equal-bound branch containing the initial route.
        const incumbentNext = Array(n).fill(-1);
        for (let i=1; i<best.path.length; i++) incumbentNext[best.path[i-1]] = best.path[i];
        // A fixed zero-cost end → start arc turns the open path into a cycle.
        if (!tour) { next[end] = start; prev[start] = end; }
        const matrix = Float64Array.from(rows.flatMap(i=>cols.map(j=>i===j || (!tour && i===start && j===end) ? -1 : w[i][j])));
        const root = reduce({rows,cols,matrix,next,prev,baseBound:0,parentId:null,depth:0,arc:null,order:order++,history:'',visits:'',compatible:true});
        const queue = priorityQueue();
        function enqueue(state) {
            // Large frontiers keep the decisions needed to reconstruct a matrix on demand.
            const discard = state.bound === null || state.bound > best.cost || (state.bound === best.cost && !state.compatible);
            if (discard || queue.length >= 1024) {
                const {matrix,rows,cols,next,prev,...record} = state;
                if (discard) record.history = record.visits = '';
                queue.push(record);
            } else queue.push(state);
        }
        function restore(history, beforeStep = () => {}) {
            let state = root;
            for (const code of history) {
                const key = code.charCodeAt(0);
                const from = Math.floor(key / (2*n)), to = (key >> 1) % n;
                const include = key % 2 === 0;
                beforeStep(state,{from,to,choice:include?'include':'exclude'});
                state = restrictArc(state,state.rows.indexOf(from),state.cols.indexOf(to),include);
            }
            return state;
        }
        queue.push(root);
        const units = value => value === null ? null : value/SCALE;
        const snapshots = state => ({
            reduced: {rows:state.rows,cols:state.cols,values:Array.from(state.matrix,v=>v<0?null:units(v))},
            included: state.next.flatMap((to,from)=>to<0?[]:[{from,to,virtual:!tour&&from===end}])
        });
        function makeStep(state, arc, upperBound, decision, extra = {}) {
            const {bound,baseBound,rowReduction,columnReduction} = state;
            return {arc,path:null,totalCost:null,bound:units(bound),upperBound:units(upperBound),
                baseBound:units(baseBound),rowReduction:units(rowReduction),columnReduction:units(columnReduction),
                split:null,decision,reason:DECISION_REASONS[decision],...extra};
        }
        function splitState(state) {
            const {i,j,penalty} = chooseZero(state.matrix,state.rows.length);
            const from = state.rows[i], to = state.cols[j];
            const include = restrictArc(state,i,j,true), exclude = restrictArc(state,i,j,false);
            return {key:2*(from*n+to), include, exclude, split:{from,to,penalty:units(Number.isFinite(penalty)?penalty:null),
                includeBound:units(include.bound),excludeBound:units(exclude.bound)}};
        }
        function finish(state, entry, id, upperBound, record) {
            const events = [];
            let parentId = id, depth = entry.depth, index = 0;
            while (state.rows.length) {
                if (performance.now() >= deadline) { interrupted = true; break; }
                const column = forcedColumn(state);
                const arc = {from:state.rows[0],to:state.cols[column],choice:'include'};
                state = restrictArc(state,0,column,true);
                forcedSteps++;
                let decision = 'forced', path = null, totalCost = null;
                if (!state.rows.length) {
                    path = [start];
                    while (path.length < n) path.push(state.next[path.at(-1)]);
                    if (tour) path.push(start);
                    totalCost = costOf(w,path);
                    decision = totalCost < upperBound ? 'improved' : 'completed';
                    if (decision === 'improved') improved++;
                    best = {path,cost:totalCost};
                }
                const eventId = `${id}.${++index}`;
                if (record) events.push({id:eventId,parentId,depth:++depth,visit:null,
                    ...makeStep(state,arc,upperBound,decision,{...snapshots(state),path,totalCost:units(totalCost)}),
                    unshownChildren:0});
                parentId = eventId;
            }
            if (interrupted && events.length) events.at(-1).unshownChildren = 1;
            return events;
        }
        const recorded = new Map();

        while (!interrupted && queue.length && visited < nodeLimit && performance.now() < deadline) {
            const entry = queue.pop(), id = ++visited;
            const {bound, parentId, depth, arc, history, visits, compatible} = entry;
            const upperBound = best.cost;
            let step, events = [];
            if (bound === null || bound > upperBound || (bound === upperBound && (witness || !compatible))) {
                const decision = bound === null ? 'infeasible' : 'pruned';
                if (id <= recordLimit) step = makeStep(entry,arc,upperBound,decision,bound===upperBound&&!witness?{reason:DECISION_REASONS.otherBranch}:{});
                pruned++;
            } else {
                const state = entry.matrix ? entry : restore(history);
                if (forcedColumn(state) !== null) {
                    step = makeStep(state,arc,upperBound,'forced',id<=recordLimit||treeLimit ? snapshots(state):{});
                    events = finish(state,entry,id,upperBound,Boolean(treeLimit));
                    if (!interrupted) witness = {entry,node:{id,parentId,depth,visit:id,...step,unshownChildren:0},events};
                } else {
                    const {key,include,exclude,split} = splitState(state);
                    const {from,to} = split;
                    const follows = incumbentNext[from] === to;
                    const common = {parentId:id,depth:depth+1,visits:treeLimit?visits+String.fromCharCode(id&1023,id>>10):''};
                    enqueue({...include,...common,compatible:compatible&&follows,arc:{from,to,choice:'include'},
                        order:order++,history:history+String.fromCharCode(key)});
                    enqueue({...exclude,...common,compatible:compatible&&!follows,arc:{from,to,choice:'exclude'},
                        order:order++,history:history+String.fromCharCode(key+1)});
                    if (id <= recordLimit) step = makeStep(entry,arc,upperBound,'branch',{split,...(bound===upperBound?{reason:DECISION_REASONS.equalBranch}:{})});
                }
            }
            if (id <= recordLimit) {
                if (id <= TRACE_LIMIT) trace.push(step);
                if (id <= treeLimit) {
                    if (parentId !== null) recorded.get(parentId).unshownChildren--;
                    const node = {id,parentId,depth,visit:id,...step,
                        unshownChildren:step.decision==='branch'?2:Number(interrupted&&!events.length)};
                    recorded.set(id,node);
                    treeNodes.push(node,...events);
                }
            }
            if (id % 4096 === 0) progress({visited,pruned,bestCost:best.cost/SCALE,time:(performance.now()-began)/1000});
        }
        const stopped = interrupted || queue.length > 0;
        const truncated = visited > treeLimit;
        const solutionChain = [];
        if (treeLimit && truncated && witness) {
            let parentId = null, incoming = null, depth = 0;
            restore(witness.entry.history,(state,outgoing)=>{
                const {split} = splitState(state);
                const at = 2*depth;
                const id = witness.entry.visits.charCodeAt(at) + 1024*witness.entry.visits.charCodeAt(at+1);
                const reason = state.bound===initialCost?DECISION_REASONS.equalBranch:DECISION_REASONS.branch;
                solutionChain.push({id,parentId,depth,visit:id,...makeStep(state,incoming,initialCost,'branch',{split,reason}),unshownChildren:0});
                parentId = id; incoming = outgoing; depth++;
            });
            solutionChain.push(witness.node,...witness.events);
        }
        return {
            path:best.path, cost:best.cost/SCALE, n, mode, method:'exact',
            time:(performance.now()-began)/1000,
            isOptimal:!stopped, timedOut:stopped,
            rootBound:units(root.bound), initialCost:initialCost/SCALE,
            visited,pruned,improved,forcedSteps,trace,
            tree:treeLimit ? {
                nodes:treeNodes, displayedNodes:treeNodes.length, recordedVisits:Math.min(visited,treeLimit),
                totalVisited:visited, truncated, solutionChain
            } : null
        };
    }
    const api = {validate,solve};
    if (typeof module !== 'undefined') module.exports = api;
    else scope.TSPSolver = api;
})(typeof self !== 'undefined' ? self : globalThis);
