// ============================================================
// script.js — TSP-клиент: persistent matrix, вкладки и два графа
// ============================================================
'use strict';

const MAX_N = 20;
const MIN_N = 3;
const LEGACY_MATRIX_SIZES = [15, 40];
const STORAGE_MATRIX = 'tsp.matrix.v3';
const STORAGE_N = 'tsp.n.v3';

const engine = new URLSearchParams(location.search).get('engine') === 'php' ? 'php' : 'worker';
const DEMO = [[0,10,15,20],[10,0,35,25],[15,35,0,30],[20,25,30,0]];
let n = 4;
let symmetric = true;
let job = null;
let currentResult = null;
let matrixStore = createEmptyStore();
let matrix = [];
let activeTask = 'tour';

let network = null;
let nodesDS = null;
let edgesDS = null;
let pathNetwork = null;
let pathNodesDS = null;
let pathEdgesDS = null;

let currentRoute = null;
let currentView = 'all';

const timerState = {
    tour: { interval: null, startedAt: 0 },
    path: { interval: null, startedAt: 0 }
};


// ---------- DOM ----------
const nInput = document.getElementById('n');
const symmetricInput = document.getElementById('symmetric');
const demoBtn = document.getElementById('demoBtn');
const cancelBtn = document.getElementById('cancelBtn');
const matrixError = document.getElementById('matrixError');
const matrixHintBtn = document.getElementById('matrixHintBtn');
const matrixHint = document.getElementById('matrixHint');
const matrixHintClose = document.getElementById('matrixHintClose');
const nUpBtn = document.getElementById('nUpBtn');
const nDownBtn = document.getElementById('nDownBtn');
const randomBtn = document.getElementById('randomBtn');
const resetBtn = document.getElementById('resetBtn');
const solveBtn = document.getElementById('solveBtn');
const solvePathBtn = document.getElementById('solvePathBtn');
const matrixContainer = document.getElementById('matrix-container');
const matrixScrollHint = document.getElementById('matrixScrollHint');
const matrixResizeObserver = new ResizeObserver(() => {
    const scrolls = matrixContainer.scrollWidth > matrixContainer.clientWidth;
    matrixScrollHint.classList.toggle('hidden', !scrolls);
    matrixContainer.classList.toggle('matrix-overflow', scrolls);
});
matrixResizeObserver.observe(matrixContainer);

const tourTabBtn = document.getElementById('tourTabBtn');
const pathTabBtn = document.getElementById('pathTabBtn');
const pathConfig = document.getElementById('pathConfig');
const tourWorkspace = document.getElementById('tourWorkspace');
const pathWorkspace = document.getElementById('pathWorkspace');

const resultSection = document.getElementById('result-section');
const resultDiv = document.getElementById('result');
const tourResultStats = document.getElementById('tourResultStats');
const tourResultAnchor = document.getElementById('tourResultAnchor');
const pathResultSection = document.getElementById('path-result-section');
const pathResultTitle = document.getElementById('pathResultTitle');
const pathResultDiv = document.getElementById('path-result');
const pathResultStats = document.getElementById('pathResultStats');

const tourStopwatch = document.getElementById('tourStopwatch');
const tourStopwatchValue = document.getElementById('tourStopwatchValue');
const pathStopwatch = document.getElementById('pathStopwatch');
const pathStopwatchLabel = document.getElementById('pathStopwatchLabel');
const pathStopwatchValue = document.getElementById('pathStopwatchValue');

const startInput = document.getElementById('startCity');
const endInput = document.getElementById('endCity');
const startPicker = document.querySelector('[data-city-picker="start"]');
const endPicker = document.querySelector('[data-city-picker="end"]');

const graphDiv = document.getElementById('graph');
const pathGraphDiv = document.getElementById('pathGraph');
const pathGraphSection = document.getElementById('path-graph-section');
const pathGraphTitle = document.getElementById('pathGraphTitle');
const mainGraphTitle = document.getElementById('mainGraphTitle');
const mainGraphHint = document.getElementById('mainGraphHint');
const mainFullscreenTitle = document.getElementById('mainFullscreenTitle');
const pathFullscreenTitle = document.getElementById('pathFullscreenTitle');
const viewAllBtn = document.getElementById('viewAllBtn');
const viewOptimalBtn = document.getElementById('viewOptimalBtn');
const graphPhysics = document.getElementById('graphPhysics');
const pathGraphPhysics = document.getElementById('pathGraphPhysics');

const resetModal = document.getElementById('resetModal');
const confirmResetYes = document.getElementById('confirmResetYes');
const confirmResetNo = document.getElementById('confirmResetNo');

