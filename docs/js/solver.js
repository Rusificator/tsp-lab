/* TSP Lab: exact branch-and-bound. A feasible initial route sets the upper bound.
   Costs are scaled by 1000 so pruning compares exact integers. */
'use strict';
(function (scope) {
    const MAX_N = 20, SCALE = 1000, MAX_WEIGHT = 1e9;
    const TRACE_LIMIT = 16, TREE_LIMIT = 300;
    const DECISION_REASONS = {
        branch: 'lower-bound-below-upper-bound',
        pruned: 'lower-bound-at-least-upper-bound',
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
    function solve(input, progress = () => {}, limits = {}) {
        const {n,w,mode,start,end} = validate(input);
        const began = performance.now(), tour = mode === 'tour';
        const deadline = began + (limits.ms ?? 10000);
        const nodeLimit = limits.nodes ?? 1_000_000;
        let best = initialRoute(w,start,end,tour);
        const initialCost = best.cost, trace = [], treeNodes = [];
        const treeLimit = input.collectTree === false ? 0 : TREE_LIMIT;
        const recordLimit = Math.max(TRACE_LIMIT, treeLimit);
        let visited = 0, pruned = 0, improved = 0, stopped = false;
        const used = Array(n).fill(false), path = [start];
        used[start] = true;
        const order = w.map(row => Array.from({length:n},(_,j)=>j)
            .sort((a,b)=>row[a]-row[b] || a-b));

        // Every vertex that still needs an outgoing arc contributes its cheapest
        // admissible arc. Ignoring collisions of destinations yields a lower bound.
        function lowerBound(current, cost, remaining) {
            let lb = cost;
            for (let i = 0; i < n; i++) {
                if (i !== current && (used[i] || (!tour && i === end))) continue;
                let min = Infinity;
                for (const j of order[i]) {
                    if (i === j) continue;
                    if (!used[j] && !(i === current && !tour && j === end && remaining > 1) ||
                        (tour && i !== current && j === start)) { min = w[i][j]; break; }
                }
                lb += min;
            }
            return lb;
        }
        const rootBound = lowerBound(start,0,n-1);
        function recordVisit(id, parentId, cost, bound, upperBound, decision, returnCost = null) {
            const prefix = {path:path.slice(),cost:cost/SCALE,bound:bound/SCALE};
            if (id <= TRACE_LIMIT) {
                const traceDecision = {branch:'branch',pruned:'prune',improved:'improve',completed:'prune'};
                trace.push({...prefix,decision:traceDecision[decision]});
            }
            if (id > treeLimit) return;

            const remaining = n - path.length;
            // Each recorded child removes one of the parent's eligible, yet unshown, transitions.
            if (parentId !== null) treeNodes[parentId - 1].unshownChildren--;
            treeNodes.push({
                id, parentId, depth:path.length - 1, visit:id, ...prefix,
                upperBound:upperBound/SCALE, decision, reason:DECISION_REASONS[decision],
                totalCost:remaining === 0 ? bound/SCALE : null,
                returnCost:returnCost === null ? null : returnCost/SCALE,
                unshownChildren:decision === 'branch' ? remaining - Number(!tour && remaining > 1) : 0
            });
        }
        function search(current, cost, parentId = null) {
            if (stopped) return;
            if (visited >= nodeLimit || performance.now() >= deadline) { stopped = true; return; }
            const id = ++visited;
            if (visited % 4096 === 0) progress({visited,pruned,bestCost:best.cost/SCALE,time:(performance.now()-began)/1000});
            const remaining = n-path.length;
            if (!remaining) {
                const returnCost = tour ? w[current][start] : null;
                const total = cost + (returnCost ?? 0);
                const upperBound = best.cost;
                const improves = total < upperBound;
                if (improves) {
                    best = {cost:total,path:tour?path.concat(start):path.slice()};
                    improved++;
                }
                if (id <= recordLimit) recordVisit(id,parentId,cost,total,upperBound,improves?'improved':'completed',returnCost);
                return;
            }
            const bound = lowerBound(current,cost,remaining);
            if (bound >= best.cost) {
                pruned++;
                if (id <= recordLimit) recordVisit(id,parentId,cost,bound,best.cost,'pruned');
                return;
            }
            if (id <= recordLimit) recordVisit(id,parentId,cost,bound,best.cost,'branch');
            for (const j of order[current]) {
                if (used[j] || (!tour && j === end && remaining > 1)) continue;
                used[j]=true; path.push(j);
                search(j,cost+w[current][j],id);
                path.pop(); used[j]=false;
                if (stopped) break;
            }
        }
        search(start,0);
        return {
            path:best.path, cost:best.cost/SCALE, n, mode, method:'exact',
            time:(performance.now()-began)/1000,
            isOptimal:!stopped, timedOut:stopped,
            rootBound:rootBound/SCALE, initialCost:initialCost/SCALE,
            visited,pruned,improved,trace,
            tree:treeLimit ? {
                nodes:treeNodes, displayedNodes:treeNodes.length, totalVisited:visited, truncated:treeNodes.length < visited
            } : null
        };
    }
    const api = {validate,solve};
    if (typeof module !== 'undefined') module.exports = api;
    else scope.TSPSolver = api;
})(typeof self !== 'undefined' ? self : globalThis);