const mainGraphFrame = document.getElementById('mainGraphFrame');
const pathGraphFrame = document.getElementById('pathGraphFrame');
const mainFullscreenBtn = document.getElementById('mainFullscreenBtn');
const pathFullscreenBtn = document.getElementById('pathFullscreenBtn');
const mainFullscreenBack = document.getElementById('mainFullscreenBack');
const pathFullscreenBack = document.getElementById('pathFullscreenBack');
const mainFindGraphBtn = document.getElementById('mainFindGraphBtn');
const pathFindGraphBtn = document.getElementById('pathFindGraphBtn');

// ============================================================
//  МАТРИЦА И LOCALSTORAGE
// ============================================================
function createEmptyStore(size = MAX_N) {
    return Array.from({ length: size }, () => Array(size).fill(0));
}

function validWeight(v) {
    return typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1e9 &&
        Math.abs(v*1000-Math.round(v*1000)) <= Math.max(1e-7, Number.EPSILON*v*1000);
}
function loadDemo() {
    n = DEMO.length;
    for(let i=0;i<n;i++) for(let j=0;j<n;j++) matrixStore[i][j]=DEMO[i][j];
    symmetric = true;
    // Restore the symmetry invariant for hidden rows as well.
    for(let i=0;i<MAX_N;i++) for(let j=i+1;j<MAX_N;j++) matrixStore[j][i]=matrixStore[i][j];
    symmetricInput.checked = true;
}
function loadState() {
    try {
        const raw = localStorage.getItem(STORAGE_MATRIX) || localStorage.getItem('tsp.matrix.v2');
        const saved = JSON.parse(raw);
        if (Array.isArray(saved) && (saved.length === MAX_N || LEGACY_MATRIX_SIZES.includes(saved.length)) &&
            saved.every(row => Array.isArray(row) && row.length === saved.length)) {
            // Preserve legacy cells outside the editable range until an explicit reset.
            matrixStore = createEmptyStore(Math.max(MAX_N, saved.length));
            saved.forEach((row,i) => row.forEach((v,j) => {
                matrixStore[i][j] = i===j ? 0 : validWeight(v) ? v : null;
            }));
            const savedN = Number(localStorage.getItem(STORAGE_N) || localStorage.getItem('tsp.n.v2'));
            n = Number.isInteger(savedN) && savedN >= MIN_N ? Math.min(savedN, MAX_N) : 4;
            symmetric = localStorage.getItem('tsp.symmetric.v3') !== 'false';
            if (symmetric) for(let i=0;i<MAX_N;i++) for(let j=i+1;j<MAX_N;j++) matrixStore[j][i]=matrixStore[i][j];
        } else loadDemo();
    } catch (_) { loadDemo(); }
    symmetricInput.checked = symmetric;
}
function persistState() {
    try {
        localStorage.setItem(STORAGE_MATRIX, JSON.stringify(matrixStore));
        localStorage.setItem(STORAGE_N, String(n));
        localStorage.setItem('tsp.symmetric.v3', String(symmetric));
    } catch (_) { /* Keep working in memory when storage is unavailable. */ }
}

function syncVisibleMatrix() {
    matrix = matrixStore.slice(0, n).map(row => row.slice(0, n));
}

function setN(nextN) {
    const value = Math.max(MIN_N, Math.min(MAX_N, Math.trunc(Number(nextN) || n)));
    if (value === n) { nInput.value=String(n); return; }

    n = value;
    persistState();
    invalidateAllSolutions();
    renderForDimension();
}

function renderForDimension() {
    syncVisibleMatrix();
    nInput.value = String(n);
    nUpBtn.disabled = n >= MAX_N;
    nDownBtn.disabled = n <= MIN_N;

    renderMatrix();
    matrixError.textContent = "";
    populateCityPickers();
    rebuildGraph();
}

function renderMatrix() {
    const cellWidth = n > 6 ? '4.75rem' : '2.3rem';
    let html = `<table class="matrix-table" style="--matrix-width: calc(${cellWidth} * ${n} + 1.5rem)"><thead><tr><th class="matrix-corner"></th>`;
    for (let j = 0; j < n; j++) html += `<th class="matrix-col-head" scope="col">${j + 1}</th>`;
    html += '</tr></thead><tbody>';

    for (let i = 0; i < n; i++) {
        html += `<tr><th class="matrix-row-head" scope="row">${i + 1}</th>`;
        for (let j = 0; j < n; j++) {
            if (i === j) {
                html += '<td><input type="number" class="cell readonly" value="0" readonly tabindex="-1" aria-label="Диагональ, значение 0"></td>';
            } else {
                html += `<td><input type="number" inputmode="decimal" class="cell" data-i="${i}" data-j="${j}" value="${matrixStore[i][j] ?? ''}" min="0" max="1000000000" step="0.001" aria-invalid="${!validWeight(matrixStore[i][j])}" aria-label="Расстояние из города ${i + 1} в город ${j + 1}"></td>`;
            }
        }
        html += '</tr>';
    }
    html += '</tbody></table>';
    if (matrixContainer.firstElementChild) matrixResizeObserver.unobserve(matrixContainer.firstElementChild);
    matrixContainer.innerHTML = html;
    matrixResizeObserver.observe(matrixContainer.firstElementChild);

    matrixContainer.querySelectorAll('input.cell:not(.readonly)').forEach(input => {
        input.addEventListener('input', event => {
            const i = Number(event.target.dataset.i);
            const j = Number(event.target.dataset.j);
            const value = event.target.valueAsNumber;
            const valid = validWeight(value);
            matrixStore[i][j] = valid ? value : null;
            event.target.setAttribute('aria-invalid', String(!valid));
            if (symmetric) {
                matrixStore[j][i] = matrixStore[i][j];
                const mirror = matrixContainer.querySelector(`input[data-i="${j}"][data-j="${i}"]`);
                if (mirror) {
                    mirror.value = valid ? String(value) : '';
                    mirror.setAttribute('aria-invalid', String(!valid));
                }
            }
            persistState();
            syncVisibleMatrix();
            invalidateAllSolutions();
            rebuildGraph();
        });
    });
}

nUpBtn.addEventListener('click', () => setN(n + 1));
nDownBtn.addEventListener('click', () => setN(n - 1));
nInput.addEventListener('change', () => setN(nInput.valueAsNumber));
nInput.addEventListener('keydown', event => {
    if (event.key === 'ArrowUp') {
        event.preventDefault();
        setN(n + 1);
    }
    if (event.key === 'ArrowDown') {
        event.preventDefault();
        setN(n - 1);
    }
});

function setMatrixHint(open) {
    if (!open && matrixHint.contains(document.activeElement)) matrixHintBtn.focus();
    matrixHintBtn.setAttribute('aria-expanded', String(open));
    matrixHint.inert = !open;
}

matrixHintBtn.addEventListener('click', () => setMatrixHint(matrixHint.inert));
matrixHintClose.addEventListener('click', () => setMatrixHint(false));
document.getElementById('matrix-section').addEventListener('keydown', event => {
    if (event.key === 'Escape' && !matrixHint.inert) setMatrixHint(false);
});

demoBtn.addEventListener('click', () => {
    invalidateAllSolutions();
    loadDemo(); persistState(); renderForDimension();
});
symmetricInput.addEventListener('change', () => {
    symmetric=symmetricInput.checked;
    if(symmetric) for(let i=0;i<MAX_N;i++) for(let j=i+1;j<MAX_N;j++)
        matrixStore[j][i]=matrixStore[i][j];
    invalidateAllSolutions(); persistState(); renderForDimension();
});
randomBtn.addEventListener('click', () => {
    for (let i=0;i<n;i++) for(let j=0;j<n;j++) {
        if(i===j) matrixStore[i][j]=0;
        else if(!symmetric || i<j) matrixStore[i][j]=Math.floor(Math.random()*90)+10;
        else matrixStore[i][j]=matrixStore[j][i];
    }
    persistState(); invalidateAllSolutions(); renderForDimension();
});

// ============================================================
//  ВКЛАДКИ ЗАДАЧИ
// ============================================================
function setActiveTask(task) {
    if(job && job.kind !== task) cancelJob(true);
    const nextTask = task === 'path' ? 'path' : 'tour';
    if (activeTask !== nextTask) searchTrees[activeTask].pause();
    activeTask = nextTask;
    const isTour = activeTask === 'tour';

    tourTabBtn.classList.toggle('active', isTour);
    pathTabBtn.classList.toggle('active', !isTour);
    tourTabBtn.setAttribute('aria-selected', String(isTour));
    pathTabBtn.setAttribute('aria-selected', String(!isTour));

    tourWorkspace.classList.toggle('hidden', !isTour);
    pathWorkspace.classList.toggle('hidden', isTour);
    pathConfig.classList.toggle('hidden', isTour);
    solveBtn.classList.toggle('hidden', !isTour);
    solvePathBtn.classList.toggle('hidden', isTour);

    closeAllCityPickers();

    requestAnimationFrame(() => {
        if (isTour) {
            network?.redraw();
            if(network) resetViewport(network,mainFindGraphBtn);
        } else {
            pathNetwork?.redraw();
        }
        searchTrees[activeTask].redraw();
    });
}

tourTabBtn.addEventListener('click', () => setActiveTask('tour'));
pathTabBtn.addEventListener('click', () => setActiveTask('path'));

// ============================================================
//  СОБСТВЕННЫЕ ТЁМНЫЕ ВЫПАДАЮЩИЕ СПИСКИ ГОРОДОВ
// ============================================================
function populateCityPickers() {
    const oldStart = Math.min(Number(startInput.value) || 0, n - 1);
    let oldEnd = Math.min(Number(endInput.value), n - 1);
    if (!Number.isInteger(oldEnd) || oldEnd < 0) oldEnd = n - 1;
    if (oldStart === oldEnd) oldEnd = oldStart === n - 1 ? 0 : n - 1;

    startInput.value = String(oldStart);
    endInput.value = String(oldEnd);
    renderCityPicker(startPicker, startInput, oldStart);
    renderCityPicker(endPicker, endInput, oldEnd);
}

function renderCityPicker(picker, input, selected) {
    const valueNode = picker.querySelector('.city-picker__value');
    const menu = picker.querySelector('.city-picker__menu');
    const trigger = picker.querySelector('.city-picker__trigger');

    valueNode.textContent = `Город ${selected + 1}`;
    menu.innerHTML = '';

    for (let i = 0; i < n; i++) {
        const option = document.createElement('button');
        option.type = 'button';
        option.className = 'city-picker__option';
        option.setAttribute('role', 'option');
        option.setAttribute('aria-selected', String(i === selected));
        option.dataset.value = String(i);
        option.textContent = `Город ${i + 1}`;
        if (i === selected) option.classList.add('selected');

        option.addEventListener('click', () => {
            input.value = String(i);
            valueNode.textContent = `Город ${i + 1}`;
            renderCityPicker(picker, input, i);
            closeCityPicker(picker);
            invalidatePathSolution();
        });

        menu.appendChild(option);
    }

    if (!trigger.dataset.bound) {
        trigger.dataset.bound = '1';
        trigger.addEventListener('click', event => {
            event.stopPropagation();
            const shouldOpen = menu.classList.contains('hidden');
            closeAllCityPickers();
            if (shouldOpen) openCityPicker(picker);
        });
    }
}

function openCityPicker(picker) {
    picker.classList.add('open');
    picker.querySelector('.city-picker__menu').classList.remove('hidden');
    picker.querySelector('.city-picker__trigger').setAttribute('aria-expanded', 'true');
}

function closeCityPicker(picker) {
    picker.classList.remove('open');
    picker.querySelector('.city-picker__menu').classList.add('hidden');
    picker.querySelector('.city-picker__trigger').setAttribute('aria-expanded', 'false');
}

function closeAllCityPickers() {
    [startPicker, endPicker].forEach(closeCityPicker);
}

document.addEventListener('click', event => {
    if (!event.target.closest('.city-picker')) closeAllCityPickers();
});

// ============================================================
//  СБРОС И ИНВАЛИДАЦИЯ РЕЗУЛЬТАТОВ
// ============================================================
resetBtn.addEventListener('click', openResetModal);
confirmResetNo.addEventListener('click', closeResetModal);
confirmResetYes.addEventListener('click', () => {
    matrixStore = createEmptyStore();
    persistState();
    invalidateAllSolutions();
    renderForDimension();
    closeResetModal();
});
resetModal.addEventListener('click', event => {
    if (event.target === resetModal) closeResetModal();
});

function openResetModal() {
    resetModal.classList.remove('hidden');
    document.body.classList.add('modal-open');
    confirmResetNo.focus();
}

function closeResetModal() {
    resetModal.classList.add('hidden');
    document.body.classList.remove('modal-open');
}

function invalidateAllSolutions() {
    cancelJob(false);
    matrixError.textContent = '';
    resetTourGraphView();
    resultSection.classList.add('hidden');
    tourResultStats.replaceChildren();
    tourStopwatch.classList.add('hidden');
    stopTimer('tour');
    searchTrees.tour.setResult(null);
    invalidatePathSolution();
}

function invalidatePathSolution() {
    if (job?.kind === 'path') cancelJob(false);
    matrixError.textContent = '';
    pathResultSection.classList.add('hidden');
    pathResultStats.replaceChildren();
    pathGraphSection.classList.add('hidden');
    pathStopwatch.classList.add('hidden');
    stopTimer('path');
    searchTrees.path.setResult(null);
}

// ============================================================
//  ГРАФЫ VIS-NETWORK
// ============================================================
function graphOptions() {
    return {
        physics: {
            enabled: graphPhysics.checked,
            solver: 'repulsion',
            repulsion: { nodeDistance: 105, centralGravity: 0.22, damping: 0.35 },
            minVelocity: 0.03,
            stabilization: { enabled: false }
        },
        layout: { improvedLayout: false },
        autoResize: true,
        nodes: {
            shape: 'circle',
            widthConstraint: { minimum: 34 },
            margin: 7,
            color: {
                background: '#112a3d',
                border: '#69ddf0',
                highlight: { background: '#1b4259', border: '#a5eff9' },
                hover: { background: '#1b4259', border: '#a5eff9' }
            },
            font: { color: '#e1f9ff', size: 17, face: 'Segoe UI' },
            borderWidth: 1.6
        },
        edges: {
            // Edge weights and the density of the graph must not pull nodes together.
            physics: false,
            color: { color: 'rgba(160,180,200,0.25)', highlight: '#42dcff', hover: '#42dcff' },
            width: 1,
            font: { color: '#8a8aa3', size: 11, strokeWidth: 0, align: 'middle' },
            smooth: false
        },
        interaction: {
            hover: true,
            dragNodes: true,
            dragView: true,
            zoomView: true,
            tooltipDelay: 200,
            zoomSpeed: 0.55
        }
    };
}

function initNetwork() {
    nodesDS = new vis.DataSet([]);
    edgesDS = new vis.DataSet([]);
    network = new vis.Network(graphDiv, { nodes: nodesDS, edges: edgesDS }, graphOptions());
    installViewportGuard(network, mainFindGraphBtn);
    bindCanvasZoom(mainGraphFrame, () => network);
    network.on('beforeDrawing', drawTourCost);
    limitGraphSimulation(network);
}

function initPathNetwork() {
    pathNodesDS = new vis.DataSet([]);
    pathEdgesDS = new vis.DataSet([]);
    pathNetwork = new vis.Network(pathGraphDiv, { nodes: pathNodesDS, edges: pathEdgesDS }, graphOptions());
    installViewportGuard(pathNetwork, pathFindGraphBtn);
    bindCanvasZoom(pathGraphFrame, () => pathNetwork);
    limitGraphSimulation(pathNetwork);
}

function limitGraphSimulation(net) {
    let timer;
    net.on('startStabilizing', () => {
        clearTimeout(timer);
        timer = setTimeout(() => net.stopSimulation(), 3000);
    });
    net.on('stabilized', () => clearTimeout(timer));
}

function setGraphPhysics(enabled) {
    graphPhysics.checked = pathGraphPhysics.checked = enabled;
    for (const [net, nodes] of [[network, nodesDS], [pathNetwork, pathNodesDS]]) {
        if (!net) continue;
        net.setOptions({ physics: { enabled } });
        if (!enabled) {
            for (const {id, x, y} of nodes.get()) net.moveNode(id, x, y);
        }
    }
    if (!enabled && activeTask === 'tour') resetViewport(network, mainFindGraphBtn);
    if (!enabled && activeTask === 'path') resetViewport(pathNetwork, pathFindGraphBtn);
}

for (const checkbox of [graphPhysics, pathGraphPhysics]) {
    checkbox.addEventListener('change', () => setGraphPhysics(checkbox.checked));
}

function positionNodes(ids, aspectRatio = 1) {
    const radius = Math.max(115, 30 * ids.length);
    return ids.map((id, i) => {
        const angle = 2 * Math.PI * i / ids.length - Math.PI / 2;
        // vis-network parses initial coordinates as integers.
        return { id, label: String(id + 1), x: Math.round(radius * Math.cos(angle)), y: Math.round(radius * aspectRatio * Math.sin(angle)) };
    });
}

function drawTourCost(ctx) {
    if (currentView !== 'route' || graphPhysics.checked || currentRoute.length < 4) return;

    ctx.save();
    ctx.beginPath();
    ctx.arc(0, 0, 61, 0, 2 * Math.PI);
    ctx.fillStyle = '#0f1e30';
    ctx.fill();
    ctx.strokeStyle = 'rgba(105, 221, 240, .25)';
    ctx.setLineDash([3, 5]);
    ctx.stroke();
    ctx.textAlign = 'center';
    ctx.font = '600 26px Segoe UI, sans-serif';
    ctx.fillStyle = '#a5eff9';
    ctx.fillText(formatResultNumber(currentResult.cost), 0, -4, 99);
    ctx.font = '12px Segoe UI, sans-serif';
    ctx.fillStyle = '#91a2ba';
    ctx.fillText('Стоимость цикла', 0, 15);
    ctx.restore();
}
function routeEdges(route,color) {
    const edges=[];
    for(let k=1;k<route.length;k++) {
        const a=route[k-1], b=route[k];
        edges.push({id:`route${k}`,from:a,to:b,label:String(matrix[a][b]),
            title:`Город ${a+1} → ${b+1}: ${matrix[a][b]}`,
            arrows:'to',width:2.5,color:{color},
            font:{color:'#c3f0f8',size:13,align:'horizontal',strokeWidth:0,background:'#1a3447'},
            smooth:false});
    }
    return edges;
}
function rebuildGraph() {
    syncVisibleMatrix();
    if (!network) initNetwork();
    let nodes, edges=[];
    if(currentView==='route' && currentRoute) {
        nodes=positionNodes(currentRoute.slice(0,-1), .78);
        edges=routeEdges(currentRoute,'#69ddf0');
    } else {
        nodes=positionNodes(Array.from({length:n},(_,i)=>i));
        for(let i=0;i<n;i++) for(let j=0;j<n;j++) {
            if(i===j || (symmetric && j<i) || !validWeight(matrix[i][j])) continue;
            edges.push({id:`e${i}-${j}`,from:i,to:j,
                label:n<=8?String(matrix[i][j]):undefined,
                title:`${i+1}${symmetric?' ↔ ':' → '}${j+1}: ${matrix[i][j]}`,
                arrows:symmetric?undefined:'to',
                smooth:symmetric?false:{enabled:true,type:'curvedCW',roundness:.13}});
        }
    }
    edgesDS.clear(); nodesDS.clear(); nodesDS.add(nodes); edgesDS.add(edges);
    mainGraphHint.textContent = `Городов: ${n} · ${currentView === 'all' && symmetric ? 'неориентированные' : 'направленные'} рёбра`;
    if(activeTask==='tour') resetViewport(network,mainFindGraphBtn,true);
}
function rebuildPathGraph(path) {
    if(!pathNetwork) initPathNetwork();
    const nodes=positionNodes(path);
    nodes[0].color={background:'#163745',border:'#a3f2ff'};
    nodes[nodes.length-1].color={background:'#3a3022',border:'#f0c782'};
    pathEdgesDS.clear(); pathNodesDS.clear(); pathNodesDS.add(nodes);
    pathEdgesDS.add(routeEdges(path,'#69ddf0'));
    resetViewport(pathNetwork,pathFindGraphBtn,true);
}
function installViewportGuard(net, findButton) {
    findButton.classList.remove('hidden');
    findButton.addEventListener('click',()=>resetViewport(net,findButton));
}
function resetViewport(net, findButton) {
    if (!net) return;
    net.fit({animation:false,maxZoomLevel:1.15});
    findButton.classList.remove('hidden');
}

function bindCanvasZoom(container, getNetwork) {
    for (const button of container.querySelectorAll('[data-zoom]')) {
        button.addEventListener('click', () => {
            const net = getNetwork();
            if (!net) return;
            const factor = button.dataset.zoom === 'in' ? 1.25 : 0.8;
            const scale = Math.min(6, Math.max(0.05, net.getScale() * factor));
            net.moveTo({ scale, animation: false });
        });
    }
}

function setGraphView(view) {
    currentView = view;
    for (const [button, selected] of [[viewAllBtn, view === 'all'], [viewOptimalBtn, view === 'route']]) {
        button.classList.toggle('active', selected);
        button.setAttribute('aria-pressed', String(selected));
    }
}

viewAllBtn.addEventListener('click', () => {
    setGraphView('all');
    setMainGraphTitle('Весь граф');
    rebuildGraph();
});

viewOptimalBtn.addEventListener('click', () => {
    if (!currentRoute) return;
    setGraphView('route');
    setMainGraphTitle(currentResult?.isOptimal?'Оптимальный тур':'Найденный тур');
    rebuildGraph();
});

function resetTourGraphView() {
    currentResult = null;
    currentRoute = null;
    setGraphView('all');
    viewOptimalBtn.disabled = true;
    viewOptimalBtn.textContent = 'Оптимальный маршрут';
    setMainGraphTitle('Весь граф');
}

function setMainGraphTitle(text) {
    mainGraphTitle.textContent = text;
    mainFullscreenTitle.textContent = text;
}

// ============================================================
//  ДВА НЕЗАВИСИМЫХ СЕКУНДОМЕРА
// ============================================================
function startTimer(kind) {
    const state = timerState[kind];
    const box = kind === 'tour' ? tourStopwatch : pathStopwatch;
    const value = kind === 'tour' ? tourStopwatchValue : pathStopwatchValue;

    clearInterval(state.interval);
    state.startedAt = performance.now();
    value.textContent = '0.0 сек';
    box.classList.remove('hidden');

    state.interval = window.setInterval(() => {
        value.textContent = `${((performance.now() - state.startedAt) / 1000).toFixed(1)} сек`;
    }, 100);
}

function stopTimer(kind, serverTime = null) {
    const state = timerState[kind];
    const value = kind === 'tour' ? tourStopwatchValue : pathStopwatchValue;

    if (state.interval) clearInterval(state.interval);
    state.interval = null;

    if (serverTime !== null && Number.isFinite(Number(serverTime))) {
        const elapsed = Number(serverTime);
        value.textContent = `${elapsed.toFixed(elapsed < 10 ? 3 : 1)} сек`;
    } else if (state.startedAt > 0) {
        const elapsed = (performance.now() - state.startedAt) / 1000;
        value.textContent = `${elapsed.toFixed(elapsed < 10 ? 3 : 1)} сек`;
    }
}

function scrollToElement(element) {
    const bounds = element.getBoundingClientRect();
    if (bounds.top >= 0 && bounds.bottom <= window.innerHeight) return;
    requestAnimationFrame(() => {
        const behavior = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth';
        element.scrollIntoView({ behavior, block: 'start' });
    });
}

// ============================================================
//  РЕШЕНИЕ ЗАМКНУТОГО ТУРА
// ============================================================
function cancelJob(showMessage) {
    if (!job) return;
    const active=job; job=null;
    active.worker?.terminate(); active.controller?.abort();
    stopTimer(active.kind);
    setBusy(false);
    if(showMessage) active.message.textContent = 'Поиск остановлен пользователем.';
}
function setBusy(busy, kind = '') {
    solveBtn.disabled=busy; solvePathBtn.disabled=busy;
    solveBtn.querySelector('span').textContent=busy&&kind==='tour'?'Решение…':'Решить тур';
    solvePathBtn.querySelector('span').textContent=busy&&kind==='path'?'Поиск…':'Найти путь';
    cancelBtn.classList.toggle('hidden',!busy);
}
cancelBtn.addEventListener('click',()=>cancelJob(true));

const resultNumber = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 3 });
const formatResultNumber = value => value === null ? '∞' : resultNumber.format(value);

function renderResult(result, output, stats) {
    const fmt = formatResultNumber;
    const route = result.path.map((city, i) => {
        const arrow = i ? '<span class="route-arrow">→</span>' : '';
        return `${arrow}<span class="route-city">${city + 1}</span>`;
    }).join('');
    const status=result.isOptimal?'Оптимальность доказана':
        'Лимит поиска · оптимальность не доказана';
    const stat=(title,v)=>`<div><small>${title}</small><strong>${fmt(v)}</strong></div>`;
    const weights=result.path.slice(1).map((j,k)=>fmt(matrix[result.path[k]][j]));
    const decisions={branch:'Ветвление',pruned:'Отсечение',infeasible:'Пустое подмножество',forced:'Однозначное продолжение',
        improved:'Маршрут с улучшением',completed:'Маршрут без улучшения'};
    const trace=result.trace.map(step=>`<tr><td>${littleArcLabel(step.arc)}</td><td>${fmt(step.bound)}</td><td>${fmt(step.upperBound)}</td><td>${decisions[step.decision]}</td></tr>`).join('');
    const check = result.isOptimal ? '<svg aria-hidden="true"><use href="#i-check"/></svg>' : '';
    output.innerHTML = `
        <span class="status-badge ${result.isOptimal?'':'partial'}">${check}${status}</span>
        <div class="result-value"><p>Стоимость маршрута</p><div class="result-cost"><strong class="cost">${fmt(result.cost)}</strong>${check}</div></div>
        <div class="route-strip"><p class="path" aria-label="Маршрут ${result.path.map(city => city + 1).join(' → ')}">${route}</p>
        <p class="cost-terms">${weights.join(' + ')} = ${fmt(result.cost)}</p></div>`;
    stats.innerHTML = `<div class="result-meta">${stat('Нижняя граница в корне',result.rootBound)}
        ${stat('Начальная верхняя граница',result.initialCost)}${stat('Вершин в записи',result.tree.nodes.length)}
        ${stat('Посещено узлов',result.visited)}
        ${stat('Отсечено ветвей',result.pruned)}${stat('Шагов завершения',result.forcedSteps)}</div>
        ${trace?`<details class="trace"><summary>Первые ${result.trace.length} шагов поиска</summary>
        <p>Нижняя граница L увеличивается на сумму вычтенных минимумов строк и столбцов. Знаки + и − обозначают включение и исключение дуги. Поиск выбирает подмножество с минимальным L.</p>
        <div class="trace-scroll"><table><thead><tr><th>Переход</th><th>Граница L</th><th>Граница U</th><th>Действие</th></tr></thead><tbody>${trace}</tbody></table></div></details>`:''}`;
}
function solve(kind) {
    if (job) return;
    syncVisibleMatrix();
    const body={n,matrix,mode:kind,start:Number(startInput.value),end:Number(endInput.value)};
    try { TSPSolver.validate(body); }
    catch(error) { matrixError.textContent=error.message; return; }
    matrixError.textContent='';
    searchTrees[kind].setResult(null);
    if(kind==='tour') {
        resetTourGraphView();
        rebuildGraph();
    } else { pathGraphSection.classList.add('hidden'); }
    const section=kind==='tour'?resultSection:pathResultSection;
    const output=kind==='tour'?resultDiv:pathResultDiv;
    const stats=kind==='tour'?tourResultStats:pathResultStats;
    stats.replaceChildren();
    if(kind==='path') pathResultTitle.textContent=`Маршрут: город ${body.start+1} → город ${body.end+1}`;
    section.classList.remove('hidden');
    const message = document.createElement('p');
    message.className = 'result-message';
    message.textContent = 'Выполняется расчёт…';
    output.replaceChildren(message);
    const active={kind,message,worker:null,controller:null};
    job=active;setBusy(true,kind);startTimer(kind);
    // Keep stop button in view while calculating.
    function finish(result,error) {
        if(job!==active) return;
        job=null;active.worker?.terminate();setBusy(false);stopTimer(kind,result?.time??null);
        if(error || result?.error) {
            message.textContent='Ошибка: '+(error || result.error);
            return;
        }
        renderResult(result, output, stats);
        if(kind==='tour') {
            currentResult=result; currentRoute=result.path;
            viewOptimalBtn.textContent=result.isOptimal?'Оптимальный маршрут':'Найденный маршрут';
            viewOptimalBtn.disabled=false;setGraphView('route');
            setMainGraphTitle(result.isOptimal?'Оптимальный тур':'Найденный тур');
            rebuildGraph();
        } else {
            const title=result.isOptimal?'Оптимальный путь':'Найденный путь';
            pathGraphTitle.textContent=title;pathFullscreenTitle.textContent=title;
            pathGraphSection.classList.remove('hidden');rebuildPathGraph(result.path);
        }
        searchTrees[kind].setResult(result);
        scrollToElement(kind==='tour'?tourResultAnchor:pathResultTitle);
    }
    if(engine==='php') {
        active.controller=new AbortController();
        fetch('../api.php',{method:'POST',headers:{'Content-Type':'application/json'},
            body:JSON.stringify(body),signal:active.controller.signal})
            .then(async response=>{
                const result=await response.json();
                if(!response.ok) throw new Error(result.error||'Ошибка сервера');
                return result;
            }).then(result=>finish(result)).catch(error=>finish(null,error.message));
    } else {
        try {
            active.worker=new Worker('js/worker.js');
            active.worker.onmessage=({data})=>{
                if(job!==active) return;
                if(data.progress) message.textContent=`Посещено узлов: ${data.progress.visited}. Лучшая стоимость: ${data.progress.bestCost}.`;
                else finish(data.result,data.error);
            };
            active.worker.onerror=e=>finish(null,e.message||'Ошибка Web Worker');
            active.worker.postMessage(body);
        } catch(error) { finish(null,error.message); }
    }
}
solveBtn.addEventListener('click',()=>solve('tour'));
solvePathBtn.addEventListener('click',()=>solve('path'));

// ============================================================
//  FULLSCREEN
// ============================================================
function bindGraphFullscreen(frame, launch, back, refit) {
    let requested = false;
    let showing = false;

    function sync(active) {
        if (showing === active) return;
        showing = active;
        document.body.classList.toggle('graph-fullscreen-open', active);
        launch.classList.toggle('hidden', active);
        back.classList.toggle('hidden', !active);
        requestAnimationFrame(refit);
        (active ? back : launch).focus({ preventScroll: true });
    }

    function close() {
        requested = false;
        if (document.fullscreenElement === frame) document.exitFullscreen();
        if (frame.classList.contains('fullscreen-fallback')) {
            frame.classList.remove('fullscreen-fallback');
            sync(false);
        }
    }

    function showFallback() {
        if (!requested) return;
        frame.classList.add('fullscreen-fallback');
        sync(true);
    }

    launch.addEventListener('click', () => {
        requested = true;
        if (frame.requestFullscreen) frame.requestFullscreen().catch(showFallback);
        else showFallback();
    });
    back.addEventListener('click', close);
    document.addEventListener('fullscreenchange', () => {
        if (document.fullscreenElement === frame) {
            if (requested) sync(true);
            else close();
        } else if (showing && !frame.classList.contains('fullscreen-fallback')) {
            requested = false;
            sync(false);
        }
    });
    document.addEventListener('keydown', event => {
        if (event.key === 'Escape' && frame.classList.contains('fullscreen-fallback')) close();
    });
    return close;
}

bindGraphFullscreen(mainGraphFrame, mainFullscreenBtn, mainFullscreenBack,
    () => resetViewport(network, mainFindGraphBtn));
bindGraphFullscreen(pathGraphFrame, pathFullscreenBtn, pathFullscreenBack,
    () => resetViewport(pathNetwork, pathFindGraphBtn));

document.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;

    closeAllCityPickers();
    if (!resetModal.classList.contains('hidden')) closeResetModal();
});

// ---------- Инициализация ----------
const searchTrees = {
    tour: createSearchTree(tourWorkspace, bindGraphFullscreen, presentLittleSearchTree),
    path: createSearchTree(pathWorkspace, bindGraphFullscreen, presentLittleSearchTree)
};
loadState();
persistState();
renderForDimension();
setActiveTask('tour');
